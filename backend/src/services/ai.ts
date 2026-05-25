// AI features (summarize, smart search, transform, draft).
//
// The provider is pluggable behind getAiClient() — swap to a self-hosted
// Llama / vLLM endpoint by setting AI_PROVIDER=openai-compat + AI_BASE_URL.
// When the provider is on-prem, the classification ceiling defaults to
// SECRET (resolved in config/index.ts); cloud defaults to CONFIDENTIAL.
import { query } from '../db/index.js';
import { config } from '../config/index.js';
import { AuthContext, Classification, CLASSIFICATION_ORDER } from '../types/index.js';
import { canAccessChannel } from './channels.js';
import { searchMessages } from './messages.js';
import { getAiClient } from './ai-clients.js';

const CEILING_LEVEL =
  (CLASSIFICATION_ORDER as any)[config.AI_CLASSIFICATION_CEILING!] ??
  CLASSIFICATION_ORDER.CONFIDENTIAL;

function classificationAllowed(c: Classification | null | undefined): boolean {
  if (!c) return true;
  return (CLASSIFICATION_ORDER as any)[c] <= CEILING_LEVEL;
}

interface SummarizeInput {
  channel_id: string;
  hours?: number;
}

export async function summarizeChannel(ctx: AuthContext, input: SummarizeInput): Promise<string> {
  const ai = getAiClient();
  if (!ai) return 'AI is not configured.';
  if (!config.AI_ENABLED) return 'AI is disabled in this workspace.';
  if (!await canAccessChannel(ctx.user.id, input.channel_id)) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }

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

  const resp = await ai.complete({
    max_tokens: 1024,
    system: `You are Whysper's assistant. Summarize this conversation in #${channel.display_name}. Highlight decisions made, open questions, and action items. Be concise — under 300 words. Use Markdown headings.`,
    messages: [{ role: 'user', content: transcript }]
  });

  await query(
    `INSERT INTO ai_interactions (user_id, workspace_id, feature, prompt, response, context_refs, classification_max, tokens_in, tokens_out, model)
     VALUES ($1,$2,'summarize',$3,$4,$5,$6,$7,$8,$9)`,
    [
      ctx.user.id, ctx.workspace.id, `summarize channel=${input.channel_id} hours=${hours}`, resp.text,
      JSON.stringify(msgRes.rows.map(r => r.created_at).slice(0, 10)),
      channel.classification,
      resp.input_tokens,
      resp.output_tokens,
      ai.model
    ]
  );

  return resp.text;
}

/**
 * Catch-me-up: summarize what the user missed in a channel since their
 * last_read_at. If they have no read history (never visited), falls back
 * to the last 24 hours so the call is still useful.
 *
 * Returns a structured payload — a short prose summary plus a count of
 * messages considered — so the UI can render an empty-state when the
 * channel is genuinely quiet.
 */
export async function catchMeUp(
  ctx: AuthContext,
  channel_id: string
): Promise<{ summary: string; message_count: number; since: string | null }> {
  const ai = getAiClient();
  if (!ai) return { summary: 'AI is not configured.', message_count: 0, since: null };
  if (!config.AI_ENABLED) return { summary: 'AI is disabled in this workspace.', message_count: 0, since: null };
  if (!await canAccessChannel(ctx.user.id, channel_id)) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }

  const chRes = await query<{ display_name: string; classification: Classification; e2ee_enabled: boolean }>(
    'SELECT display_name, classification, e2ee_enabled FROM channels WHERE id = $1', [channel_id]
  );
  if (chRes.rowCount === 0) throw Object.assign(new Error('not_found'), { statusCode: 404 });
  const channel = chRes.rows[0];
  if (channel.e2ee_enabled) {
    throw Object.assign(new Error('e2ee_not_supported'), { statusCode: 409 });
  }
  if (!classificationAllowed(channel.classification)) {
    return {
      summary: `This channel is classified ${channel.classification}, above the AI ceiling (${config.AI_CLASSIFICATION_CEILING}).`,
      message_count: 0,
      since: null
    };
  }

  // Read cursor — defaults to 24h ago for first-time visitors.
  const cursorRes = await query<{ last_read_at: string | null }>(
    `SELECT last_read_at FROM channel_members WHERE channel_id = $1 AND user_id = $2`,
    [channel_id, ctx.user.id]
  );
  const lastReadAt = cursorRes.rows[0]?.last_read_at ?? null;
  const sinceClause = lastReadAt
    ? 'm.created_at > $3 AND m.created_at > now() - interval \'30 days\''
    : 'm.created_at > now() - interval \'24 hours\'';
  const params: any[] = [channel_id, ctx.user.id];
  if (lastReadAt) params.push(lastReadAt);

  // Pull recent messages from others (don't summarize the user's own posts
  // back to them — they wrote them) up to a hard cap.
  const msgRes = await query<{ display_name: string; body: string; created_at: string; mentions_me: boolean }>(
    `SELECT u.display_name, m.body, m.created_at,
            EXISTS(SELECT 1 FROM message_mentions mm
                    WHERE mm.message_id = m.id AND mm.user_id = $2) AS mentions_me
       FROM messages m JOIN users u ON u.id = m.user_id
       WHERE m.channel_id = $1
         AND m.deleted_at IS NULL
         AND m.user_id <> $2
         AND ${sinceClause}
       ORDER BY m.created_at ASC LIMIT 300`,
    params
  );

  if (msgRes.rowCount === 0) {
    return {
      summary: lastReadAt
        ? `Nothing new in #${channel.display_name} since you last read.`
        : `No recent activity in #${channel.display_name}.`,
      message_count: 0,
      since: lastReadAt
    };
  }

  const transcript = msgRes.rows
    .map(r => `[${r.created_at}]${r.mentions_me ? ' @YOU' : ''} ${r.display_name}: ${r.body}`)
    .join('\n');

  const resp = await ai.complete({
    max_tokens: 900,
    system: `You are Whysper's catch-up assistant. The user just returned to #${channel.display_name} and wants to know what they missed. Produce a short Markdown brief with these sections (omit any that have no content):
- **TL;DR** — 1–2 sentences.
- **What you were mentioned in** — list each @YOU item with a brief paraphrase. Skip if none.
- **Decisions** — concrete decisions made.
- **Open questions** — unanswered or unresolved threads.
- **Action items** — anything the team agreed to do, with the owner if named.

Be concise. Don't pad. If the channel was mostly chitchat, say so.`,
    messages: [{ role: 'user', content: transcript }]
  });

  await query(
    `INSERT INTO ai_interactions (user_id, workspace_id, feature, prompt, response, context_refs, classification_max, tokens_in, tokens_out, model)
     VALUES ($1,$2,'catch_me_up',$3,$4,$5,$6,$7,$8,$9)`,
    [
      ctx.user.id, ctx.workspace.id,
      `catch_me_up channel=${channel_id} since=${lastReadAt ?? '24h'}`,
      resp.text,
      JSON.stringify({ message_count: msgRes.rowCount, since: lastReadAt }),
      channel.classification, resp.input_tokens, resp.output_tokens, ai.model
    ]
  );

  return { summary: resp.text, message_count: msgRes.rowCount, since: lastReadAt };
}

