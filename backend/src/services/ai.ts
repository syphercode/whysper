import Anthropic from '@anthropic-ai/sdk';
import { query } from '../db/index.js';
import { config } from '../config/index.js';
import { logger } from '../lib/logger.js';
import { AuthContext, Classification, CLASSIFICATION_ORDER } from '../types/index.js';
import { canAccessChannel } from './channels.js';
import { searchMessages } from './messages.js';

const client = config.ANTHROPIC_API_KEY
  ? new Anthropic({ apiKey: config.ANTHROPIC_API_KEY })
  : null;

const CEILING_LEVEL = (CLASSIFICATION_ORDER as any)[config.AI_CLASSIFICATION_CEILING] ?? CLASSIFICATION_ORDER.CONFIDENTIAL;

/**
 * Reject if any message context exceeds the AI ceiling — never send ITAR/SECRET
 * to a cloud-hosted model. For sovereign deployments swap the client below for
 * a self-hosted Llama / vLLM endpoint with the same interface.
 */
function classificationAllowed(c: Classification | null | undefined): boolean {
  if (!c) return true;
  return (CLASSIFICATION_ORDER as any)[c] <= CEILING_LEVEL;
}

interface SummarizeInput {
  channel_id: string;
  hours?: number;
}

export async function summarizeChannel(ctx: AuthContext, input: SummarizeInput): Promise<string> {
  if (!client) return 'AI is not configured.';
  if (!config.AI_ENABLED) return 'AI is disabled in this workspace.';
  if (!await canAccessChannel(ctx.user.id, input.channel_id)) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }

  // Pull channel + messages
  const chRes = await query<{ display_name: string; classification: Classification; e2ee_enabled: boolean }>(
    'SELECT display_name, classification, e2ee_enabled FROM channels WHERE id = $1', [input.channel_id]
  );
  if (chRes.rows[0]?.e2ee_enabled) {
    throw Object.assign(new Error('e2ee_not_supported'), { statusCode: 409 });
  }
  if (chRes.rowCount === 0) throw Object.assign(new Error('not_found'), { statusCode: 404 });
  const channel = chRes.rows[0];

  if (!classificationAllowed(channel.classification)) {
    return `This channel is classified ${channel.classification}, which exceeds the AI assistant ceiling (${config.AI_CLASSIFICATION_CEILING}). AI features are disabled here. Configure a sovereign on-prem model to enable.`;
  }

  const hours = input.hours ?? 24;
  const msgRes = await query<{ display_name: string; body: string; created_at: string }>(
    `SELECT u.display_name, m.body, m.created_at
       FROM messages m JOIN users u ON u.id = m.user_id
       WHERE m.channel_id = $1 AND m.deleted_at IS NULL
         AND m.created_at > now() - ($2 || ' hours')::interval
       ORDER BY m.created_at ASC LIMIT 500`,
    [input.channel_id, hours]
  );

  if (msgRes.rowCount === 0) return `No messages in #${channel.display_name} in the last ${hours} hours.`;

  const transcript = msgRes.rows
    .map(r => `[${r.created_at}] ${r.display_name}: ${r.body}`)
    .join('\n');

  const resp = await client.messages.create({
    model: config.AI_MODEL,
    max_tokens: 1024,
    system: `You are Whysper's assistant. Summarize this conversation in #${channel.display_name}. Highlight decisions made, open questions, and action items. Be concise — under 300 words. Use Markdown headings.`,
    messages: [{ role: 'user', content: transcript }]
  });

  const text = resp.content
    .filter((b: any) => b.type === 'text')
    .map((b: any) => b.text)
    .join('\n');

  await query(
    `INSERT INTO ai_interactions (user_id, workspace_id, feature, prompt, response, context_refs, classification_max, tokens_in, tokens_out, model)
     VALUES ($1,$2,'summarize',$3,$4,$5,$6,$7,$8,$9)`,
    [
      ctx.user.id, ctx.workspace.id, `summarize channel=${input.channel_id} hours=${hours}`, text,
      JSON.stringify(msgRes.rows.map(r => r.created_at).slice(0, 10)),
      channel.classification,
      resp.usage?.input_tokens ?? null,
      resp.usage?.output_tokens ?? null,
      config.AI_MODEL
    ]
  );

  return text;
}

