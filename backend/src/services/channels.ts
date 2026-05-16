import { query, tx } from '../db/index.js';
import { audit } from '../lib/audit.js';
import { Channel, Classification, AuthContext, PERMS } from '../types/index.js';
import { isValidClassification } from '../lib/classification.js';

export type NotificationPref = 'all' | 'mentions' | 'none';

export interface ChannelListItem extends Channel {
  peer_user_id?: string | null;
  unread_count: number;
  mention_count: number;
  notification_pref: NotificationPref;
}

export async function listChannels(ctx: AuthContext): Promise<ChannelListItem[]> {
  // Public channels the user can see + private channels they're a member of.
  // Also returns unread/mention counts and the user's notify preference.
  const res = await query<ChannelListItem>(
    `SELECT DISTINCT c.*,
       CASE WHEN c.type = 'direct'
         THEN (SELECT peer.user_id FROM channel_members peer
                 WHERE peer.channel_id = c.id AND peer.user_id <> $1
                 LIMIT 1)
         ELSE NULL
       END AS peer_user_id,
       COALESCE(cm.notification_pref, 'all') AS notification_pref,
       COALESCE((
         SELECT COUNT(*)::int FROM messages m
          WHERE m.channel_id = c.id
            AND m.deleted_at IS NULL
            AND m.user_id <> $1
            AND (cm.last_read_at IS NULL OR m.created_at > cm.last_read_at)
       ), 0) AS unread_count,
       COALESCE((
         SELECT COUNT(*)::int FROM messages m
            JOIN message_mentions mm ON mm.message_id = m.id
          WHERE m.channel_id = c.id
            AND m.deleted_at IS NULL
            AND mm.user_id = $1
            AND (cm.last_read_at IS NULL OR m.created_at > cm.last_read_at)
       ), 0) AS mention_count
     FROM channels c
       LEFT JOIN channel_members cm ON cm.channel_id = c.id AND cm.user_id = $1
       WHERE c.workspace_id = $2
         AND c.archived = FALSE
         AND (c.type = 'public' OR cm.user_id IS NOT NULL)
       ORDER BY c.display_name ASC`,
    [ctx.user.id, ctx.workspace.id]
  );
  return res.rows;
}

/**
 * Mark a channel as read up to `message_id` (or "now" if not specified).
 * Idempotently writes the user's row in channel_members; safe to call on
 * public channels the user hasn't explicitly joined.
 */
export async function markChannelRead(
  ctx: AuthContext,
  channel_id: string,
  message_id?: string
): Promise<{ unread_count: number; mention_count: number }> {
  if (!await canAccessChannel(ctx.user.id, channel_id)) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }

  // Resolve the timestamp: prefer the explicit message's created_at; else now()
  let createdAt: string;
  if (message_id) {
    const r = await query<{ created_at: string }>(
      'SELECT created_at FROM messages WHERE id = $1 AND channel_id = $2',
      [message_id, channel_id]
    );
    if (r.rowCount === 0) throw Object.assign(new Error('not_found'), { statusCode: 404 });
    createdAt = r.rows[0].created_at;
  } else {
    createdAt = new Date().toISOString();
  }

  await query(
    `INSERT INTO channel_members (channel_id, user_id, last_read_at, last_read_message_id)
       VALUES ($1, $2, $3, $4)
     ON CONFLICT (channel_id, user_id)
       DO UPDATE SET last_read_at = GREATEST(channel_members.last_read_at, EXCLUDED.last_read_at),
                     last_read_message_id = EXCLUDED.last_read_message_id`,
    [channel_id, ctx.user.id, createdAt, message_id ?? null]
  );

  // Return fresh counts so the client can reflect them immediately
  const r2 = await query<{ unread_count: number; mention_count: number }>(
    `SELECT
       COALESCE((SELECT COUNT(*)::int FROM messages m
                  WHERE m.channel_id = $1 AND m.deleted_at IS NULL
                    AND m.user_id <> $2 AND m.created_at > $3), 0) AS unread_count,
       COALESCE((SELECT COUNT(*)::int FROM messages m
                  JOIN message_mentions mm ON mm.message_id = m.id
                  WHERE m.channel_id = $1 AND m.deleted_at IS NULL
                    AND mm.user_id = $2 AND m.created_at > $3), 0) AS mention_count`,
    [channel_id, ctx.user.id, createdAt]
  );
  return r2.rows[0];
}

