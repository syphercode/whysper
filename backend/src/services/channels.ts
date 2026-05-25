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
  starred: boolean;
  incident_active: boolean;
  incident_started_at: string | null;
  incident_started_by: string | null;
  incident_summary: string | null;
  /** True when the user is in this channel as a cross-workspace guest.
   *  The sidebar groups these into a dedicated "Shared" section. */
  is_guest: boolean;
  /** Host workspace's display name — shown next to the channel for guest
   *  rows so it's obvious which org the channel lives in. */
  host_workspace_name: string | null;
}

export async function listChannels(ctx: AuthContext): Promise<ChannelListItem[]> {
  // Returns three kinds of channels:
  //  1. Public channels in the user's active workspace.
  //  2. Private channels in the active workspace the user is a member of.
  //  3. Channels in OTHER workspaces where the user is an explicit member
  //     (cross-org guest). These are flagged via is_guest=true.
  // For (3), unread/mention counts still work because they're driven by
  // the user's last_read cursor and their own mention rows.
  const res = await query<ChannelListItem>(
    `SELECT DISTINCT c.*,
       CASE WHEN c.type = 'direct'
         THEN (SELECT peer.user_id FROM channel_members peer
                 WHERE peer.channel_id = c.id AND peer.user_id <> $1
                 LIMIT 1)
         ELSE NULL
       END AS peer_user_id,
       COALESCE(cm.notification_pref, 'all') AS notification_pref,
       COALESCE(cm.starred, FALSE) AS starred,
       COALESCE(cm.is_guest, FALSE) AS is_guest,
       CASE WHEN c.workspace_id <> $2
         THEN w.display_name
         ELSE NULL
       END AS host_workspace_name,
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
       LEFT JOIN workspaces w ON w.id = c.workspace_id
       WHERE c.archived = FALSE
         AND (
           (c.workspace_id = $2 AND (c.type = 'public' OR cm.user_id IS NOT NULL))
           OR (c.workspace_id <> $2 AND cm.user_id IS NOT NULL)
         )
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

export async function setChannelStarred(
  ctx: AuthContext,
  channel_id: string,
  starred: boolean
): Promise<void> {
  if (!await canAccessChannel(ctx.user.id, channel_id)) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }
  await query(
    `INSERT INTO channel_members (channel_id, user_id, starred)
       VALUES ($1, $2, $3)
     ON CONFLICT (channel_id, user_id)
       DO UPDATE SET starred = EXCLUDED.starred`,
    [channel_id, ctx.user.id, starred]
  );
}

/**
 * Invite an existing user from any workspace into this channel as a guest.
 *
 * Constraints, enforced in order:
 *   - The actor must be a host-workspace member of the channel (no guest
 *     gets to invite further guests; the inviter has to be on the inside).
 *   - The target user must exist by email (we don't create accounts here;
 *     that's the invitation flow).
 *   - We do NOT add the target to the host workspace — guest access is
 *     channel-scoped only.
 *
 * Returns { id, email, display_name, is_guest } so the caller can update
 * its member list optimistically.
 */
export async function inviteGuestToChannel(
  ctx: AuthContext,
  channel_id: string,
  email: string,
  ip: string | null
): Promise<{ id: string; email: string; display_name: string; is_guest: boolean }> {
  // Caller must be a host-workspace member of the channel.
  const access = await query<{ workspace_id: string }>(
    `SELECT c.workspace_id
       FROM channels c
       JOIN channel_members cm ON cm.channel_id = c.id AND cm.user_id = $1
      WHERE c.id = $2 AND cm.is_guest = FALSE`,
    [ctx.user.id, channel_id]
  );
  if (access.rowCount === 0) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }
  const hostWorkspaceId = access.rows[0].workspace_id;

  // Resolve the target user across all workspaces by email.
  const target = await query<{ id: string; email: string; display_name: string; workspace_id: string }>(
    `SELECT id, email, display_name, workspace_id
       FROM users WHERE email = $1 AND status = 'active' LIMIT 1`,
    [email]
  );
  if (target.rowCount === 0) {
    throw Object.assign(new Error('user_not_found'), { statusCode: 404 });
  }
  const u = target.rows[0];
  const isGuest = u.workspace_id !== hostWorkspaceId;

  // Idempotent insert. Re-inviting an existing member is a no-op (but we
  // still flip is_guest if the value drifted somehow).
  await query(
    `INSERT INTO channel_members (channel_id, user_id, is_guest)
       VALUES ($1, $2, $3)
     ON CONFLICT (channel_id, user_id)
       DO UPDATE SET is_guest = EXCLUDED.is_guest`,
    [channel_id, u.id, isGuest]
  );

  await audit({
    workspace_id: ctx.workspace.id,
    actor_id: ctx.user.id, actor_email: ctx.user.email, ip,
    action: 'channel.guest_invite',
    target_type: 'channel', target_id: channel_id,
    outcome: 'success',
    details: { invited_user_id: u.id, invited_email: u.email, is_guest: isGuest }
  });

  return { id: u.id, email: u.email, display_name: u.display_name, is_guest: isGuest };
}

export interface IncidentState {
  incident_active: boolean;
  incident_started_at: string | null;
  incident_started_by: string | null;
  incident_summary: string | null;
}

/**
 * Flip a channel into (or out of) incident mode. Posts a system message
 * announcing the change and audits the action. Idempotent — re-activating
 * an already-active incident only updates the summary.
 */
export async function setChannelIncident(
  ctx: AuthContext,
  channel_id: string,
  active: boolean,
  summary: string | null,
  ip: string | null
): Promise<IncidentState> {
  if (!await canAccessChannel(ctx.user.id, channel_id)) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }
  // No bespoke permission yet — channel members can flip the bit. Audit log
  // captures who/when so abuse is traceable.
  const result = await tx(async (client) => {
    let row;
    if (active) {
      row = await client.query<IncidentState>(
        `UPDATE channels
            SET incident_active = TRUE,
                incident_started_at = COALESCE(incident_started_at, now()),
                incident_started_by = COALESCE(incident_started_by, $2),
                incident_summary = $3,
                updated_at = now()
          WHERE id = $1
        RETURNING incident_active, incident_started_at, incident_started_by, incident_summary`,
        [channel_id, ctx.user.id, summary]
      );
    } else {
      row = await client.query<IncidentState>(
        `UPDATE channels
            SET incident_active = FALSE,
                incident_started_at = NULL,
                incident_started_by = NULL,
                incident_summary = NULL,
                updated_at = now()
          WHERE id = $1
        RETURNING incident_active, incident_started_at, incident_started_by, incident_summary`,
        [channel_id]
      );
    }
    // System message — gives everyone with this channel open immediate context.
    const body = active
      ? `🚨 **Incident declared** by ${ctx.user.display_name}${summary ? ` — ${summary}` : ''}`
      : `✅ **Incident resolved** by ${ctx.user.display_name}`;
    await client.query(
      `INSERT INTO messages (channel_id, user_id, body, body_html, is_system, metadata)
         VALUES ($1, $2, $3, $4, TRUE, $5)`,
      [channel_id, ctx.user.id, body, body, { kind: active ? 'incident.start' : 'incident.resolve' }]
    );
    return row.rows[0];
  });

  await audit({
    workspace_id: ctx.workspace.id,
    actor_id: ctx.user.id,
    actor_email: ctx.user.email,
    ip,
    action: active ? 'incident.start' : 'incident.resolve',
    target_type: 'channel',
    target_id: channel_id,
    outcome: 'success',
    details: { summary }
  });

  return result;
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
  // A user can access a channel when EITHER they are an explicit member
  // (host or guest) OR the channel is public AND they belong to the
  // channel's host workspace. The workspace check matters for cross-org
  // guests: a user from workspace A should not see workspace B's public
  // channels just because the type column says 'public'.
  const res = await query(
    `SELECT 1
       FROM channels c
       LEFT JOIN channel_members cm
              ON cm.channel_id = c.id AND cm.user_id = $1
       LEFT JOIN user_workspaces uw
              ON uw.user_id = $1 AND uw.workspace_id = c.workspace_id
       WHERE c.id = $2
         AND (
           cm.user_id IS NOT NULL
           OR (c.type = 'public' AND uw.user_id IS NOT NULL)
         )`,
    [user_id, channel_id]
  );
  return res.rowCount > 0;
}