export async function smartSearch(ctx: AuthContext, q: string): Promise<{ answer: string; sources: any[] }> {
  if (!client || !config.AI_ENABLED) {
    return { answer: 'AI search is not available.', sources: [] };
  }
  // Pull permissioned message matches, then ask the model to synthesize
  const matches = await searchMessages(ctx, { q, limit: 20 });
  if (matches.length === 0) return { answer: 'No matching messages found.', sources: [] };

  // Filter by classification ceiling
  const filtered = matches.filter(m => classificationAllowed(m.classification ?? null));
  if (filtered.length === 0) {
    return { answer: 'Matches exist but are above the AI classification ceiling.', sources: [] };
  }

  const ctxBlock = filtered
    .slice(0, 15)
    .map((m, i) => `[${i + 1}] ${m.created_at} — ${m.body.slice(0, 500)}`)
    .join('\n\n');

  const resp = await client.messages.create({
    model: config.AI_MODEL,
    max_tokens: 800,
    system: 'Answer the user\'s question using only the numbered message snippets. Cite sources as [1], [2]. If insufficient information, say so.',
    messages: [
      { role: 'user', content: `Question: ${q}\n\nMessages:\n${ctxBlock}` }
    ]
  });
  const answer = resp.content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('\n');

  await query(
    `INSERT INTO ai_interactions (user_id, workspace_id, feature, prompt, response, context_refs, tokens_in, tokens_out, model)
     VALUES ($1,$2,'smart_search',$3,$4,$5,$6,$7,$8)`,
    [ctx.user.id, ctx.workspace.id, q, answer,
     JSON.stringify(filtered.slice(0, 15).map(m => m.id)),
     resp.usage?.input_tokens ?? null, resp.usage?.output_tokens ?? null, config.AI_MODEL]
  );

  return {
    answer,
    sources: filtered.slice(0, 15).map((m, i) => ({ ref: i + 1, id: m.id, excerpt: m.body.slice(0, 200) }))
  };
}

export type TransformKind =
  | 'rephrase'
  | 'formal'
  | 'casual'
  | 'shorter'
  | 'longer'
  | 'fix_grammar'
  | 'translate';

const TRANSFORM_SYSTEM: Record<Exclude<TransformKind, 'translate'>, string> = {
  rephrase:    'Rewrite the user\'s text so the meaning is the same but phrased differently. Keep the same tone, language, and length. Return only the rewritten text.',
  formal:      'Rewrite the user\'s text in a formal, professional tone suitable for an enterprise message. Keep the meaning. Return only the rewritten text.',
  casual:      'Rewrite the user\'s text in a casual, friendly tone. Keep the meaning. Return only the rewritten text.',
  shorter:     'Rewrite the user\'s text more concisely. Preserve the key meaning. Aim for ~50% length. Return only the rewritten text.',
  longer:      'Rewrite the user\'s text with more detail and clarity. Don\'t pad — add substance. Return only the rewritten text.',
  fix_grammar: 'Fix any grammar, spelling, or punctuation errors in the user\'s text. Do not change wording, tone, or meaning beyond what\'s needed for correctness. Return only the corrected text.'
};

export async function transformText(
  ctx: AuthContext,
  kind: TransformKind,
  text: string,
  language?: string
): Promise<string> {
  if (!client || !config.AI_ENABLED) return text;
  const system = kind === 'translate'
    ? `Translate the user's text into ${language || 'English'}. Preserve meaning, tone, and formatting (markdown is allowed). Return only the translated text.`
    : TRANSFORM_SYSTEM[kind];
  const resp = await client.messages.create({
    model: config.AI_MODEL,
    max_tokens: 1200,
    system,
    messages: [{ role: 'user', content: text }]
  });
  const out = resp.content
    .filter((b: any) => b.type === 'text')
    .map((b: any) => b.text)
    .join('\n')
    .trim();

  await query(
    `INSERT INTO ai_interactions (user_id, workspace_id, feature, prompt, response, tokens_in, tokens_out, model)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      ctx.user.id, ctx.workspace.id,
      `transform:${kind}${language ? `:${language}` : ''}`,
      text, out,
      resp.usage?.input_tokens ?? null, resp.usage?.output_tokens ?? null, config.AI_MODEL
    ]
  );

  return out;
}

export async function draftAssist(ctx: AuthContext, prompt: string, tone?: string): Promise<string> {
  if (!client || !config.AI_ENABLED) return 'AI drafting is not available.';
  const resp = await client.messages.create({
    model: config.AI_MODEL,
    max_tokens: 600,
    system: `Help the user draft a chat message. Tone: ${tone ?? 'professional, concise'}. Return only the drafted message, no preamble.`,
    messages: [{ role: 'user', content: prompt }]
  });
  const text = resp.content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('\n');

  await query(
    `INSERT INTO ai_interactions (user_id, workspace_id, feature, prompt, response, tokens_in, tokens_out, model)
     VALUES ($1,$2,'draft',$3,$4,$5,$6,$7)`,
    [ctx.user.id, ctx.workspace.id, prompt, text,
     resp.usage?.input_tokens ?? null, resp.usage?.output_tokens ?? null, config.AI_MODEL]
  );

  return text;
}
