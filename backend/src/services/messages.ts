import { query, tx } from '../db/index.js';
import { audit } from '../lib/audit.js';
import { renderMessage, extractMentions } from '../lib/markdown.js';
import { scanText } from '../lib/dlp.js';
import { Message, AuthContext, PERMS } from '../types/index.js';
import { canAccessChannel, getChannelAccess } from './channels.js';

interface SendMessageInput {
  channel_id: string;
  body: string;
  parent_id?: string;
  metadata?: Record<string, unknown>;
  attachment_ids?: string[];
  /** For E2EE channels: client-side resolved mentions (server can't see plaintext). */
  mention_user_ids?: string[];
}

export interface FileAttachment {
  id: string;
  filename: string;
  mime_type: string | null;
  size_bytes: number | null;
  classification: string | null;
  url: string;
  uploader_id: string;
  created_at: string;
  key_version: number;
}

export interface ReactionSummary {
  emoji: string;
  count: number;
  user_ids: string[];
}

export interface MessageWithFiles extends Message {
  files?: FileAttachment[];
  reactions?: ReactionSummary[];
  /** Thread reply count (excludes deleted). Only populated for top-level messages. */
  reply_count?: number;
  /** ISO timestamp of the latest non-deleted reply, if any. */
  last_reply_at?: string | null;
}

export interface SendMessageResult {
  message: MessageWithFiles;
  dlp_warning?: { findings: any[]; suggested_classification?: string };
  /** User ids of @-mentions resolved against the workspace directory. Server-only — not returned to clients. */
  mentioned_user_ids?: string[];
}

function shapeFile(row: any): FileAttachment {
  return {
    id: row.id,
    filename: row.filename,
    mime_type: row.mime_type,
    size_bytes: row.size_bytes ? Number(row.size_bytes) : null,
    classification: row.classification,
    url: `/api/files/${row.id}`,
    uploader_id: row.uploader_id,
    created_at: row.created_at,
    key_version: row.key_version ?? 1
  };
}