export async function setChannelNotifyPref(
  ctx: AuthContext,
  channel_id: string,
  pref: NotificationPref
): Promise<void> {
  if (!await canAccessChannel(ctx.user.id, channel_id)) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }
  await query(
    `INSERT INTO channel_members (channel_id, user_id, notification_pref)
       VALUES ($1, $2, $3)
     ON CONFLICT (channel_id, user_id)
       DO UPDATE SET notification_pref = EXCLUDED.notification_pref`,
    [channel_id, ctx.user.id, pref]
  );
}

export async function getChannel(ctx: AuthContext, idOrSlug: string): Promise<Channel | null> {
  const isUuid = /^[0-9a-f-]{36}$/i.test(idOrSlug);
  const res = await query<Channel>(
    `SELECT c.* FROM channels c
       LEFT JOIN channel_members cm ON cm.channel_id = c.id AND cm.user_id = $1
       WHERE c.workspace_id = $2
         AND (${isUuid ? 'c.id = $3' : 'c.slug = $3'})
         AND (c.type = 'public' OR cm.user_id IS NOT NULL)
       LIMIT 1`,
    [ctx.user.id, ctx.workspace.id, idOrSlug]
  );
  return res.rows[0] ?? null;
}

interface CreateChannelInput {
  slug: string;
  display_name: string;
  purpose?: string;
  topic?: string;
  type: 'public' | 'private';
  classification?: Classification;
  e2ee_enabled?: boolean;
  retention_days?: number;
  team_id?: string;
}

