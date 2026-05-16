import { AccessToken } from 'livekit-server-sdk';
import { query, tx } from '../db/index.js';
import { config } from '../config/index.js';
import { audit } from '../lib/audit.js';
import {
  AuthContext,
  Meeting,
  MeetingWithParticipants,
  PERMS,
  Rsvp
} from '../types/index.js';

export interface CreateMeetingInput {
  title: string;
  description?: string | null;
  location?: string | null;
  starts_at: string;
  ends_at: string;
  channel_id?: string | null;
  participant_ids: string[];
  recurrence_rule?: string | null;
}

export interface UpdateMeetingInput {
  title?: string;
  description?: string | null;
  location?: string | null;
  starts_at?: string;
  ends_at?: string;
  channel_id?: string | null;
  participant_ids?: string[];
}

export interface MeetingJoinResult {
  meeting_id: string;
  livekit_url: string;
  token: string;
  room: string;
  starts_at: string;
  ends_at: string;
  title: string;
}

const RSVP_VALUES: Rsvp[] = ['pending', 'accepted', 'declined', 'tentative'];

function ensureWindow(starts_at: string, ends_at: string): void {
  const s = Date.parse(starts_at);
  const e = Date.parse(ends_at);
  if (Number.isNaN(s) || Number.isNaN(e)) {
    throw Object.assign(new Error('invalid_window'), { statusCode: 400 });
  }
  if (e <= s) {
    throw Object.assign(new Error('end_must_follow_start'), { statusCode: 400 });
  }
}

async function loadParticipants(meeting_id: string) {
  const r = await query<{
    meeting_id: string;
    user_id: string;
    rsvp: Rsvp;
    is_required: boolean;
    added_at: string;
    responded_at: string | null;
    display_name: string;
    email: string;
    avatar_url: string | null;
  }>(
    `SELECT mp.meeting_id, mp.user_id, mp.rsvp, mp.is_required,
            mp.added_at, mp.responded_at,
            u.display_name, u.email::text AS email, u.avatar_url
       FROM meeting_participants mp
       JOIN users u ON u.id = mp.user_id
      WHERE mp.meeting_id = $1
      ORDER BY u.display_name ASC`,
    [meeting_id]
  );
  return r.rows;
}

async function loadOrganizer(user_id: string) {
  const r = await query<{ id: string; display_name: string; email: string; avatar_url: string | null }>(
    `SELECT id, display_name, email::text AS email, avatar_url FROM users WHERE id = $1`,
    [user_id]
  );
  return r.rows[0] ?? null;
}

export async function getMeeting(
  ctx: AuthContext,
  meeting_id: string
): Promise<MeetingWithParticipants | null> {
  const r = await query<Meeting>(
    `SELECT * FROM meetings WHERE id = $1 AND workspace_id = $2`,
    [meeting_id, ctx.workspace.id]
  );
  if (r.rowCount === 0) return null;
  const meeting = r.rows[0];

  // Visibility: organizer, invited participants, or workspace admin.
  const isOrganizer = meeting.organizer_id === ctx.user.id;
  const isAdmin = ctx.permissions.has(PERMS.WORKSPACE_ADMIN);
  let isInvited = false;
  if (!isOrganizer && !isAdmin) {
    const mp = await query(
      'SELECT 1 FROM meeting_participants WHERE meeting_id = $1 AND user_id = $2',
      [meeting_id, ctx.user.id]
    );
    isInvited = mp.rowCount > 0;
  }
  if (!isOrganizer && !isAdmin && !isInvited) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }

  const [participants, organizer] = await Promise.all([
    loadParticipants(meeting_id),
    loadOrganizer(meeting.organizer_id)
  ]);
  return {
    ...meeting,
    participants,
    organizer: organizer ?? {
      id: meeting.organizer_id,
      display_name: '(removed user)',
      email: '',
      avatar_url: null
    }
  };
}