export async function sendMessage(ctx: AuthContext, input: SendMessageInput, ip: string | null): Promise<SendMessageResult> {
  const access = await getChannelAccess(ctx.user.id, input.channel_id);
  if (!access?.allowed) {
    await audit({ workspace_id: ctx.workspace.id, actor_id: ctx.user.id, actor_email: ctx.user.email,
      ip, action: 'message.send', outcome: 'denied', target_type: 'channel', target_id: input.channel_id,
      details: { reason: 'no_access' } });
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }

  // E2EE channels: server holds opaque ciphertext. DLP, markdown render, and
  // mention extraction all run on plaintext, so they're all skipped here.
  // The client is responsible for sending a list of mentioned user ids if any.
  const isE2EE = access.e2ee_enabled;
  const dlp = isE2EE
    ? { status: 'clean' as const, findings: [] as any[], suggested_classification: undefined as string | undefined }
    : await scanText(input.body, ctx.workspace.id);
  if (dlp.status === 'quarantined') {
    await audit({ workspace_id: ctx.workspace.id, actor_id: ctx.user.id, actor_email: ctx.user.email,
      ip, action: 'message.send', outcome: 'denied', target_type: 'channel', target_id: input.channel_id,
      details: { reason: 'dlp_quarantine', findings: dlp.findings } });
    throw Object.assign(new Error('blocked_by_dlp'), { statusCode: 422, dlp: dlp.findings });
  }

  const body_html = isE2EE ? null : renderMessage(input.body);
  // In plaintext channels we parse @mentions from the body. In E2EE channels
  // we trust the client-resolved list (sanitized below to workspace users).
  const mentions = isE2EE ? [] : extractMentions(input.body);
  const attachmentIds = (input.attachment_ids ?? []).filter(Boolean);
  const clientMentions = isE2EE ? (input.mention_user_ids ?? []).filter(Boolean) : [];

  const { message, files, mentionedUserIds } = await tx(async (client) => {
    const insertRes = await client.query<Message>(
      `INSERT INTO messages (channel_id, user_id, parent_id, body, body_html, metadata)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [input.channel_id, ctx.user.id, input.parent_id ?? null, input.body, body_html, input.metadata ?? {}]
    );
    const msg = insertRes.rows[0];

    // Resolve mentions to user ids and insert
    const mentionedUserIds: string[] = [];
    if (mentions.length > 0) {
      const userRes = await client.query<{ id: string }>(
        `SELECT id FROM users WHERE workspace_id = $1 AND lower(username) = ANY($2)`,
        [ctx.workspace.id, mentions]
      );
      for (const u of userRes.rows) {
        await client.query(
          `INSERT INTO message_mentions (message_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
          [msg.id, u.id]
        );
        if (u.id !== ctx.user.id) mentionedUserIds.push(u.id);
      }
    }
    // E2EE: trust the client's resolved mention ids but sanitize to workspace users.
    if (clientMentions.length > 0) {
      const userRes = await client.query<{ id: string }>(
        `SELECT id FROM users WHERE workspace_id = $1 AND id = ANY($2::uuid[])`,
        [ctx.workspace.id, clientMentions]
      );
      for (const u of userRes.rows) {
        await client.query(
          `INSERT INTO message_mentions (message_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
          [msg.id, u.id]
        );
        if (u.id !== ctx.user.id) mentionedUserIds.push(u.id);
      }
    }

    // Link any uploaded attachments — only the uploader's own files, in this workspace.
    // Update is restricted by uploader_id to prevent a user attaching someone else's upload.
    let attached: any[] = [];
    if (attachmentIds.length > 0) {
      const upd = await client.query(
        `UPDATE files
            SET message_id = $1, channel_id = $2
          WHERE id = ANY($3::uuid[])
            AND uploader_id = $4
            AND workspace_id = $5
            AND message_id IS NULL
        RETURNING *`,
        [msg.id, input.channel_id, attachmentIds, ctx.user.id, ctx.workspace.id]
      );
      attached = upd.rows;
    }
    return { message: msg, files: attached, mentionedUserIds };
  });

  // Audit only on suspicious messages — auditing every chat would dwarf the audit table
  if (dlp.status === 'flagged') {
    await audit({ workspace_id: ctx.workspace.id, actor_id: ctx.user.id, actor_email: ctx.user.email,
      ip, action: 'message.dlp_flag', target_type: 'message', target_id: message.id, outcome: 'success',
      details: { findings: dlp.findings, suggested_classification: dlp.suggested_classification } });
  }

  const messageWithFiles: MessageWithFiles = {
    ...message,
    files: files.length > 0 ? files.map(shapeFile) : []
  };

  return {
    message: messageWithFiles,
    mentioned_user_ids: mentionedUserIds,
    dlp_warning: dlp.status === 'flagged'
      ? { findings: dlp.findings, suggested_classification: dlp.suggested_classification }
      : undefined
  };
}

export async function listMessages(
  ctx: AuthContext,
  channel_id: string,
  opts: { before?: string; limit?: number; parent_id?: string | null } = {}
): Promise<MessageWithFiles[]> {
  if (!await canAccessChannel(ctx.user.id, channel_id)) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }
  const limit = Math.min(opts.limit ?? 50, 200);
  const params: any[] = [channel_id];
  let where = 'channel_id = $1 AND deleted_at IS NULL';
  if (opts.parent_id !== undefined) {
    if (opts.parent_id === null) {
      where += ' AND parent_id IS NULL';
    } else {
      params.push(opts.parent_id);
      where += ` AND parent_id = $${params.length}`;
    }
  }
  if (opts.before) {
    params.push(opts.before);
    where += ` AND created_at < (SELECT created_at FROM messages WHERE id = $${params.length})`;
  }
  params.push(limit);
  const res = await query<Message>(
    `SELECT * FROM messages WHERE ${where} ORDER BY created_at DESC LIMIT $${params.length}`,
    params
  );
  const messages = res.rows.reverse();
  if (messages.length === 0) return messages;

  // Batch-load attachments + reactions + thread counts for these messages.
  // Thread counts only matter for parent (top-level) messages; child messages
  // get reply_count=0 either way.
  const ids = messages.map(m => m.id);
  const [filesRes, reactionsRes, threadsRes] = await Promise.all([
    query<any>(`SELECT * FROM files WHERE message_id = ANY($1::uuid[]) ORDER BY created_at ASC`, [ids]),
    query<{ message_id: string; emoji: string; user_id: string }>(
      `SELECT message_id, emoji, user_id FROM message_reactions
        WHERE message_id = ANY($1::uuid[])`,
      [ids]
    ),
    query<{ parent_id: string; n: number; last_at: string }>(
      `SELECT parent_id, COUNT(*)::int AS n, MAX(created_at) AS last_at
         FROM messages
        WHERE parent_id = ANY($1::uuid[]) AND deleted_at IS NULL
        GROUP BY parent_id`,
      [ids]
    )
  ]);
  const filesByMessage: Record<string, FileAttachment[]> = {};
  for (const f of filesRes.rows) {
    (filesByMessage[f.message_id] ||= []).push(shapeFile(f));
  }
  const reactionsByMessage: Record<string, Map<string, ReactionSummary>> = {};
  for (const r of reactionsRes.rows) {
    const map = (reactionsByMessage[r.message_id] ||= new Map());
    const cur = map.get(r.emoji);
    if (cur) {
      cur.count += 1;
      cur.user_ids.push(r.user_id);
    } else {
      map.set(r.emoji, { emoji: r.emoji, count: 1, user_ids: [r.user_id] });
    }
  }
  const threadByParent: Record<string, { count: number; last_at: string }> = {};
  for (const t of threadsRes.rows) {
    threadByParent[t.parent_id] = { count: t.n, last_at: t.last_at };
  }
  return messages.map(m => ({
    ...m,
    files: filesByMessage[m.id] ?? [],
    reactions: reactionsByMessage[m.id] ? Array.from(reactionsByMessage[m.id].values()) : [],
    reply_count: threadByParent[m.id]?.count ?? 0,
    last_reply_at: threadByParent[m.id]?.last_at ?? null
  }));
}

export async function editMessage(
  ctx: AuthContext,
  message_id: string,
  body: string,
  ip: string | null,
  metadata?: Record<string, unknown>
): Promise<Message> {
  const existing = await query<Message>('SELECT * FROM messages WHERE id = $1', [message_id]);
  if (existing.rowCount === 0) throw Object.assign(new Error('not_found'), { statusCode: 404 });
  const msg = existing.rows[0];
  const isOwner = msg.user_id === ctx.user.id;
  const canEditAny = ctx.permissions.has(PERMS.MESSAGE_EDIT_ANY) || ctx.permissions.has(PERMS.WORKSPACE_ADMIN);
  if (!isOwner && !canEditAny) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }
  const access = await getChannelAccess(ctx.user.id, msg.channel_id);
  const body_html = access?.e2ee_enabled ? null : renderMessage(body);
  // Merge any newly-supplied metadata over the existing JSONB so we don't lose other fields.
  const mergedMetadata = metadata ? { ...(msg.metadata ?? {}), ...metadata } : msg.metadata;
  const upd = await query<Message>(
    `UPDATE messages SET body = $1, body_html = $2, metadata = $3::jsonb, edited_at = now() WHERE id = $4 RETURNING *`,
    [body, body_html, mergedMetadata, message_id]
  );
  await audit({ workspace_id: ctx.workspace.id, actor_id: ctx.user.id, actor_email: ctx.user.email,
    ip, action: 'message.edit', target_type: 'message', target_id: message_id, outcome: 'success' });
  return upd.rows[0];
}

export async function deleteMessage(ctx: AuthContext, message_id: string, ip: string | null): Promise<void> {
  const existing = await query<Message>('SELECT * FROM messages WHERE id = $1', [message_id]);
  if (existing.rowCount === 0) throw Object.assign(new Error('not_found'), { statusCode: 404 });
  const msg = existing.rows[0];
  const isOwner = msg.user_id === ctx.user.id;
  const canDeleteAny = ctx.permissions.has(PERMS.MESSAGE_DELETE_ANY) || ctx.permissions.has(PERMS.WORKSPACE_ADMIN);
  if (!isOwner && !canDeleteAny) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }
  if (msg.legal_hold) {
    throw Object.assign(new Error('legal_hold'), { statusCode: 409 });
  }
  await query('UPDATE messages SET deleted_at = now() WHERE id = $1', [message_id]);
  await audit({ workspace_id: ctx.workspace.id, actor_id: ctx.user.id, actor_email: ctx.user.email,
    ip, action: 'message.delete', target_type: 'message', target_id: message_id, outcome: 'success' });
}

export async function react(ctx: AuthContext, message_id: string, emoji: string): Promise<void> {
  await query(
    `INSERT INTO message_reactions (message_id, user_id, emoji) VALUES ($1, $2, $3)
       ON CONFLICT DO NOTHING`,
    [message_id, ctx.user.id, emoji]
  );
}

export async function unreact(ctx: AuthContext, message_id: string, emoji: string): Promise<void> {
  await query(
    `DELETE FROM message_reactions WHERE message_id = $1 AND user_id = $2 AND emoji = $3`,
    [message_id, ctx.user.id, emoji]
  );
}

export interface SearchOpts {
  q: string;
  channel_id?: string;
  user_id?: string;
  /** ISO timestamp — messages strictly before this. */
  before?: string;
  /** ISO timestamp — messages at or after this. */
  after?: string;
  limit?: number;
}

export async function searchMessages(ctx: AuthContext, opts: SearchOpts): Promise<Message[]> {
  const limit = Math.min(opts.limit ?? 30, 100);
  const params: any[] = [ctx.workspace.id, ctx.user.id, opts.q];
  let where = `c.workspace_id = $1
    AND m.deleted_at IS NULL
    AND c.e2ee_enabled = FALSE
    AND (c.type = 'public' OR cm.user_id = $2)
    AND m.search_tsv @@ plainto_tsquery('english', $3)`;
  if (opts.channel_id) { params.push(opts.channel_id); where += ` AND m.channel_id = $${params.length}`; }
  if (opts.user_id) { params.push(opts.user_id); where += ` AND m.user_id = $${params.length}`; }
  if (opts.after)  { params.push(opts.after);  where += ` AND m.created_at >= $${params.length}`; }
  if (opts.before) { params.push(opts.before); where += ` AND m.created_at <  $${params.length}`; }
  params.push(limit);

  const res = await query<Message>(
    `SELECT DISTINCT m.* FROM messages m
       JOIN channels c ON c.id = m.channel_id
       LEFT JOIN channel_members cm ON cm.channel_id = c.id AND cm.user_id = $2
     WHERE ${where}
     ORDER BY m.created_at DESC LIMIT $${params.length}`,
    params
  );
  return res.rows;
}
