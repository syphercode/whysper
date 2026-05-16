import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authPlugin } from '../middleware/auth.js';
import {
  createMeeting,
  updateMeeting,
  cancelMeeting,
  getMeeting,
  listMeetings,
  setRsvp,
  joinMeeting
} from '../services/meetings.js';
import { broadcastUser } from '../sockets/index.js';
import { query } from '../db/index.js';

const RsvpEnum = z.enum(['pending', 'accepted', 'declined', 'tentative']);

const CreateBody = z.object({
  title: z.string().min(1).max(200),
  description: z.string().max(10_000).nullable().optional(),
  location: z.string().max(200).nullable().optional(),
  starts_at: z.string().min(1),
  ends_at: z.string().min(1),
  channel_id: z.string().uuid().nullable().optional(),
  participant_ids: z.array(z.string().uuid()).max(500).default([]),
  recurrence_rule: z.string().max(500).nullable().optional()
});

const UpdateBody = z.object({
  title: z.string().min(1).max(200).optional(),
  description: z.string().max(10_000).nullable().optional(),
  location: z.string().max(200).nullable().optional(),
  starts_at: z.string().min(1).optional(),
  ends_at: z.string().min(1).optional(),
  channel_id: z.string().uuid().nullable().optional(),
  participant_ids: z.array(z.string().uuid()).max(500).optional()
});

const ListQuery = z.object({
  from: z.string().optional(),
  to: z.string().optional()
});

async function notifyParticipants(
  participantIds: string[],
  event: string,
  payload: Record<string, unknown>
) {
  for (const uid of participantIds) {
    broadcastUser(uid, event, payload);
  }
}

export async function meetingRoutes(app: FastifyInstance) {
  app.addHook('preHandler', authPlugin);

  // List meetings the user is part of (organizer or invited).
  app.get('/api/meetings', async (req, reply) => {
    const parsed = ListQuery.safeParse(req.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid_input', issues: parsed.error.issues });
    }
    try {
      const meetings = await listMeetings(req.auth!, parsed.data);
      return { meetings };
    } catch (e: any) {
      return reply.code(e.statusCode ?? 500).send({ error: e.message });
    }
  });

  // Directory for the invitee picker (active workspace members).
  app.get('/api/meetings/invitees', async (req) => {
    const r = await query<{ id: string; display_name: string; email: string; avatar_url: string | null; title: string | null }>(
      `SELECT id, display_name, email::text AS email, avatar_url, title
         FROM users
        WHERE workspace_id = $1 AND status = 'active'
        ORDER BY display_name ASC`,
      [req.auth!.workspace.id]
    );
    return { users: r.rows };
  });

  app.get('/api/meetings/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      const m = await getMeeting(req.auth!, id);
      if (!m) return reply.code(404).send({ error: 'not_found' });
      return { meeting: m };
    } catch (e: any) {
      return reply.code(e.statusCode ?? 500).send({ error: e.message });
    }
  });

  app.post('/api/meetings', async (req, reply) => {
    const parsed = CreateBody.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid_input', issues: parsed.error.issues });
    }
    try {
      const meeting = await createMeeting(req.auth!, parsed.data, req.ip ?? null);
      await notifyParticipants(
        meeting.participants.map((p) => p.user_id),
        'meeting:created',
        { meeting }
      );
      return { meeting };
    } catch (e: any) {
      return reply.code(e.statusCode ?? 500).send({ error: e.message });
    }
  });

  app.patch('/api/meetings/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = UpdateBody.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid_input', issues: parsed.error.issues });
    }
    try {
      const meeting = await updateMeeting(req.auth!, id, parsed.data, req.ip ?? null);
      await notifyParticipants(
        meeting.participants.map((p) => p.user_id),
        'meeting:updated',
        { meeting }
      );
      return { meeting };
    } catch (e: any) {
      return reply.code(e.statusCode ?? 500).send({ error: e.message });
    }
  });

  app.delete('/api/meetings/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      const result = await cancelMeeting(req.auth!, id, req.ip ?? null);
      await notifyParticipants(result.participant_ids, 'meeting:cancelled', { meeting_id: id });
      return { ok: true };
    } catch (e: any) {
      return reply.code(e.statusCode ?? 500).send({ error: e.message });
    }
  });

  app.post('/api/meetings/:id/rsvp', async (req, reply) => {
    const { id } = req.params as { id: string };
    const Body = z.object({ rsvp: RsvpEnum });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid_input', issues: parsed.error.issues });
    }
    try {
      const meeting = await setRsvp(req.auth!, id, parsed.data.rsvp);
      await notifyParticipants(
        meeting.participants.map((p) => p.user_id),
        'meeting:updated',
        { meeting }
      );
      return { meeting };
    } catch (e: any) {
      return reply.code(e.statusCode ?? 500).send({ error: e.message });
    }
  });

  // Issue a LiveKit token to join the meeting's video room.
  app.post('/api/meetings/:id/join', async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      const result = await joinMeeting(req.auth!, id, req.ip ?? null);
      return result;
    } catch (e: any) {
      return reply.code(e.statusCode ?? 500).send({ error: e.message });
    }
  });
}
