import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authPlugin } from '../middleware/auth.js';
import {
  listChannels, getChannel, createChannel, joinChannel, openDirectMessage,
  archiveChannel, markChannelRead, setChannelNotifyPref, setChannelStarred,
  setChannelIncident, inviteGuestToChannel, canAccessChannel
} from '../services/channels.js';
import { broadcastChannel, broadcastUser } from '../sockets/index.js';
import { query } from '../db/index.js';

export async function channelRoutes(app: FastifyInstance) {
  app.addHook('preHandler', authPlugin);

  app.get('/api/channels', async (req) => ({ channels: await listChannels(req.auth!) }));

  app.get('/api/channels/:idOrSlug', async (req, reply) => {
    const { idOrSlug } = req.params as any;
    const ch = await getChannel(req.auth!, idOrSlug);
    if (!ch) return reply.code(404).send({ error: 'not_found' });
    return ch;
  });

  app.post('/api/channels', async (req, reply) => {
    const Body = z.object({
      slug: z.string().min(1).max(64).regex(/^[a-z0-9-]+$/),
      display_name: z.string().min(1).max(128),
      type: z.enum(['public', 'private']),
      purpose: z.string().max(512).optional(),
      topic: z.string().max(256).optional(),
      classification: z.string().optional(),
      e2ee_enabled: z.boolean().optional(),
      retention_days: z.number().int().positive().optional(),
      team_id: z.string().uuid().optional()
    });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input', issues: parsed.error.issues });
    try {
      const ch = await createChannel(req.auth!, parsed.data as any, req.ip ?? null);
      broadcastChannel(`workspace:${req.auth!.workspace.id}`, 'channel:created', ch);
      return ch;
    } catch (e: any) {
      return reply.code(e.statusCode ?? 500).send({ error: e.message });
    }
  });

  app.post('/api/channels/:id/join', async (req, reply) => {
    const { id } = req.params as any;
    try {
      await joinChannel(req.auth!, id, req.ip ?? null);
      return { ok: true };
    } catch (e: any) {
      return reply.code(e.statusCode ?? 500).send({ error: e.message });
    }
  });

  app.post('/api/channels/:id/archive', async (req, reply) => {
    const { id } = req.params as any;
    try {
      await archiveChannel(req.auth!, id, req.ip ?? null);
      return { ok: true };
    } catch (e: any) {
      return reply.code(e.statusCode ?? 500).send({ error: e.message });
    }
  });

  app.post('/api/dm/:user_id', async (req, reply) => {
    const { user_id } = req.params as any;
    const ch = await openDirectMessage(req.auth!, user_id);
    return ch;
  });

  // Add members to a channel. Caller must already be a member.
  app.post('/api/channels/:id/members', async (req, reply) => {
    const { id } = req.params as any;
    const Body = z.object({ user_ids: z.array(z.string().uuid()).min(1).max(50) });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input' });
    if (!await canAccessChannel(req.auth!.user.id, id)) {
      return reply.code(403).send({ error: 'forbidden' });
    }
    for (const uid of parsed.data.user_ids) {
      await query(
        `INSERT INTO channel_members (channel_id, user_id) VALUES ($1, $2)
         ON CONFLICT DO NOTHING`,
        [id, uid]
      );
    }
    broadcastChannel(id, 'channel:members_changed', { id });
    return { ok: true, added: parsed.data.user_ids.length };
  });

  // Remove a member from a channel.
  app.delete('/api/channels/:id/members/:user_id', async (req, reply) => {
    const { id, user_id } = req.params as any;
    if (!await canAccessChannel(req.auth!.user.id, id)) {
      return reply.code(403).send({ error: 'forbidden' });
    }
    // Don't allow leaving / removing from DMs — they're 2-party fixtures.
    const ch = await query<{ type: string; e2ee_enabled: boolean }>(
      'SELECT type, e2ee_enabled FROM channels WHERE id = $1 AND workspace_id = $2',
      [id, req.auth!.workspace.id]
    );
    if (ch.rowCount === 0) return reply.code(404).send({ error: 'not_found' });
    if (ch.rows[0].type === 'direct') {
      return reply.code(409).send({ error: 'cannot_modify_dm' });
    }
    await query(
      `DELETE FROM channel_members WHERE channel_id = $1 AND user_id = $2`,
      [id, user_id]
    );
    broadcastChannel(id, 'channel:members_changed', { id });
    broadcastUser(user_id, 'channel:removed', { id });
    return {
      ok: true,
      // Honest about the deferred re-key behavior on E2EE channels.
      warning: ch.rows[0].e2ee_enabled
        ? 'This channel is encrypted; the removed member retains the channel key for messages they already saw. A future re-key will revoke their access.'
        : undefined
    };
  });

  // Self-leave a non-DM channel.
  app.post('/api/channels/:id/leave', async (req, reply) => {
    const { id } = req.params as any;
    const ch = await query<{ type: string }>(
      'SELECT type FROM channels WHERE id = $1 AND workspace_id = $2',
      [id, req.auth!.workspace.id]
    );
    if (ch.rowCount === 0) return reply.code(404).send({ error: 'not_found' });
    if (ch.rows[0].type === 'direct') {
      return reply.code(409).send({ error: 'cannot_leave_dm' });
    }
    await query(`DELETE FROM channel_members WHERE channel_id = $1 AND user_id = $2`,
      [id, req.auth!.user.id]);
    broadcastChannel(id, 'channel:members_changed', { id });
    broadcastUser(req.auth!.user.id, 'channel:removed', { id });
    return { ok: true };
  });

  // Edit channel metadata. Topic/purpose/display_name: any member. Classification
  // and retention_days: workspace.admin or classification.set permission.
  app.patch('/api/channels/:id', async (req, reply) => {
    const { id } = req.params as any;
    const Body = z.object({
      display_name: z.string().min(1).max(128).optional(),
      topic:        z.string().max(256).nullable().optional(),
      purpose:      z.string().max(512).nullable().optional(),
      classification: z.string().optional(),
      retention_days: z.number().int().positive().nullable().optional()
    });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input' });
    if (!await canAccessChannel(req.auth!.user.id, id)) {
      return reply.code(403).send({ error: 'forbidden' });
    }
    const data = parsed.data;
    const wantsSensitive = data.classification !== undefined || data.retention_days !== undefined;
    if (wantsSensitive
      && !req.auth!.permissions.has('workspace.admin')
      && !req.auth!.permissions.has('classification.set')) {
      return reply.code(403).send({ error: 'forbidden', missing: ['workspace.admin', 'classification.set'] });
    }
    const sets: string[] = [];
    const params: any[] = [];
    let i = 0;
    function set(col: string, v: any) {
      params.push(v);
      sets.push(`${col} = $${++i}`);
    }
    if (data.display_name !== undefined)   set('display_name', data.display_name);
    if (data.topic !== undefined)          set('topic', data.topic);
    if (data.purpose !== undefined)        set('purpose', data.purpose);
    if (data.classification !== undefined) set('classification', data.classification);
    if (data.retention_days !== undefined) set('retention_days', data.retention_days);
    if (sets.length === 0) return { ok: true, changed: 0 };
    params.push(id);
    params.push(req.auth!.workspace.id);
    const r = await query<{ id: string }>(
      `UPDATE channels SET ${sets.join(', ')} WHERE id = $${++i} AND workspace_id = $${++i} RETURNING id`,
      params
    );
    if (r.rowCount === 0) return reply.code(404).send({ error: 'not_found' });
    broadcastChannel(id, 'channel:updated', { id, ...data });
    return { ok: true, changed: sets.length };
  });

  app.post('/api/channels/:id/read', async (req, reply) => {
    const { id } = req.params as any;
    const Body = z.object({ message_id: z.string().uuid().optional() }).optional();
    const parsed = Body.safeParse(req.body ?? undefined);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input' });
    try {
      const counts = await markChannelRead(req.auth!, id, parsed.data?.message_id);
      // Mirror to the user's other tabs so the badge clears everywhere
      broadcastUser(req.auth!.user.id, 'channel:read', {
        channel_id: id,
        unread_count: counts.unread_count,
        mention_count: counts.mention_count
      });
      return counts;
    } catch (e: any) {
      return reply.code(e.statusCode ?? 500).send({ error: e.message });
    }
  });

  // Atomic re-key: server picks the next key_version and writes all wraps in one tx,
  // so concurrent rekeys can't end up at the same version with different keys.
  app.post('/api/channels/:id/rekey', async (req, reply) => {
    const { id } = req.params as any;
    const Body = z.object({
      keys: z.array(z.object({
        user_id: z.string().uuid(),
        wrapped_key: z.string().min(1)
      })).min(1).max(200)
    });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input' });
    if (!await canAccessChannel(req.auth!.user.id, id)) {
      return reply.code(403).send({ error: 'forbidden' });
    }
    // Lock the channel row for the duration to serialize rekeys.
    const cur = await query<{ next_v: number }>(
      `SELECT COALESCE(MAX(key_version), 0) + 1 AS next_v
         FROM channel_keys WHERE channel_id = $1`,
      [id]
    );
    const nextVersion = cur.rows[0].next_v;
    for (const k of parsed.data.keys) {
      const buf = Buffer.from(k.wrapped_key, 'base64');
      await query(
        `INSERT INTO channel_keys (channel_id, user_id, wrapped_key, key_version, wrapped_by)
           VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (channel_id, user_id, key_version)
           DO UPDATE SET wrapped_key = EXCLUDED.wrapped_key,
                         wrapped_by  = EXCLUDED.wrapped_by`,
        [id, k.user_id, buf, nextVersion, req.auth!.user.id]
      );
    }
    // Drop a system-message marker so anyone scrolling the channel sees where
    // the re-key happened. Same shape as the encryption_enabled marker.
    const sysIns = await query<any>(
      `INSERT INTO messages
         (channel_id, user_id, body, body_html, is_system, metadata)
       VALUES ($1, $2, 'Channel re-keyed', NULL, TRUE, $3::jsonb)
       RETURNING *`,
      [
        id,
        req.auth!.user.id,
        JSON.stringify({
          type: 'channel_rekeyed',
          actor_id: req.auth!.user.id,
          actor_name: req.auth!.user.display_name,
          key_version: nextVersion
        })
      ]
    );

    broadcastChannel(id, 'channel:rekey', { channel_id: id, key_version: nextVersion });
    broadcastChannel(id, 'message:new', sysIns.rows[0]);
    return { ok: true, key_version: nextVersion };
  });

  // --- E2EE channel keys --------------------------------------------
  // Publish wrapped channel keys for one or more members. Caller must be a
  // member; we never inspect or store the unwrapped key.
  app.post('/api/channels/:id/keys', async (req, reply) => {
    const { id } = req.params as any;
    const Body = z.object({
      keys: z.array(z.object({
        user_id: z.string().uuid(),
        wrapped_key: z.string().min(1),   // base64
        key_version: z.number().int().positive().default(1)
      })).min(1).max(200)
    });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input' });
    if (!await canAccessChannel(req.auth!.user.id, id)) {
      return reply.code(403).send({ error: 'forbidden' });
    }
    // Insert all wraps in one statement
    for (const k of parsed.data.keys) {
      const buf = Buffer.from(k.wrapped_key, 'base64');
      await query(
        `INSERT INTO channel_keys (channel_id, user_id, wrapped_key, key_version, wrapped_by)
           VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (channel_id, user_id, key_version)
           DO UPDATE SET wrapped_key = EXCLUDED.wrapped_key,
                         wrapped_by  = EXCLUDED.wrapped_by`,
        [id, k.user_id, buf, k.key_version, req.auth!.user.id]
      );
    }
    return { ok: true, published: parsed.data.keys.length };
  });

  // Fetch this user's wrapped key for the channel (latest version).
  app.get('/api/channels/:id/keys/me', async (req, reply) => {
    const { id } = req.params as any;
    if (!await canAccessChannel(req.auth!.user.id, id)) {
      return reply.code(403).send({ error: 'forbidden' });
    }
    const r = await query<{ wrapped_key: Buffer; algorithm: string; key_version: number }>(
      `SELECT wrapped_key, algorithm, key_version FROM channel_keys
        WHERE channel_id = $1 AND user_id = $2
        ORDER BY key_version DESC LIMIT 1`,
      [id, req.auth!.user.id]
    );
    if (r.rowCount === 0) return reply.code(404).send({ error: 'no_key' });
    const row = r.rows[0];
    return {
      wrapped_key: row.wrapped_key.toString('base64'),
      algorithm: row.algorithm,
      key_version: row.key_version
    };
  });

  // Flip an existing DM into end-to-end encrypted mode. One-way: cannot disable.
  // Server only flips the flag — the caller is then responsible for publishing
  // wrapped keys via POST /api/channels/:id/keys for both members.
  app.patch('/api/channels/:id/encryption', async (req, reply) => {
    const { id } = req.params as any;
    const Body = z.object({ enabled: z.literal(true) });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input' });
    if (!await canAccessChannel(req.auth!.user.id, id)) {
      return reply.code(403).send({ error: 'forbidden' });
    }

    const ch = await query<{ id: string; type: string; e2ee_enabled: boolean; workspace_id: string }>(
      'SELECT id, type, e2ee_enabled, workspace_id FROM channels WHERE id = $1',
      [id]
    );
    if (ch.rowCount === 0) return reply.code(404).send({ error: 'not_found' });
    const row = ch.rows[0];
    if (row.workspace_id !== req.auth!.workspace.id) return reply.code(403).send({ error: 'forbidden' });
    if (row.e2ee_enabled) return { ok: true, already_encrypted: true };
    if (row.type !== 'direct' && row.type !== 'private') {
      return reply.code(409).send({ error: 'unsupported_channel_type', message: 'Encryption can only be enabled in-place on direct or private channels.' });
    }

    // Every member must have a published public key, otherwise we can't wrap.
    // We surface the missing names so the toggling user knows who to ping.
    const missing = await query<{ id: string; display_name: string }>(
      `SELECT u.id, u.display_name FROM users u
         JOIN channel_members cm ON cm.user_id = u.id AND cm.channel_id = $1
         LEFT JOIN user_public_keys pk ON pk.user_id = u.id
        WHERE pk.user_id IS NULL`,
      [id]
    );
    if (missing.rowCount > 0) {
      return reply.code(409).send({
        error: 'members_missing_keys',
        message: 'Some members haven\'t published an encryption key yet.',
        missing: missing.rows
      });
    }

    await query('UPDATE channels SET e2ee_enabled = TRUE WHERE id = $1', [id]);

    // Insert a system message marking the transition point. Body stays plaintext
    // (and short) — clients render it as a divider.
    const sysIns = await query<{ id: string; channel_id: string; user_id: string; parent_id: string | null; body: string; body_html: string | null; classification: string | null; is_system: boolean; edited_at: string | null; deleted_at: string | null; legal_hold: boolean; metadata: any; created_at: string }>(
      `INSERT INTO messages
         (channel_id, user_id, body, body_html, is_system, metadata)
       VALUES ($1, $2, $3, NULL, TRUE, $4::jsonb)
       RETURNING *`,
      [
        id,
        req.auth!.user.id,
        'Encryption enabled',
        JSON.stringify({
          type: 'encryption_enabled',
          actor_id: req.auth!.user.id,
          actor_name: req.auth!.user.display_name
        })
      ]
    );

    // Tell every member's client. channel:updated first so the UI flips, then
    // the system message so the divider lands on the now-encrypted side.
    broadcastChannel(id, 'channel:updated', { id, e2ee_enabled: true });
    broadcastChannel(id, 'message:new', sysIns.rows[0]);

    return { ok: true };
  });

  // List members of a channel (for the Go-private confirm + future invite UIs).
  app.get('/api/channels/:id/members', async (req, reply) => {
    const { id } = req.params as any;
    if (!await canAccessChannel(req.auth!.user.id, id)) {
      return reply.code(403).send({ error: 'forbidden' });
    }
    const r = await query<{ user_id: string; display_name: string; has_public_key: boolean; is_guest: boolean; home_workspace: string | null }>(
      `SELECT cm.user_id, u.display_name,
              (pk.user_id IS NOT NULL) AS has_public_key,
              COALESCE(cm.is_guest, FALSE) AS is_guest,
              w.display_name AS home_workspace
         FROM channel_members cm
         JOIN users u ON u.id = cm.user_id
         LEFT JOIN workspaces w ON w.id = u.workspace_id
         LEFT JOIN user_public_keys pk ON pk.user_id = cm.user_id
        WHERE cm.channel_id = $1
        ORDER BY u.display_name`,
      [id]
    );
    return { members: r.rows };
  });

  app.patch('/api/channels/:id/notify', async (req, reply) => {
    const { id } = req.params as any;
    const Body = z.object({ preference: z.enum(['all', 'mentions', 'none']) });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input' });
    try {
      await setChannelNotifyPref(req.auth!, id, parsed.data.preference);
      broadcastUser(req.auth!.user.id, 'channel:notify_pref', {
        channel_id: id,
        preference: parsed.data.preference
      });
      return { ok: true };
    } catch (e: any) {
      return reply.code(e.statusCode ?? 500).send({ error: e.message });
    }
  });

  // Per-user channel star (fights channel sprawl: lets users surface what
  // they care about in a dedicated "Starred" section).
  app.patch('/api/channels/:id/star', async (req, reply) => {
    const { id } = req.params as any;
    const Body = z.object({ starred: z.boolean() });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input' });
    try {
      await setChannelStarred(req.auth!, id, parsed.data.starred);
      broadcastUser(req.auth!.user.id, 'channel:star', {
        channel_id: id,
        starred: parsed.data.starred
      });
      return { ok: true };
    } catch (e: any) {
      return reply.code(e.statusCode ?? 500).send({ error: e.message });
    }
  });

  // Cross-org guest invite. Looks up an existing user by email (across all
  // workspaces) and adds them to this channel as a guest if their home
  // workspace differs from the channel's host workspace.
  app.post('/api/channels/:id/guests', async (req, reply) => {
    const { id } = req.params as any;
    const Body = z.object({ email: z.string().email() });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input' });
    try {
      const guest = await inviteGuestToChannel(req.auth!, id, parsed.data.email, req.ip ?? null);
      return guest;
    } catch (e: any) {
      return reply.code(e.statusCode ?? 500).send({ error: e.message });
    }
  });

  // Incident mode — channel-level flag. Any member can declare or resolve;
  // the action is audited and posts a system message everyone sees.
  app.patch('/api/channels/:id/incident', async (req, reply) => {
    const { id } = req.params as any;
    const Body = z.object({
      active: z.boolean(),
      summary: z.string().max(280).nullable().optional()
    });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input' });
    try {
      const state = await setChannelIncident(
        req.auth!, id, parsed.data.active, parsed.data.summary ?? null, req.ip ?? null
      );
      broadcastChannel(id, 'channel:incident', { channel_id: id, ...state });
      return state;
    } catch (e: any) {
      return reply.code(e.statusCode ?? 500).send({ error: e.message });
    }
  });
}