export interface ActionItem {
  task: string;
  owner: string | null;
  deadline: string | null;
}

/**
 * Extract action items from a channel window or a single thread. Returns a
 * structured array so the UI can render a checklist (and a future feature
 * could push items into a task tracker). Falls back to an empty array if
 * the model returns nothing parseable — we never invent items.
 */
export async function extractActionItems(
  ctx: AuthContext,
  input: { channel_id: string; hours?: number; thread_root_id?: string }
): Promise<{ items: ActionItem[]; raw: string }> {
  const ai = getAiClient();
  if (!ai || !config.AI_ENABLED) return { items: [], raw: 'AI is not available.' };
  if (!await canAccessChannel(ctx.user.id, input.channel_id)) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }

  const chRes = await query<{ display_name: string; classification: Classification; e2ee_enabled: boolean }>(
    'SELECT display_name, classification, e2ee_enabled FROM channels WHERE id = $1', [input.channel_id]
  );
  if (chRes.rowCount === 0) throw Object.assign(new Error('not_found'), { statusCode: 404 });
  const channel = chRes.rows[0];
  if (channel.e2ee_enabled) {
    throw Object.assign(new Error('e2ee_not_supported'), { statusCode: 409 });
  }
  if (!classificationAllowed(channel.classification)) {
    return {
      items: [],
      raw: `This channel is classified ${channel.classification}, above the AI ceiling.`
    };
  }

  // Either the whole thread (parent + replies) or a recent window.
  let msgRes;
  if (input.thread_root_id) {
    msgRes = await query<{ display_name: string; body: string; created_at: string }>(
      `SELECT u.display_name, m.body, m.created_at
         FROM messages m JOIN users u ON u.id = m.user_id
         WHERE m.channel_id = $1
           AND m.deleted_at IS NULL
           AND (m.id = $2 OR m.parent_id = $2)
         ORDER BY m.created_at ASC LIMIT 300`,
      [input.channel_id, input.thread_root_id]
    );
  } else {
    const hours = input.hours ?? 24;
    msgRes = await query<{ display_name: string; body: string; created_at: string }>(
      `SELECT u.display_name, m.body, m.created_at
         FROM messages m JOIN users u ON u.id = m.user_id
         WHERE m.channel_id = $1 AND m.deleted_at IS NULL
           AND m.created_at > now() - ($2 || ' hours')::interval
         ORDER BY m.created_at ASC LIMIT 400`,
      [input.channel_id, hours]
    );
  }

  if (msgRes.rowCount === 0) return { items: [], raw: 'No messages in that window.' };

  const transcript = msgRes.rows
    .map(r => `[${r.created_at}] ${r.display_name}: ${r.body}`)
    .join('\n');

  const resp = await ai.complete({
    max_tokens: 1200,
    system: `Extract action items from this conversation. Return ONLY a JSON array (no prose, no Markdown code fence) where each element is { "task": string, "owner": string|null, "deadline": string|null }. Rules:
- Only include things the team actually agreed to do — skip hypotheticals, questions, and rhetorical phrasing.
- "owner" is a display name or @-handle present in the conversation, or null if unassigned.
- "deadline" is the deadline as written ("by Friday", "EOD", "next sprint"), or null.
- Be conservative. If you're unsure something is an action item, leave it out.
- If there are no action items, return [].`,
    messages: [{ role: 'user', content: transcript }]
  });

  const items = parseActionItems(resp.text);

  await query(
    `INSERT INTO ai_interactions (user_id, workspace_id, feature, prompt, response, context_refs, classification_max, tokens_in, tokens_out, model)
     VALUES ($1,$2,'action_items',$3,$4,$5,$6,$7,$8,$9)`,
    [
      ctx.user.id, ctx.workspace.id,
      `action_items channel=${input.channel_id}${input.thread_root_id ? ` thread=${input.thread_root_id}` : ` hours=${input.hours ?? 24}`}`,
      resp.text,
      JSON.stringify({ count: items.length }),
      channel.classification, resp.input_tokens, resp.output_tokens, ai.model
    ]
  );

  return { items, raw: resp.text };
}

