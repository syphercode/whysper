import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { login, logout, listUserWorkspaces } from '../services/auth.js';
import { leaveWorkspace } from '../services/accounts.js';
import {
  changeOwnPassword,
  startTotpEnrollment,
  confirmTotpEnrollment,
  disableTotp
} from '../services/accounts.js';
import { authPlugin } from '../middleware/auth.js';
import { config } from '../config/index.js';
import { query } from '../db/index.js';
import { broadcastWorkspace } from '../sockets/index.js';

export async function authRoutes(app: FastifyInstance) {
  // Public invitation endpoints (no session required).
  app.get('/api/invitations/:token', async (req, reply) => {
    const { token } = req.params as any;
    const { lookupInvitation } = await import('../services/invitations.js');
    const inv = await lookupInvitation(token);
    if (!inv) return reply.code(404).send({ error: 'invalid_token' });
    if (inv.accepted_at) return reply.code(409).send({ error: 'already_accepted' });
    if (new Date(inv.expires_at).getTime() < Date.now()) return reply.code(410).send({ error: 'expired' });
    // Surface only safe fields.
    return {
      email: inv.email,
      role: inv.role,
      workspace_slug: inv.workspace_slug,
      workspace_name: inv.workspace_name,
      expires_at: inv.expires_at
    };
  });

  app.post('/api/invitations/:token/accept', async (req, reply) => {
    const { token } = req.params as any;
    const Body = z.object({
      display_name: z.string().min(1).max(128),
      password: z.string().min(12).max(200)
    });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input' });
    const { acceptInvitation } = await import('../services/invitations.js');
    const r = await acceptInvitation(token, parsed.data);
    if (!r.ok) return reply.code(400).send({ error: r.reason });
    return { ok: true, workspace_slug: r.workspace_slug, email: r.email };
  });

  // Public whitelabel lookup — the login page fetches this for the
  // workspace slug the user typed in, so it can render that company's
  // logo, product name, and tagline before they sign in.
  // Rate limited tightly: this is the cheapest endpoint for enumerating
  // workspace slugs (200 vs 404) and pulls multi-hundred-KB payloads.
  app.get('/api/public/workspaces/:slug/branding', {
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } }
  }, async (req, reply) => {
    const { slug } = req.params as any;
    const { query } = await import('../db/index.js');
    const r = await query<{
      slug: string; display_name: string;
      product_name: string | null; product_tagline: string | null;
      logo_data_url: string | null; favicon_data_url: string | null;
      brand_primary: string | null; support_email: string | null;
      footer_text: string | null;
    }>(
      `SELECT slug, display_name, product_name, product_tagline,
              logo_data_url, favicon_data_url, brand_primary,
              support_email, footer_text
         FROM workspaces WHERE slug = $1`,
      [slug]
    );
    if (r.rowCount === 0) return reply.code(404).send({ error: 'not_found' });
    return r.rows[0];
  });

  app.post('/api/auth/login', async (req, reply) => {
    const Body = z.object({
      workspace: z.string(),
      email: z.string().email(),
      password: z.string(),
      totp_code: z.string().optional()
    });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input', issues: parsed.error.issues });
    const ip = req.ip ?? null;
    const result = await login(parsed.data.workspace, parsed.data.email, parsed.data.password, parsed.data.totp_code, ip);
    if (!result.ok) return reply.code(401).send({ error: result.reason });
    reply.setCookie('sc_session', result.token!, {
      httpOnly: true,
      secure: config.COOKIE_SECURE || req.protocol === 'https',
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24,
      ...(config.COOKIE_DOMAIN ? { domain: config.COOKIE_DOMAIN } : {})
    });
    const workspaces = await listUserWorkspaces(result.user!.id);
    return { token: result.token, user: result.user, workspaces };
  });

  app.post('/api/auth/logout', { preHandler: authPlugin }, async (req, reply) => {
    const token = (req as any).cookies?.sc_session || req.headers.authorization?.replace(/^Bearer /, '');
    if (token) await logout(token);
    reply.clearCookie('sc_session');
    return { ok: true };
  });

  app.get('/api/auth/me', { preHandler: authPlugin }, async (req) => ({
    user: req.auth!.user,
    workspace: req.auth!.workspace,
    workspaces: await listUserWorkspaces(req.auth!.user.id),
    permissions: [...req.auth!.permissions]
  }));

  // List of workspaces the current user belongs to (for the company switcher).
  app.get('/api/me/workspaces', { preHandler: authPlugin }, async (req) => ({
    workspaces: await listUserWorkspaces(req.auth!.user.id),
    active_workspace_id: req.auth!.workspace.id
  }));

  // Leave a workspace you belong to (self-service exit). Refuses on home
  // workspace or when you're the only admin.
  app.post('/api/me/workspaces/:id/leave', { preHandler: authPlugin }, async (req, reply) => {
    const r = await leaveWorkspace(req.auth!, (req.params as any).id, req.ip ?? null);
    if (!r.ok) return reply.code(400).send({ error: r.reason });
    return { ok: true };
  });

  // Workspace user directory — needed by the client to render author names
  // alongside messages. Returns minimal fields; full profile data goes through
  // /api/admin/users for admins. Custom status is enforced lazily: expired
  // (status_expires_at < now()) is returned as nulls.
  app.get('/api/users', { preHandler: authPlugin }, async (req) => {
    const { rows } = await (await import('../db/index.js')).query(
      `SELECT id, email, username, display_name, avatar_url, title, presence, status,
              CASE WHEN status_expires_at IS NULL OR status_expires_at > now()
                   THEN status_emoji ELSE NULL END AS status_emoji,
              CASE WHEN status_expires_at IS NULL OR status_expires_at > now()
                   THEN status_text  ELSE NULL END AS status_text,
              CASE WHEN status_expires_at IS NULL OR status_expires_at > now()
                   THEN status_expires_at ELSE NULL END AS status_expires_at
         FROM users WHERE workspace_id = $1 AND status = 'active'
         ORDER BY display_name`,
      [req.auth!.workspace.id]
    );
    return { users: rows };
  });

  // --- Web Push subscriptions -----------------------------------------
  app.get('/api/push/vapid-key', { preHandler: authPlugin }, async () => {
    const { publicVapidKey, isPushConfigured } = await import('../lib/push.js');
    return { enabled: isPushConfigured(), public_key: publicVapidKey() };
  });

  app.post('/api/me/push-subscriptions', { preHandler: authPlugin }, async (req, reply) => {
    const Body = z.object({
      endpoint: z.string().min(1).max(2048),
      keys: z.object({ p256dh: z.string().min(1), auth: z.string().min(1) }),
      user_agent: z.string().max(512).optional()
    });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input' });
    await query(
      `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
         VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id, endpoint)
         DO UPDATE SET p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth,
                       user_agent = EXCLUDED.user_agent, last_seen_at = now()`,
      [req.auth!.user.id, parsed.data.endpoint, parsed.data.keys.p256dh,
       parsed.data.keys.auth, parsed.data.user_agent ?? null]
    );
    return { ok: true };
  });

  app.delete('/api/me/push-subscriptions', { preHandler: authPlugin }, async (req, reply) => {
    const Body = z.object({ endpoint: z.string().min(1) });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input' });
    await query(`DELETE FROM push_subscriptions WHERE user_id = $1 AND endpoint = $2`,
      [req.auth!.user.id, parsed.data.endpoint]);
    return { ok: true };
  });

  // --- E2EE: passphrase-wrapped private-key bundle (multi-device) -----
  app.put('/api/me/key-bundle', { preHandler: authPlugin }, async (req, reply) => {
    const Body = z.object({
      algorithm:           z.string().min(1).max(128),
      kdf_salt:            z.string().min(1),  // base64
      kdf_iterations:      z.number().int().min(50_000).max(5_000_000),
      wrap_iv:             z.string().min(1),  // base64
      wrapped_private_key: z.string().min(1)   // base64
    });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input', issues: parsed.error.issues });
    await query(
      `INSERT INTO user_key_bundles
         (user_id, algorithm, kdf_salt, kdf_iterations, wrap_iv, wrapped_private_key, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, now())
       ON CONFLICT (user_id)
         DO UPDATE SET algorithm = EXCLUDED.algorithm,
                       kdf_salt = EXCLUDED.kdf_salt,
                       kdf_iterations = EXCLUDED.kdf_iterations,
                       wrap_iv = EXCLUDED.wrap_iv,
                       wrapped_private_key = EXCLUDED.wrapped_private_key,
                       updated_at = now()`,
      [
        req.auth!.user.id,
        parsed.data.algorithm,
        Buffer.from(parsed.data.kdf_salt, 'base64'),
        parsed.data.kdf_iterations,
        Buffer.from(parsed.data.wrap_iv, 'base64'),
        Buffer.from(parsed.data.wrapped_private_key, 'base64')
      ]
    );
    return { ok: true };
  });

  // Returns only the *current* user's bundle. There is no list / lookup-by-id
  // endpoint — the bundle is private to the user.
  app.get('/api/me/key-bundle', { preHandler: authPlugin }, async (req, reply) => {
    const r = await query<{
      algorithm: string; kdf_salt: Buffer; kdf_iterations: number;
      wrap_iv: Buffer; wrapped_private_key: Buffer;
    }>(
      `SELECT algorithm, kdf_salt, kdf_iterations, wrap_iv, wrapped_private_key
         FROM user_key_bundles WHERE user_id = $1`,
      [req.auth!.user.id]
    );
    if (r.rowCount === 0) return reply.code(404).send({ error: 'no_bundle' });
    const row = r.rows[0];
    return {
      algorithm:           row.algorithm,
      kdf_salt:            row.kdf_salt.toString('base64'),
      kdf_iterations:      row.kdf_iterations,
      wrap_iv:             row.wrap_iv.toString('base64'),
      wrapped_private_key: row.wrapped_private_key.toString('base64')
    };
  });

  app.delete('/api/me/key-bundle', { preHandler: authPlugin }, async (req) => {
    await query(`DELETE FROM user_key_bundles WHERE user_id = $1`, [req.auth!.user.id]);
    return { ok: true };
  });

  // --- self-service: custom status -----------------------------------
  app.patch('/api/me/status', { preHandler: authPlugin }, async (req, reply) => {
    const Body = z.object({
      emoji: z.string().max(64).nullable().optional(),
      text:  z.string().max(140).nullable().optional(),
      // Either an ISO timestamp or one of these shortcuts
      expires_at: z.string().datetime().nullable().optional(),
      expires_in: z.enum(['30m','1h','4h','today','this_week']).nullable().optional()
    });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input', issues: parsed.error.issues });

    let expiresAt: Date | null = null;
    if (parsed.data.expires_at) {
      expiresAt = new Date(parsed.data.expires_at);
    } else if (parsed.data.expires_in) {
      const now = Date.now();
      const map: Record<string, number> = {
        '30m': 30 * 60 * 1000,
        '1h':  60 * 60 * 1000,
        '4h':  4 * 60 * 60 * 1000
      };
      if (parsed.data.expires_in === 'today') {
        const eod = new Date();
        eod.setHours(23, 59, 59, 0);
        expiresAt = eod;
      } else if (parsed.data.expires_in === 'this_week') {
        // Sunday at 23:59
        const eow = new Date();
        const daysToSun = (7 - eow.getDay()) % 7;
        eow.setDate(eow.getDate() + daysToSun);
        eow.setHours(23, 59, 59, 0);
        expiresAt = eow;
      } else {
        expiresAt = new Date(now + map[parsed.data.expires_in]);
      }
    }

    const emoji = parsed.data.emoji ?? null;
    const text  = parsed.data.text ?? null;

    await query(
      `UPDATE users
          SET status_emoji = $1,
              status_text  = $2,
              status_expires_at = $3,
              updated_at = now()
        WHERE id = $4`,
      [emoji, text, expiresAt, req.auth!.user.id]
    );

    const payload = {
      user_id: req.auth!.user.id,
      status_emoji: emoji,
      status_text: text,
      status_expires_at: expiresAt ? expiresAt.toISOString() : null
    };
    broadcastWorkspace(req.auth!.workspace.id, 'user:status', payload);
    return payload;
  });

  app.delete('/api/me/status', { preHandler: authPlugin }, async (req) => {
    await query(
      `UPDATE users SET status_emoji = NULL, status_text = NULL, status_expires_at = NULL, updated_at = now()
        WHERE id = $1`,
      [req.auth!.user.id]
    );
    const payload = {
      user_id: req.auth!.user.id,
      status_emoji: null, status_text: null, status_expires_at: null
    };
    broadcastWorkspace(req.auth!.workspace.id, 'user:status', payload);
    return payload;
  });

  // Manual presence (online/away/dnd). Disconnect always reverts to 'offline'.
  app.patch('/api/me/presence', { preHandler: authPlugin }, async (req, reply) => {
    const Body = z.object({ presence: z.enum(['online','away','dnd']) });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input' });
    await query(
      `UPDATE users SET presence = $1, presence_at = now() WHERE id = $2`,
      [parsed.data.presence, req.auth!.user.id]
    );
    broadcastWorkspace(req.auth!.workspace.id, 'presence', {
      user_id: req.auth!.user.id, presence: parsed.data.presence
    });
    return { ok: true, presence: parsed.data.presence };
  });

  // First-run onboarding ack. Sets users.completed_onboarding = true so the
  // tour won't replay on the next login. Idempotent — safe to call multiple
  // times; "Skip" and "Finish" both POST here.
  app.post('/api/me/onboarding/complete', { preHandler: authPlugin }, async (req) => {
    await query(`UPDATE users SET completed_onboarding = TRUE, updated_at = now()
                  WHERE id = $1 AND completed_onboarding = FALSE`,
      [req.auth!.user.id]);
    return { ok: true };
  });

  // --- Saved searches ---------------------------------------------------
  // Per-user, workspace-scoped. Stores everything the SearchBar needs to
  // re-apply a filter in one click. Capped at 50 per user to bound abuse.
  app.get('/api/me/saved-searches', { preHandler: authPlugin }, async (req) => {
    const r = await query(
      `SELECT id, name, query, channel_id, author_id, date_preset,
              date_from, date_to, created_at
         FROM saved_searches
         WHERE user_id = $1 AND workspace_id = $2
         ORDER BY created_at DESC LIMIT 50`,
      [req.auth!.user.id, req.auth!.workspace.id]
    );
    return { searches: r.rows };
  });

  app.post('/api/me/saved-searches', { preHandler: authPlugin }, async (req, reply) => {
    const Body = z.object({
      name:        z.string().min(1).max(80),
      query:       z.string().min(1).max(400),
      channel_id:  z.string().uuid().nullable().optional(),
      author_id:   z.string().uuid().nullable().optional(),
      date_preset: z.enum(['any','today','week','month','custom']).optional(),
      date_from:   z.string().datetime().nullable().optional(),
      date_to:     z.string().datetime().nullable().optional()
    });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input', issues: parsed.error.issues });
    const countRes = await query<{ c: number }>(
      `SELECT COUNT(*)::int AS c FROM saved_searches WHERE user_id = $1`,
      [req.auth!.user.id]);
    if ((countRes.rows[0]?.c ?? 0) >= 50) {
      return reply.code(409).send({ error: 'limit_reached' });
    }
    const r = await query<{ id: string }>(
      `INSERT INTO saved_searches
         (user_id, workspace_id, name, query, channel_id, author_id,
          date_preset, date_from, date_to)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       RETURNING id`,
      [
        req.auth!.user.id, req.auth!.workspace.id,
        parsed.data.name, parsed.data.query,
        parsed.data.channel_id ?? null,
        parsed.data.author_id  ?? null,
        parsed.data.date_preset ?? null,
        parsed.data.date_from ? new Date(parsed.data.date_from) : null,
        parsed.data.date_to   ? new Date(parsed.data.date_to)   : null
      ]
    );
    return { id: r.rows[0].id };
  });

  app.delete('/api/me/saved-searches/:id', { preHandler: authPlugin }, async (req) => {
    const { id } = req.params as any;
    await query(
      `DELETE FROM saved_searches WHERE id = $1 AND user_id = $2`,
      [id, req.auth!.user.id]
    );
    return { ok: true };
  });

  // Do Not Disturb / snooze. A null `until` clears DND. Anything in the past
  // is treated as a clear. Notification suppression is enforced both
  // client-side (gates sounds + desktop notifications) and server-side
  // (mention socket emit + future Web Push send).
  app.patch('/api/me/dnd', { preHandler: authPlugin }, async (req, reply) => {
    const Body = z.object({
      until: z.string().datetime().nullable()
    });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input', issues: parsed.error.issues });
    const until = parsed.data.until ? new Date(parsed.data.until) : null;
    const effective = until && until.getTime() > Date.now() ? until : null;
    await query(`UPDATE users SET dnd_until = $1, updated_at = now() WHERE id = $2`,
      [effective, req.auth!.user.id]);
    return { ok: true, dnd_until: effective ? effective.toISOString() : null };
  });

  // --- E2EE: publish/lookup public keys ------------------------------
  app.put('/api/me/public-key', { preHandler: authPlugin }, async (req, reply) => {
    const Body = z.object({
      algorithm: z.string().min(1).max(64),
      public_jwk: z.record(z.any()),
      fingerprint: z.string().max(128).optional()
    });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input' });
    await query(
      `INSERT INTO user_public_keys (user_id, algorithm, public_jwk, fingerprint)
         VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id)
         DO UPDATE SET algorithm = EXCLUDED.algorithm,
                       public_jwk = EXCLUDED.public_jwk,
                       fingerprint = EXCLUDED.fingerprint,
                       updated_at = now()`,
      [req.auth!.user.id, parsed.data.algorithm, parsed.data.public_jwk, parsed.data.fingerprint ?? null]
    );
    return { ok: true };
  });

  app.get('/api/users/:id/public-key', { preHandler: authPlugin }, async (req, reply) => {
    const { id } = req.params as any;
    const r = await query<{ algorithm: string; public_jwk: any; fingerprint: string | null }>(
      `SELECT pk.algorithm, pk.public_jwk, pk.fingerprint
         FROM user_public_keys pk
         JOIN users u ON u.id = pk.user_id
        WHERE pk.user_id = $1 AND u.workspace_id = $2`,
      [id, req.auth!.workspace.id]
    );
    if (r.rowCount === 0) return reply.code(404).send({ error: 'no_key' });
    return r.rows[0];
  });

  // --- self-service: change own password -----------------------------
  app.post('/api/auth/change-password', { preHandler: authPlugin }, async (req, reply) => {
    const Body = z.object({
      current_password: z.string(),
      new_password: z.string()
    });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input', issues: parsed.error.issues });
    const r = await changeOwnPassword(req.auth!, parsed.data.current_password, parsed.data.new_password, req.ip ?? null);
    if (!r.ok) return reply.code(400).send({ error: r.reason });
    return { ok: true };
  });

  // --- self-service: TOTP 2-step enrollment --------------------------
  app.post('/api/auth/totp/start', { preHandler: authPlugin }, async (req) => {
    // Returns { secret, otpauth_url } — show the otpauth_url as a QR code.
    return startTotpEnrollment(req.auth!);
  });

  app.post('/api/auth/totp/confirm', { preHandler: authPlugin }, async (req, reply) => {
    const Body = z.object({ code: z.string().min(6).max(8) });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input' });
    const r = await confirmTotpEnrollment(req.auth!, parsed.data.code, req.ip ?? null);
    if (!r.ok) return reply.code(400).send({ error: r.reason });
    return { ok: true };
  });

  app.post('/api/auth/totp/disable', { preHandler: authPlugin }, async (req, reply) => {
    const Body = z.object({ current_password: z.string() });
    const parsed = Body.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_input' });
    const r = await disableTotp(req.auth!, parsed.data.current_password, req.ip ?? null);
    if (!r.ok) return reply.code(400).send({ error: r.reason });
    return { ok: true };
  });
}