export async function createChannel(ctx: AuthContext, input: CreateChannelInput, ip: string | null): Promise<Channel> {
  const requiredPerm = input.type === 'private' ? PERMS.CHANNEL_CREATE_PRIVATE : PERMS.CHANNEL_CREATE_PUBLIC;
  if (!ctx.permissions.has(requiredPerm) && !ctx.permissions.has(PERMS.WORKSPACE_ADMIN)) {
    await audit({ workspace_id: ctx.workspace.id, actor_id: ctx.user.id, actor_email: ctx.user.email,
      ip, action: 'channel.create', outcome: 'denied', details: { reason: 'missing_perm', perm: requiredPerm } });
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }

  const classification: Classification =
    input.classification && isValidClassification(input.classification)
      ? input.classification
      : ctx.workspace.classification_default;

  const channel = await tx(async (client) => {
    const insertRes = await client.query<Channel>(
      `INSERT INTO channels
        (workspace_id, team_id, slug, display_name, purpose, topic, type,
         classification, e2ee_enabled, retention_days, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [
        ctx.workspace.id, input.team_id ?? null, input.slug, input.display_name,
        input.purpose ?? null, input.topic ?? null, input.type,
        classification, input.e2ee_enabled ?? false, input.retention_days ?? null, ctx.user.id
      ]
    );
    const ch = insertRes.rows[0];
    await client.query(
      `INSERT INTO channel_members (channel_id, user_id, role) VALUES ($1, $2, 'owner')`,
      [ch.id, ctx.user.id]
    );
    return ch;
  });

  await audit({ workspace_id: ctx.workspace.id, actor_id: ctx.user.id, actor_email: ctx.user.email,
    ip, action: 'channel.create', target_type: 'channel', target_id: channel.id, outcome: 'success',
    details: { slug: channel.slug, type: channel.type, classification: channel.classification } });

  return channel;
}

export async function joinChannel(ctx: AuthContext, channel_id: string, ip: string | null): Promise<void> {
  const chRes = await query<Channel>(
    'SELECT * FROM channels WHERE id = $1 AND workspace_id = $2',
    [channel_id, ctx.workspace.id]
  );
  if (chRes.rowCount === 0) throw Object.assign(new Error('not_found'), { statusCode: 404 });
  const ch = chRes.rows[0];
  if (ch.type !== 'public') throw Object.assign(new Error('forbidden'), { statusCode: 403 });

  await query(
    `INSERT INTO channel_members (channel_id, user_id) VALUES ($1, $2)
       ON CONFLICT DO NOTHING`,
    [channel_id, ctx.user.id]
  );
  await audit({ workspace_id: ctx.workspace.id, actor_id: ctx.user.id, actor_email: ctx.user.email,
    ip, action: 'channel.join', target_type: 'channel', target_id: channel_id, outcome: 'success' });
}

export async function openDirectMessage(ctx: AuthContext, peer_user_id: string): Promise<Channel> {
  // DMs are stored as channels with type='direct' and two members
  // Look up an existing one
  const existing = await query<Channel>(
    `SELECT c.* FROM channels c
       JOIN channel_members m1 ON m1.channel_id = c.id AND m1.user_id = $1
       JOIN channel_members m2 ON m2.channel_id = c.id AND m2.user_id = $2
       WHERE c.workspace_id = $3 AND c.type = 'direct'
       LIMIT 1`,
    [ctx.user.id, peer_user_id, ctx.workspace.id]
  );
  if (existing.rowCount > 0) return existing.rows[0];

  return tx(async (client) => {
    const slug = `dm-${ctx.user.id.slice(0, 8)}-${peer_user_id.slice(0, 8)}`;
    const insertRes = await client.query<Channel>(
      `INSERT INTO channels (workspace_id, slug, display_name, type, classification, created_by)
       VALUES ($1,$2,$3,'direct',$4,$5) RETURNING *`,
      [ctx.workspace.id, slug, 'Direct message', ctx.workspace.classification_default, ctx.user.id]
    );
    const ch = insertRes.rows[0];
    await client.query(
      `INSERT INTO channel_members (channel_id, user_id) VALUES ($1, $2), ($1, $3)`,
      [ch.id, ctx.user.id, peer_user_id]
    );
    return ch;
  });
}

export async function archiveChannel(ctx: AuthContext, channel_id: string, ip: string | null): Promise<void> {
  if (!ctx.permissions.has(PERMS.CHANNEL_ARCHIVE) && !ctx.permissions.has(PERMS.WORKSPACE_ADMIN)) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }
  await query('UPDATE channels SET archived = TRUE WHERE id = $1 AND workspace_id = $2',
    [channel_id, ctx.workspace.id]);
  await audit({ workspace_id: ctx.workspace.id, actor_id: ctx.user.id, actor_email: ctx.user.email,
    ip, action: 'channel.archive', target_type: 'channel', target_id: channel_id, outcome: 'success' });
}

export async function getChannelAccess(
  user_id: string, channel_id: string
): Promise<{ allowed: boolean; e2ee_enabled: boolean } | null> {
  const res = await query<{ e2ee_enabled: boolean }>(
    `SELECT c.e2ee_enabled FROM channels c
       LEFT JOIN channel_members cm ON cm.channel_id = c.id AND cm.user_id = $1
       WHERE c.id = $2 AND (c.type = 'public' OR cm.user_id IS NOT NULL)
       LIMIT 1`,
    [user_id, channel_id]
  );
  if (res.rowCount === 0) return { allowed: false, e2ee_enabled: false };
  return { allowed: true, e2ee_enabled: !!res.rows[0].e2ee_enabled };
}

export async function canAccessChannel(user_id: string, channel_id: string): Promise<boolean> {
  const res = await query(
    `SELECT 1 FROM channels c
       LEFT JOIN channel_members cm ON cm.channel_id = c.id AND cm.user_id = $1
       WHERE c.id = $2 AND (c.type = 'public' OR cm.user_id IS NOT NULL)`,
    [user_id, channel_id]
  );
  return res.rowCount > 0;
}