function parseActionItems(raw: string): ActionItem[] {
  // Strip any code-fence the model added despite instructions.
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  try {
    const parsed = JSON.parse(cleaned);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(x => x && typeof x === 'object' && typeof x.task === 'string' && x.task.trim().length > 0)
      .map(x => ({
        task: String(x.task).slice(0, 500),
        owner: x.owner ? String(x.owner).slice(0, 128) : null,
        deadline: x.deadline ? String(x.deadline).slice(0, 128) : null
      }))
      .slice(0, 50);
  } catch {
    return [];
  }
}

export async function smartSearch(ctx: AuthContext, q: string): Promise<{ answer: string; sources: any[] }> {
  const ai = getAiClient();
  if (!ai || !config.AI_ENABLED) {
    return { answer: 'AI search is not available.', sources: [] };
  }
  const matches = await searchMessages(ctx, { q, limit: 20 });
  if (matches.length === 0) return { answer: 'No matching messages found.', sources: [] };

  const filtered = matches.filter(m => classificationAllowed(m.classification ?? null));
  if (filtered.length === 0) {
    return { answer: 'Matches exist but are above the AI classification ceiling.', sources: [] };
  }

  const ctxBlock = filtered
    .slice(0, 15)
    .map((m, i) => `[${i + 1}] ${m.created_at} — ${m.body.slice(0, 500)}`)
    .join('\n\n');

  const resp = await ai.complete({
    max_tokens: 800,
    system: 'Answer the user\'s question using only the numbered message snippets. Cite sources as [1], [2]. If insufficient information, say so.',
    messages: [
      { role: 'user', content: `Question: ${q}\n\nMessages:\n${ctxBlock}` }
    ]
  });

  await query(
    `INSERT INTO ai_interactions (user_id, workspace_id, feature, prompt, response, context_refs, tokens_in, tokens_out, model)
     VALUES ($1,$2,'smart_search',$3,$4,$5,$6,$7,$8)`,
    [ctx.user.id, ctx.workspace.id, q, resp.text,
     JSON.stringify(filtered.slice(0, 15).map(m => m.id)),
     resp.input_tokens, resp.output_tokens, ai.model]
  );

  return {
    answer: resp.text,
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
  const ai = getAiClient();
  if (!ai || !config.AI_ENABLED) return text;
  const system = kind === 'translate'
    ? `Translate the user's text into ${language || 'English'}. Preserve meaning, tone, and formatting (markdown is allowed). Return only the translated text.`
    : TRANSFORM_SYSTEM[kind];
  const resp = await ai.complete({
    max_tokens: 1200,
    system,
    messages: [{ role: 'user', content: text }]
  });
  const out = resp.text.trim();

  await query(
    `INSERT INTO ai_interactions (user_id, workspace_id, feature, prompt, response, tokens_in, tokens_out, model)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      ctx.user.id, ctx.workspace.id,
      `transform:${kind}${language ? `:${language}` : ''}`,
      text, out,
      resp.input_tokens, resp.output_tokens, ai.model
    ]
  );

  return out;
}

export async function draftAssist(ctx: AuthContext, prompt: string, tone?: string): Promise<string> {
  const ai = getAiClient();
  if (!ai || !config.AI_ENABLED) return 'AI drafting is not available.';
  const resp = await ai.complete({
    max_tokens: 600,
    system: `Help the user draft a chat message. Tone: ${tone ?? 'professional, concise'}. Return only the drafted message, no preamble.`,
    messages: [{ role: 'user', content: prompt }]
  });

  await query(
    `INSERT INTO ai_interactions (user_id, workspace_id, feature, prompt, response, tokens_in, tokens_out, model)
     VALUES ($1,$2,'draft',$3,$4,$5,$6,$7)`,
    [ctx.user.id, ctx.workspace.id, prompt, resp.text,
     resp.input_tokens, resp.output_tokens, ai.model]
  );

  return resp.text;
}
