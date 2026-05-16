import { AccessToken } from 'livekit-server-sdk';
import { query } from '../db/index.js';
import { config } from '../config/index.js';
import { audit } from '../lib/audit.js';
import { AuthContext, PERMS } from '../types/index.js';
import { canAccessChannel } from './channels.js';

export interface HuddleTokenResult {
  livekit_url: string;
  token: string;
  room: string;
  huddle_id: string;
  started_by: string;
  started_at: string;
}

export interface ActiveHuddleInfo {
  id: string;
  channel_id: string;
  started_by: string;
  started_at: string;
  room: string;
}

/**
 * Start (or join) a huddle in a channel. Each channel has at most one active
 * huddle at a time; subsequent joins reuse the existing room.
 */
export async function startOrJoinHuddle(ctx: AuthContext, channel_id: string, ip: string | null): Promise<HuddleTokenResult> {
  if (!config.LIVEKIT_URL || !config.LIVEKIT_API_KEY || !config.LIVEKIT_API_SECRET) {
    throw Object.assign(new Error('huddles_not_configured'), { statusCode: 503 });
  }
  if (!await canAccessChannel(ctx.user.id, channel_id)) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }

  // Find an active huddle or create one
  let huddle = await query<{ id: string; livekit_room: string; started_by: string; started_at: string }>(
    `SELECT id, livekit_room, started_by, started_at FROM huddles
       WHERE channel_id = $1 AND ended_at IS NULL
       ORDER BY started_at DESC LIMIT 1`,
    [channel_id]
  );

  let huddle_id: string;
  let room: string;
  let started_by: string;
  let started_at: string;
  let isNew = false;
  if (huddle.rowCount > 0) {
    huddle_id = huddle.rows[0].id;
    room = huddle.rows[0].livekit_room;
    started_by = huddle.rows[0].started_by;
    started_at = huddle.rows[0].started_at;
  } else {
    room = `sc-${channel_id.slice(0, 8)}-${Date.now().toString(36)}`;
    const ins = await query<{ id: string; started_at: string }>(
      `INSERT INTO huddles (channel_id, started_by, livekit_room)
       VALUES ($1, $2, $3) RETURNING id, started_at`,
      [channel_id, ctx.user.id, room]
    );
    huddle_id = ins.rows[0].id;
    started_by = ctx.user.id;
    started_at = ins.rows[0].started_at;
    isNew = true;
    await audit({
      workspace_id: ctx.workspace.id, actor_id: ctx.user.id, actor_email: ctx.user.email,
      ip, action: 'huddle.start', target_type: 'channel', target_id: channel_id, outcome: 'success',
      details: { huddle_id, room }
    });
  }

  const at = new AccessToken(config.LIVEKIT_API_KEY, config.LIVEKIT_API_SECRET, {
    identity: ctx.user.id,
    name: ctx.user.display_name,
    ttl: '4h'
  });
  at.addGrant({
    room,
    roomJoin: true,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true
  });

  return {
    livekit_url: config.LIVEKIT_URL,
    token: await at.toJwt(),
    room,
    huddle_id,
    started_by,
    started_at,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ...(isNew ? { isNew: true } : {})
  } as HuddleTokenResult & { isNew?: boolean };
}

export async function getActiveHuddleForChannel(ctx: AuthContext, channel_id: string): Promise<ActiveHuddleInfo | null> {
  if (!await canAccessChannel(ctx.user.id, channel_id)) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }
  const r = await query<{ id: string; channel_id: string; started_by: string; started_at: string; livekit_room: string }>(
    `SELECT id, channel_id, started_by, started_at, livekit_room
       FROM huddles
       WHERE channel_id = $1 AND ended_at IS NULL
       ORDER BY started_at DESC LIMIT 1`,
    [channel_id]
  );
  if (r.rowCount === 0) return null;
  const row = r.rows[0];
  return {
    id: row.id,
    channel_id: row.channel_id,
    started_by: row.started_by,
    started_at: row.started_at,
    room: row.livekit_room
  };
}

/**
 * End a huddle. Allowed for the user who started it or workspace admins.
 * Returns the channel_id so callers can broadcast.
 */
export async function endHuddleForChannel(ctx: AuthContext, huddle_id: string, ip: string | null): Promise<{ channel_id: string } | null> {
  const r = await query<{ id: string; channel_id: string; started_by: string; ended_at: string | null }>(
    `SELECT id, channel_id, started_by, ended_at FROM huddles WHERE id = $1`,
    [huddle_id]
  );
  if (r.rowCount === 0) throw Object.assign(new Error('not_found'), { statusCode: 404 });
  const h = r.rows[0];
  if (h.ended_at) return null;
  const isStarter = h.started_by === ctx.user.id;
  const isAdmin = ctx.permissions.has(PERMS.WORKSPACE_ADMIN);
  if (!isStarter && !isAdmin) throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  if (!await canAccessChannel(ctx.user.id, h.channel_id)) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }
  await query(`UPDATE huddles SET ended_at = now() WHERE id = $1 AND ended_at IS NULL`, [huddle_id]);
  await audit({
    workspace_id: ctx.workspace.id, actor_id: ctx.user.id, actor_email: ctx.user.email,
    ip, action: 'huddle.end', target_type: 'huddle', target_id: huddle_id, outcome: 'success'
  });
  return { channel_id: h.channel_id };
}

// Kept for back-compat
export async function endHuddle(huddle_id: string): Promise<void> {
  await query(`UPDATE huddles SET ended_at = now() WHERE id = $1 AND ended_at IS NULL`, [huddle_id]);
}