/**
 * Meetings the user is involved in (organizer or invited) within a date range.
 * Defaults to a generous 60-day window if no range is given.
 */
export async function listMeetings(
  ctx: AuthContext,
  opts: { from?: string; to?: string } = {}
): Promise<MeetingWithParticipants[]> {
  const from = opts.from ?? new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const to = opts.to ?? new Date(Date.now() + 60 * 24 * 60 * 60 * 1000).toISOString();

  const r = await query<Meeting>(
    `SELECT DISTINCT m.*
       FROM meetings m
       LEFT JOIN meeting_participants mp ON mp.meeting_id = m.id
      WHERE m.workspace_id = $1
        AND m.starts_at < $3
        AND m.ends_at > $2
        AND (m.organizer_id = $4 OR mp.user_id = $4)
      ORDER BY m.starts_at ASC`,
    [ctx.workspace.id, from, to, ctx.user.id]
  );
  if (r.rowCount === 0) return [];

  const ids = r.rows.map((m) => m.id);
  const partsRes = await query<{
    meeting_id: string;
    user_id: string;
    rsvp: Rsvp;
    is_required: boolean;
    added_at: string;
    responded_at: string | null;
    display_name: string;
    email: string;
    avatar_url: string | null;
  }>(
    `SELECT mp.meeting_id, mp.user_id, mp.rsvp, mp.is_required,
            mp.added_at, mp.responded_at,
            u.display_name, u.email::text AS email, u.avatar_url
       FROM meeting_participants mp
       JOIN users u ON u.id = mp.user_id
      WHERE mp.meeting_id = ANY($1::uuid[])`,
    [ids]
  );

  const orgIds = Array.from(new Set(r.rows.map((m) => m.organizer_id)));
  const orgRes = await query<{ id: string; display_name: string; email: string; avatar_url: string | null }>(
    `SELECT id, display_name, email::text AS email, avatar_url FROM users WHERE id = ANY($1::uuid[])`,
    [orgIds]
  );

  const partsByMeeting = new Map<string, (typeof partsRes.rows)>();
  for (const p of partsRes.rows) {
    const arr = partsByMeeting.get(p.meeting_id) ?? [];
    arr.push(p);
    partsByMeeting.set(p.meeting_id, arr);
  }
  const orgById = new Map(orgRes.rows.map((u) => [u.id, u]));

  return r.rows.map((m) => ({
    ...m,
    participants: partsByMeeting.get(m.id) ?? [],
    organizer:
      orgById.get(m.organizer_id) ?? {
        id: m.organizer_id,
        display_name: '(removed user)',
        email: '',
        avatar_url: null
      }
  }));
}

