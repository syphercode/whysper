import crypto from 'node:crypto';
import { query } from '../db/index.js';
import { audit } from '../lib/audit.js';
import { renderMessage } from '../lib/markdown.js';
import { logger } from '../lib/logger.js';
import { AuthContext, PERMS } from '../types/index.js';
import { formatByKind, WebhookKind } from '../lib/webhookFormatters.js';

export async function createIncomingWebhook(
  ctx: AuthContext, channel_id: string, name: string, ip: string | null,
  kind: WebhookKind = 'generic'
) {
  if (!ctx.permissions.has(PERMS.WEBHOOK_CREATE) && !ctx.permissions.has(PERMS.WORKSPACE_ADMIN)) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }
  const token = crypto.randomBytes(24).toString('base64url');
  const res = await query<{ id: string; token: string; kind: string }>(
    `INSERT INTO incoming_webhooks (workspace_id, channel_id, name, token, kind, created_by)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, token, kind`,
    [ctx.workspace.id, channel_id, name, token, kind, ctx.user.id]
  );
  await audit({ workspace_id: ctx.workspace.id, actor_id: ctx.user.id, actor_email: ctx.user.email,
    ip, action: 'webhook.create', target_type: 'webhook', target_id: res.rows[0].id, outcome: 'success',
    details: { kind } });
  return res.rows[0];
}

/**
 * Post a message via an incoming webhook. Bypasses the user-auth path because
 * the token IS the auth. Webhook posts are attributed to a system bot user.
 *
 * If the webhook's `kind` is github/jira/grafana and a matching formatter
 * produces a non-null Markdown rendering, that's used as the message body
 * instead of the raw `fallbackBody`. The full raw JSON is preserved in the
 * message's metadata for audit/replay.
 */
export async function postViaIncomingWebhook(
  token: string,
  fallbackBody: string,
  payload?: any,
  headers?: Record<string, string | string[] | undefined>
): Promise<{ message_id: string; kind: string }> {
  const hookRes = await query<{ id: string; workspace_id: string; channel_id: string; name: string; kind: string }>(
    `SELECT id, workspace_id, channel_id, name, kind FROM incoming_webhooks WHERE token = $1`,
    [token]
  );
  if (hookRes.rowCount === 0) throw Object.assign(new Error('invalid_webhook'), { statusCode: 404 });
  const hook = hookRes.rows[0];

  // Find or create a workspace bot user representing this webhook
  let botUserRes = await query<{ id: string }>(
    `SELECT id FROM users WHERE workspace_id = $1 AND username = $2`,
    [hook.workspace_id, `webhook-${hook.id.slice(0, 8)}`]
  );
  let bot_user_id: string;
  if (botUserRes.rowCount === 0) {
    const ins = await query<{ id: string }>(
      `INSERT INTO users (workspace_id, email, username, display_name, status)
       VALUES ($1, $2, $3, $4, 'active') RETURNING id`,
      [hook.workspace_id, `webhook-${hook.id}@webhooks.local`, `webhook-${hook.id.slice(0, 8)}`, hook.name]
    );
    bot_user_id = ins.rows[0].id;
  } else {
    bot_user_id = botUserRes.rows[0].id;
  }

  // Try the kind-specific formatter first. Falls back to the raw text if it
  // returns null (unknown event type, malformed payload, etc.) — better to
  // render something ugly than to silently drop a message.
  const kind = (hook.kind as WebhookKind) || 'generic';
  let body = fallbackBody;
  if (kind !== 'generic' && payload && typeof payload === 'object') {
    const formatted = formatByKind(kind, payload, headers ?? {});
    if (formatted) body = formatted;
  }

  const html = renderMessage(body);
  const msg = await query<{ id: string }>(
    `INSERT INTO messages (channel_id, user_id, body, body_html, metadata)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [hook.channel_id, bot_user_id, body, html, { source: 'webhook', webhook_id: hook.id, kind }]
  );
  return { message_id: msg.rows[0].id, kind };
}

/**
 * Dispatch an outgoing webhook. Called from the message worker / event bus
 * when matching events fire.
 */
export async function dispatchOutgoing(event: string, payload: any, workspace_id: string) {
  const hooks = await query<{ id: string; url: string; secret: string; channel_id: string | null }>(
    `SELECT id, url, secret, channel_id FROM outgoing_webhooks
     WHERE workspace_id = $1 AND active = TRUE AND events ? $2`,
    [workspace_id, event]
  );
  for (const hook of hooks.rows) {
    if (hook.channel_id && payload.channel_id && hook.channel_id !== payload.channel_id) continue;
    const body = JSON.stringify({ event, payload, ts: Date.now() });
    const sig = crypto.createHmac('sha256', hook.secret).update(body).digest('hex');
    fetch(hook.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Whysper-Signature': sig, 'X-Whysper-Event': event },
      body
    }).catch(err => logger.warn({ err, hook: hook.id }, 'outgoing webhook failed'));
  }
}

/**
 * Execute a slash command — POSTs to the registered URL with HMAC and
 * returns the response payload to display ephemerally to the user.
 */
export async function executeSlashCommand(
  ctx: AuthContext, trigger: string, text: string, channel_id: string
): Promise<any> {
  const cmd = await query<{ id: string; url: string; method: string; secret: string }>(
    `SELECT id, url, method, secret FROM slash_commands WHERE workspace_id = $1 AND trigger = $2`,
    [ctx.workspace.id, trigger]
  );
  if (cmd.rowCount === 0) {
    return { text: `Unknown command /${trigger}`, ephemeral: true };
  }
  const c = cmd.rows[0];
  const payload = {
    trigger, text, channel_id,
    user_id: ctx.user.id, username: ctx.user.username,
    workspace_id: ctx.workspace.id
  };
  const body = JSON.stringify(payload);
  const sig = crypto.createHmac('sha256', c.secret).update(body).digest('hex');
  try {
    const resp = await fetch(c.url, {
      method: c.method,
      headers: { 'Content-Type': 'application/json', 'X-Whysper-Signature': sig },
      body,
      signal: AbortSignal.timeout(5000)
    });
    return await resp.json();
  } catch (err) {
    logger.warn({ err, trigger }, 'slash command failed');
    return { text: `Command /${trigger} failed`, ephemeral: true };
  }
}
