import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authPlugin } from '../middleware/auth.js';
import {
  sendMessage, listMessages, editMessage, deleteMessage,
  react, unreact, searchMessages
} from '../services/messages.js';
import { dispatchOutgoing } from '../services/integrations.js';
import { broadcastChannel, broadcastUser } from '../sockets/index.js';
import { query } from '../db/index.js';
import { canAccessChannel } from '../services/channels.js';
import { audit } from '../lib/audit.js';
import { sendPushToUser } from '../lib/push.js';

export async function messageRoutes(app: FastifyInstance) {
  app.addHook('preHandler', authPlugin);

  app.get('/api/channels/:channel_id/messages', async (req, reply) => {
    const { channel_id } = req.params as any;
    const { before, limit, parent_id } = req.query as any;
    try {
      const messages = await listMessages(req.auth!, channel_id, {
        before, limit: limit ? Number(limit) : undefined,
        parent_id: parent_id === 'null' ? null : parent_id
      });
      return { messages };
    } catch (e: any) {
      return reply.code(e.statusCode ?? 500).send({ error: e.message });
    }
  });

  app.post('/api/channels/:channel_id/messages', async (req, reply) => {
    const { channel_id } = req.params as any;
    const Body = z.object({
      body: z.string().max(40000).default(''),
      parent_id: z.string().uuid().optional(),
      metadata: z.record(z.any()).optional(),
      attachment_ids: z.array(z.string().uuid()).max(10).optional()
    }).refine(
      d => d.body.trim().length > 0 || (d.attachment_ids?.length ?? 0) > 0,
      { message: 'body_or_attachment_required' }
    );
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input', issues: parsed.error.issues });

    try {
      const result = await sendMessage(req.auth!, { channel_id, ...parsed.data }, req.ip ?? null);
      broadcastChannel(channel_id, 'message:new', result.message);

      // Mention fanout: directed event to each mentioned user (excluding the author),
      // respecting their notification_pref so they don't get spammed in muted channels.
      const ids = result.mentioned_user_ids ?? [];
      if (ids.length > 0) {
        // Pull both notify_pref and the recipient's DND-until in one query.
        // dnd_until in the future suppresses Web Push (background notification)
        // entirely; the in-app mention:new event still fires so the user sees
        // a badge when they return to the app.
        const prefs = await query<{
          user_id: string;
          notification_pref: string;
          dnd_until: string | null;
        }>(
          `SELECT cm.user_id,
                  COALESCE(cm.notification_pref, 'all') AS notification_pref,
                  u.dnd_until
             FROM channel_members cm
             JOIN users u ON u.id = cm.user_id
             WHERE cm.channel_id = $1 AND cm.user_id = ANY($2::uuid[])`,
          [channel_id, ids]
        );
        const prefByUser = new Map(prefs.rows.map(r => [r.user_id, r.notification_pref]));
        const dndByUser  = new Map(prefs.rows.map(r => [r.user_id, r.dnd_until]));
        const snippet = (result.message.body || '').slice(0, 240);
        const nowMs = Date.now();
        for (const uid of ids) {
          // Members get their stored pref; non-members (e.g. public channel) default to 'all'.
          if ((prefByUser.get(uid) ?? 'all') === 'none') continue;
          broadcastUser(uid, 'mention:new', {
            channel_id,
            message_id: result.message.id,
            author_id: req.auth!.user.id,
            author_name: req.auth!.user.display_name,
            snippet,
            created_at: result.message.created_at
          });
          const dndAt = dndByUser.get(uid);
          const inDnd = !!(dndAt && new Date(dndAt).getTime() > nowMs);
          if (inDnd) continue; // suppress Web Push during snooze
          // Also fire Web Push (best-effort) for background/closed tabs.
          sendPushToUser(uid, {
            title: `${req.auth!.user.display_name} mentioned you`,
            body: snippet || 'You were mentioned in a channel',
            url: `/#c/${channel_id}/m/${result.message.id}`,
            tag: `mention-${channel_id}`
          }).catch(() => { /* push is best-effort */ });
        }
      }

      dispatchOutgoing('message.created', { ...result.message, channel_id }, req.auth!.workspace.id);
      // Don't leak the server-only mentioned_user_ids to the caller.
      const { mentioned_user_ids: _ignored, ...publicResult } = result;
      return publicResult;
    } catch (e: any) {
      return reply.code(e.statusCode ?? 500).send({ error: e.message, dlp: e.dlp });
    }
  });

  app.patch('/api/messages/:id', async (req, reply) => {
    const { id } = req.params as any;
    const Body = z.object({
      body: z.string().min(1).max(40000),
      metadata: z.record(z.any()).optional()
    });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input' });
    try {
      const msg = await editMessage(req.auth!, id, parsed.data.body, req.ip ?? null, parsed.data.metadata);
      broadcastChannel(msg.channel_id, 'message:updated', msg);
      return msg;
    } catch (e: any) {
      return reply.code(e.statusCode ?? 500).send({ error: e.message });
    }
  });

  app.delete('/api/messages/:id', async (req, reply) => {
    const { id } = req.params as any;
    try {
      await deleteMessage(req.auth!, id, req.ip ?? null);
      return { ok: true };
    } catch (e: any) {
      return reply.code(e.statusCode ?? 500).send({ error: e.message });
    }
  });

  app.post('/api/messages/:id/reactions', async (req, reply) => {
    const { id } = req.params as any;
    const Body = z.object({ emoji: z.string().min(1).max(32) });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input' });
    await react(req.auth!, id, parsed.data.emoji);
    const r = await query<{ channel_id: string }>('SELECT channel_id FROM messages WHERE id = $1', [id]);
    if (r.rowCount > 0) {
      const channel_id = r.rows[0].channel_id;
      broadcastChannel(channel_id, 'reaction:added', {
        channel_id,
        message_id: id,
        emoji: parsed.data.emoji,
        user_id: req.auth!.user.id
      });
    }
    return { ok: true };
  });

  app.delete('/api/messages/:id/reactions/:emoji', async (req) => {
    const { id, emoji } = req.params as any;
    const decoded = decodeURIComponent(emoji);
    await unreact(req.auth!, id, decoded);
    const r = await query<{ channel_id: string }>('SELECT channel_id FROM messages WHERE id = $1', [id]);
    if (r.rowCount > 0) {
      const channel_id = r.rows[0].channel_id;
      broadcastChannel(channel_id, 'reaction:removed', {
        channel_id,
        message_id: id,
        emoji: decoded,
        user_id: req.auth!.user.id
      });
    }
    return { ok: true };
  });

  // ---- Single message lookup (used by permalinks) ---------------------
  app.get('/api/messages/:id', async (req, reply) => {
    const { id } = req.params as any;
    const r = await query<any>(`SELECT * FROM messages WHERE id = $1 AND deleted_at IS NULL`, [id]);
    if (r.rowCount === 0) return reply.code(404).send({ error: 'not_found' });
    const m = r.rows[0];
    if (!await canAccessChannel(req.auth!.user.id, m.channel_id)) {
      return reply.code(403).send({ error: 'forbidden' });
    }
    // Attach files + reactions, mirroring listMessages shape.
    const [files, reactions] = await Promise.all([
      query<any>(`SELECT * FROM files WHERE message_id = $1 ORDER BY created_at`, [id]),
      query<{ emoji: string; user_id: string }>(
        `SELECT emoji, user_id FROM message_reactions WHERE message_id = $1`,
        [id]
      )
    ]);
    const rmap = new Map<string, { emoji: string; count: number; user_ids: string[] }>();
    for (const row of reactions.rows) {
      const cur = rmap.get(row.emoji);
      if (cur) { cur.count++; cur.user_ids.push(row.user_id); }
      else rmap.set(row.emoji, { emoji: row.emoji, count: 1, user_ids: [row.user_id] });
    }
    return {
      ...m,
      files: files.rows.map((f: any) => ({
        id: f.id, filename: f.filename, mime_type: f.mime_type,
        size_bytes: f.size_bytes ? Number(f.size_bytes) : null,
        classification: f.classification, url: `/api/files/${f.id}`,
        uploader_id: f.uploader_id, created_at: f.created_at
      })),
      reactions: Array.from(rmap.values())
    };
  });

  // ---- Pins (channel-level) -------------------------------------------
  app.post('/api/messages/:id/pin', async (req, reply) => {
    const { id } = req.params as any;
    const m = await query<{ channel_id: string }>('SELECT channel_id FROM messages WHERE id = $1', [id]);
    if (m.rowCount === 0) return reply.code(404).send({ error: 'not_found' });
    const channelId = m.rows[0].channel_id;
    if (!await canAccessChannel(req.auth!.user.id, channelId)) {
      return reply.code(403).send({ error: 'forbidden' });
    }
    await query(
      `INSERT INTO pinned_messages (channel_id, message_id, pinned_by)
         VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
      [channelId, id, req.auth!.user.id]
    );
    await audit({
      workspace_id: req.auth!.workspace.id, actor_id: req.auth!.user.id, actor_email: req.auth!.user.email,
      ip: req.ip ?? null, action: 'message.pin', target_type: 'message', target_id: id, outcome: 'success'
    });
    broadcastChannel(channelId, 'pin:added', { channel_id: channelId, message_id: id, pinned_by: req.auth!.user.id });
    return { ok: true };
  });

  app.delete('/api/messages/:id/pin', async (req, reply) => {
    const { id } = req.params as any;
    const m = await query<{ channel_id: string }>('SELECT channel_id FROM messages WHERE id = $1', [id]);
    if (m.rowCount === 0) return reply.code(404).send({ error: 'not_found' });
    const channelId = m.rows[0].channel_id;
    if (!await canAccessChannel(req.auth!.user.id, channelId)) {
      return reply.code(403).send({ error: 'forbidden' });
    }
    await query(`DELETE FROM pinned_messages WHERE message_id = $1 AND channel_id = $2`, [id, channelId]);
    broadcastChannel(channelId, 'pin:removed', { channel_id: channelId, message_id: id });
    return { ok: true };
  });

  // List pinned messages for a channel, newest pin first.
  app.get('/api/channels/:channel_id/pinned', async (req, reply) => {
    const { channel_id } = req.params as any;
    if (!await canAccessChannel(req.auth!.user.id, channel_id)) {
      return reply.code(403).send({ error: 'forbidden' });
    }
    const r = await query<any>(
      `SELECT m.*, pm.pinned_by, pm.pinned_at
         FROM pinned_messages pm
         JOIN messages m ON m.id = pm.message_id
        WHERE pm.channel_id = $1 AND m.deleted_at IS NULL
        ORDER BY pm.pinned_at DESC`,
      [channel_id]
    );
    return { pinned: r.rows };
  });

  // ---- Saved messages (per user) --------------------------------------
  app.post('/api/messages/:id/save', async (req, reply) => {
    const { id } = req.params as any;
    const m = await query<{ channel_id: string }>('SELECT channel_id FROM messages WHERE id = $1', [id]);
    if (m.rowCount === 0) return reply.code(404).send({ error: 'not_found' });
    if (!await canAccessChannel(req.auth!.user.id, m.rows[0].channel_id)) {
      return reply.code(403).send({ error: 'forbidden' });
    }
    await query(
      `INSERT INTO saved_messages (user_id, message_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [req.auth!.user.id, id]
    );
    return { ok: true };
  });

  app.delete('/api/messages/:id/save', async (req) => {
    const { id } = req.params as any;
    await query(
      `DELETE FROM saved_messages WHERE user_id = $1 AND message_id = $2`,
      [req.auth!.user.id, id]
    );
    return { ok: true };
  });

  app.get('/api/me/saved', async (req) => {
    const r = await query<any>(
      `SELECT m.*, sm.saved_at
         FROM saved_messages sm
         JOIN messages m ON m.id = sm.message_id
         JOIN channels c ON c.id = m.channel_id
         LEFT JOIN channel_members cm ON cm.channel_id = c.id AND cm.user_id = $1
        WHERE sm.user_id = $1
          AND m.deleted_at IS NULL
          AND (c.type = 'public' OR cm.user_id IS NOT NULL)
        ORDER BY sm.saved_at DESC
        LIMIT 200`,
      [req.auth!.user.id]
    );
    return { saved: r.rows };
  });

  // Bulk lookup of which messages I've saved (for hydrating ⭐ states).
  app.get('/api/me/saved/ids', async (req) => {
    const r = await query<{ message_id: string }>(
      `SELECT message_id FROM saved_messages WHERE user_id = $1`,
      [req.auth!.user.id]
    );
    return { ids: r.rows.map(x => x.message_id) };
  });

  app.get('/api/search', async (req) => {
    const { q, channel_id, user_id, before, after, limit } = req.query as any;
    if (!q) return { messages: [] };
    const messages = await searchMessages(req.auth!, {
      q, channel_id, user_id,
      before: before || undefined,
      after:  after  || undefined,
      limit: limit ? Number(limit) : undefined
    });
    return { messages };
  });
}