export async function createMeeting(
  ctx: AuthContext,
  input: CreateMeetingInput,
  ip: string | null
): Promise<MeetingWithParticipants> {
  ensureWindow(input.starts_at, input.ends_at);
  const title = input.title.trim();
  if (!title) throw Object.assign(new Error('title_required'), { statusCode: 400 });

  // Validate that any channel ref belongs to this workspace.
  if (input.channel_id) {
    const ch = await query('SELECT 1 FROM channels WHERE id = $1 AND workspace_id = $2', [
      input.channel_id,
      ctx.workspace.id
    ]);
    if (ch.rowCount === 0) {
      throw Object.assign(new Error('channel_not_found'), { statusCode: 404 });
    }
  }

  // Validate participant ids — must be active users in the same workspace.
  const uniqueIds = Array.from(new Set(input.participant_ids.filter((id) => id !== ctx.user.id)));
  if (uniqueIds.length > 0) {
    const users = await query<{ id: string }>(
      `SELECT id FROM users WHERE workspace_id = $1 AND id = ANY($2::uuid[]) AND status = 'active'`,
      [ctx.workspace.id, uniqueIds]
    );
    if (users.rowCount !== uniqueIds.length) {
      throw Object.assign(new Error('invalid_participants'), { statusCode: 400 });
    }
  }

  const room = `mtg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

  const meeting = await tx(async (client) => {
    const ins = await client.query(
      `INSERT INTO meetings
         (workspace_id, channel_id, organizer_id, title, description, location,
          starts_at, ends_at, livekit_room, recurrence_rule)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       RETURNING *`,
      [
        ctx.workspace.id,
        input.channel_id ?? null,
        ctx.user.id,
        title,
        input.description?.trim() || null,
        input.location?.trim() || null,
        input.starts_at,
        input.ends_at,
        room,
        input.recurrence_rule ?? null
      ]
    );
    const m: Meeting = ins.rows[0];

    // Organizer always attends (auto-accepted).
    await client.query(
      `INSERT INTO meeting_participants (meeting_id, user_id, rsvp, responded_at)
       VALUES ($1, $2, 'accepted', now())`,
      [m.id, ctx.user.id]
    );
    for (const uid of uniqueIds) {
      await client.query(
        `INSERT INTO meeting_participants (meeting_id, user_id) VALUES ($1, $2)`,
        [m.id, uid]
      );
    }
    return m;
  });

  await audit({
    workspace_id: ctx.workspace.id,
    actor_id: ctx.user.id,
    actor_email: ctx.user.email,
    ip,
    action: 'meeting.create',
    target_type: 'meeting',
    target_id: meeting.id,
    outcome: 'success',
    details: { title, starts_at: meeting.starts_at, invitees: uniqueIds.length }
  });

  const full = await getMeeting(ctx, meeting.id);
  if (!full) throw new Error('meeting_disappeared_post_insert');
  return full;
}

export async function updateMeeting(
  ctx: AuthContext,
  meeting_id: string,
  patch: UpdateMeetingInput,
  ip: string | null
): Promise<MeetingWithParticipants> {
  const r = await query<Meeting>(
    'SELECT * FROM meetings WHERE id = $1 AND workspace_id = $2',
    [meeting_id, ctx.workspace.id]
  );
  if (r.rowCount === 0) throw Object.assign(new Error('not_found'), { statusCode: 404 });
  const existing = r.rows[0];

  const isOrganizer = existing.organizer_id === ctx.user.id;
  const isAdmin = ctx.permissions.has(PERMS.WORKSPACE_ADMIN);
  if (!isOrganizer && !isAdmin) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }

  const starts_at = patch.starts_at ?? existing.starts_at;
  const ends_at = patch.ends_at ?? existing.ends_at;
  ensureWindow(starts_at, ends_at);

  await tx(async (client) => {
    await client.query(
      `UPDATE meetings
          SET title = COALESCE($2, title),
              description = COALESCE($3, description),
              location = COALESCE($4, location),
              starts_at = $5,
              ends_at = $6,
              channel_id = $7,
              updated_at = now(),
              reminder_sent_at = CASE WHEN $5 > now() THEN NULL ELSE reminder_sent_at END
        WHERE id = $1`,
      [
        meeting_id,
        patch.title?.trim() ?? null,
        patch.description !== undefined ? (patch.description?.trim() || null) : null,
        patch.location !== undefined ? (patch.location?.trim() || null) : null,
        starts_at,
        ends_at,
        patch.channel_id !== undefined ? patch.channel_id : existing.channel_id
      ]
    );

    if (patch.participant_ids) {
      const desired = Array.from(
        new Set([...patch.participant_ids.filter((id) => id !== existing.organizer_id), existing.organizer_id])
      );
      const users = await client.query(
        `SELECT id FROM users WHERE workspace_id = $1 AND id = ANY($2::uuid[]) AND status = 'active'`,
        [ctx.workspace.id, desired]
      );
      if (users.rowCount !== desired.length) {
        throw Object.assign(new Error('invalid_participants'), { statusCode: 400 });
      }
      await client.query(
        `DELETE FROM meeting_participants WHERE meeting_id = $1 AND user_id <> ALL($2::uuid[])`,
        [meeting_id, desired]
      );
      for (const uid of desired) {
        await client.query(
          `INSERT INTO meeting_participants (meeting_id, user_id)
           VALUES ($1, $2)
           ON CONFLICT (meeting_id, user_id) DO NOTHING`,
          [meeting_id, uid]
        );
      }
    }
  });

  await audit({
    workspace_id: ctx.workspace.id,
    actor_id: ctx.user.id,
    actor_email: ctx.user.email,
    ip,
    action: 'meeting.update',
    target_type: 'meeting',
    target_id: meeting_id,
    outcome: 'success'
  });

  const full = await getMeeting(ctx, meeting_id);
  if (!full) throw new Error('not_found_post_update');
  return full;
}

export async function cancelMeeting(
  ctx: AuthContext,
  meeting_id: string,
  ip: string | null
): Promise<{ workspace_id: string; participant_ids: string[] }> {
  const r = await query<Meeting>(
    'SELECT * FROM meetings WHERE id = $1 AND workspace_id = $2',
    [meeting_id, ctx.workspace.id]
  );
  if (r.rowCount === 0) throw Object.assign(new Error('not_found'), { statusCode: 404 });
  const existing = r.rows[0];

  const isOrganizer = existing.organizer_id === ctx.user.id;
  const isAdmin =
    ctx.permissions.has(PERMS.WORKSPACE_ADMIN) || ctx.permissions.has(PERMS.MEETING_DELETE_ANY);
  if (!isOrganizer && !isAdmin) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }

  const parts = await query<{ user_id: string }>(
    'SELECT user_id FROM meeting_participants WHERE meeting_id = $1',
    [meeting_id]
  );

  await query('UPDATE meetings SET cancelled_at = now(), updated_at = now() WHERE id = $1', [meeting_id]);

  await audit({
    workspace_id: ctx.workspace.id,
    actor_id: ctx.user.id,
    actor_email: ctx.user.email,
    ip,
    action: 'meeting.cancel',
    target_type: 'meeting',
    target_id: meeting_id,
    outcome: 'success'
  });

  return { workspace_id: ctx.workspace.id, participant_ids: parts.rows.map((p) => p.user_id) };
}

export async function setRsvp(
  ctx: AuthContext,
  meeting_id: string,
  rsvp: Rsvp
): Promise<MeetingWithParticipants> {
  if (!RSVP_VALUES.includes(rsvp)) {
    throw Object.assign(new Error('invalid_rsvp'), { statusCode: 400 });
  }
  const upd = await query(
    `UPDATE meeting_participants
        SET rsvp = $3, responded_at = now()
      WHERE meeting_id = $1 AND user_id = $2
      RETURNING meeting_id`,
    [meeting_id, ctx.user.id, rsvp]
  );
  if (upd.rowCount === 0) {
    // Either not invited, or meeting doesn't exist. Verify which.
    const m = await query('SELECT 1 FROM meetings WHERE id = $1 AND workspace_id = $2', [
      meeting_id,
      ctx.workspace.id
    ]);
    if (m.rowCount === 0) throw Object.assign(new Error('not_found'), { statusCode: 404 });
    throw Object.assign(new Error('not_invited'), { statusCode: 403 });
  }
  const full = await getMeeting(ctx, meeting_id);
  if (!full) throw new Error('not_found_post_rsvp');
  return full;
}

/**
 * Issue a LiveKit access token for joining a scheduled meeting.
 * Allowed for the organizer and any invited participant.
 * Refuses if the meeting is cancelled or more than 15 minutes before start time.
 */
export async function joinMeeting(
  ctx: AuthContext,
  meeting_id: string,
  ip: string | null
): Promise<MeetingJoinResult> {
  if (!config.LIVEKIT_URL || !config.LIVEKIT_API_KEY || !config.LIVEKIT_API_SECRET) {
    throw Object.assign(new Error('video_not_configured'), { statusCode: 503 });
  }

  const r = await query<Meeting>(
    'SELECT * FROM meetings WHERE id = $1 AND workspace_id = $2',
    [meeting_id, ctx.workspace.id]
  );
  if (r.rowCount === 0) throw Object.assign(new Error('not_found'), { statusCode: 404 });
  const m = r.rows[0];

  if (m.cancelled_at) throw Object.assign(new Error('meeting_cancelled'), { statusCode: 410 });

  const isOrganizer = m.organizer_id === ctx.user.id;
  let isInvited = false;
  if (!isOrganizer) {
    const mp = await query(
      'SELECT 1 FROM meeting_participants WHERE meeting_id = $1 AND user_id = $2',
      [meeting_id, ctx.user.id]
    );
    isInvited = mp.rowCount > 0;
  }
  if (!isOrganizer && !isInvited) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }

  // Open the join window 15 minutes early; allow joining for the full duration plus a 30-min grace.
  const now = Date.now();
  const opens = Date.parse(m.starts_at) - 15 * 60 * 1000;
  const closes = Date.parse(m.ends_at) + 30 * 60 * 1000;
  if (now < opens) throw Object.assign(new Error('meeting_not_started'), { statusCode: 425 });
  if (now > closes) throw Object.assign(new Error('meeting_ended'), { statusCode: 410 });

  const at = new AccessToken(config.LIVEKIT_API_KEY, config.LIVEKIT_API_SECRET, {
    identity: ctx.user.id,
    name: ctx.user.display_name,
    ttl: '4h'
  });
  at.addGrant({
    room: m.livekit_room,
    roomJoin: true,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true
  });

  await audit({
    workspace_id: ctx.workspace.id,
    actor_id: ctx.user.id,
    actor_email: ctx.user.email,
    ip,
    action: 'meeting.join',
    target_type: 'meeting',
    target_id: meeting_id,
    outcome: 'success'
  });

  return {
    meeting_id: m.id,
    livekit_url: config.LIVEKIT_URL,
    token: await at.toJwt(),
    room: m.livekit_room,
    starts_at: m.starts_at,
    ends_at: m.ends_at,
    title: m.title
  };
}

/**
 * Find meetings whose `starts_at` lands inside the reminder window
 * (between `now + minBefore` and `now + maxBefore`) and have not yet
 * had a reminder sent. Marks reminder_sent_at to make this idempotent.
 */
export async function claimUpcomingForReminder(
  minBeforeMin: number,
  maxBeforeMin: number
): Promise<Array<Meeting & { participant_ids: string[] }>> {
  const r = await query<Meeting>(
    `UPDATE meetings
        SET reminder_sent_at = now()
      WHERE id IN (
        SELECT id FROM meetings
         WHERE cancelled_at IS NULL
           AND reminder_sent_at IS NULL
           AND starts_at BETWEEN now() + ($1 || ' minutes')::interval
                              AND now() + ($2 || ' minutes')::interval
         FOR UPDATE SKIP LOCKED
      )
      RETURNING *`,
    [String(minBeforeMin), String(maxBeforeMin)]
  );
  if (r.rowCount === 0) return [];
  const ids = r.rows.map((m) => m.id);
  const parts = await query<{ meeting_id: string; user_id: string }>(
    `SELECT meeting_id, user_id FROM meeting_participants WHERE meeting_id = ANY($1::uuid[])`,
    [ids]
  );
  const byMeeting = new Map<string, string[]>();
  for (const p of parts.rows) {
    const arr = byMeeting.get(p.meeting_id) ?? [];
    arr.push(p.user_id);
    byMeeting.set(p.meeting_id, arr);
  }
  return r.rows.map((m) => ({ ...m, participant_ids: byMeeting.get(m.id) ?? [] }));
}
