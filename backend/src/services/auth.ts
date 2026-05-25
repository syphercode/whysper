import { authenticator } from 'otplib';
import { query, tx } from '../db/index.js';
import { hashToken, generateToken, verifyPassword } from '../lib/passwords.js';
import { audit } from '../lib/audit.js';
import { config } from '../config/index.js';
import { User, Session, Workspace, AuthContext } from '../types/index.js';

export interface LoginResult {
  ok: boolean;
  reason?: 'invalid_credentials' | 'mfa_required' | 'mfa_invalid' | 'suspended';
  token?: string;
  user?: User;
  mfa_challenge?: boolean;
}

export async function login(
  workspace_slug: string,
  email: string,
  password: string,
  totp_code: string | undefined,
  ip: string | null
): Promise<LoginResult> {
  const wsResult = await query<Workspace>(
    'SELECT * FROM workspaces WHERE slug = $1',
    [workspace_slug]
  );
  if (wsResult.rowCount === 0) return { ok: false, reason: 'invalid_credentials' };
  const workspace = wsResult.rows[0];

  const userResult = await query<User & { password_hash: string | null; totp_secret: string | null }>(
    'SELECT * FROM users WHERE workspace_id = $1 AND email = $2',
    [workspace.id, email]
  );
  if (userResult.rowCount === 0) {
    await audit({ workspace_id: workspace.id, action: 'user.login', outcome: 'denied',
      actor_email: email, ip, details: { reason: 'unknown_user' } });
    return { ok: false, reason: 'invalid_credentials' };
  }
  const user = userResult.rows[0];

  if (user.status !== 'active') {
    await audit({ workspace_id: workspace.id, action: 'user.login', outcome: 'denied',
      actor_id: user.id, actor_email: user.email, ip, details: { reason: 'not_active' } });
    return { ok: false, reason: 'suspended' };
  }

  if (!user.password_hash) {
    return { ok: false, reason: 'invalid_credentials' };
  }
  const ok = await verifyPassword(user.password_hash, password);
  if (!ok) {
    await audit({ workspace_id: workspace.id, action: 'user.login', outcome: 'denied',
      actor_id: user.id, actor_email: user.email, ip, details: { reason: 'bad_password' } });
    return { ok: false, reason: 'invalid_credentials' };
  }

  if (user.totp_secret) {
    if (!totp_code) return { ok: false, reason: 'mfa_required', mfa_challenge: true };
    const valid = authenticator.check(totp_code, user.totp_secret);
    if (!valid) {
      await audit({ workspace_id: workspace.id, action: 'user.login', outcome: 'denied',
        actor_id: user.id, actor_email: user.email, ip, details: { reason: 'bad_totp' } });
      return { ok: false, reason: 'mfa_invalid' };
    }
  }

  const token = generateToken();
  const expires = new Date(Date.now() + config.SESSION_TTL_HOURS * 3600 * 1000);
  await query(
    `INSERT INTO sessions (user_id, token_hash, ip, expires_at) VALUES ($1, $2, $3, $4)`,
    [user.id, hashToken(token), ip, expires]
  );
  await query('UPDATE users SET last_login_at = now() WHERE id = $1', [user.id]);

  await audit({ workspace_id: workspace.id, action: 'user.login', outcome: 'success',
    actor_id: user.id, actor_email: user.email, ip });

  return { ok: true, token, user };
}

export async function resolveSession(
  token: string,
  requestedWorkspaceId?: string
): Promise<AuthContext | null> {
  const tokenHash = hashToken(token);
  const sess = await query<Session & { user_workspace: string }>(
    `SELECT s.id, s.user_id, s.expires_at
       FROM sessions s
       WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now()`,
    [tokenHash]
  );
  if (sess.rowCount === 0) return null;
  const session = sess.rows[0];

  const userRes = await query<User>('SELECT * FROM users WHERE id = $1', [session.user_id]);
  if (userRes.rowCount === 0) return null;
  const user = userRes.rows[0];

  // Pick the active workspace: requested (if user is a member), else home.
  let activeWorkspaceId = user.workspace_id;
  if (requestedWorkspaceId && requestedWorkspaceId !== user.workspace_id) {
    const mem = await query(
      `SELECT 1 FROM user_workspaces WHERE user_id = $1 AND workspace_id = $2`,
      [user.id, requestedWorkspaceId]
    );
    if (mem.rowCount > 0) activeWorkspaceId = requestedWorkspaceId;
    // If not a member, silently fall back to home — clients can detect by
    // comparing the returned workspace.id with the one they requested.
  }

  const wsRes = await query<Workspace>('SELECT * FROM workspaces WHERE id = $1', [activeWorkspaceId]);
  if (wsRes.rowCount === 0) return null;

  // Permissions are role grants from this specific workspace only.
  const permRes = await query<{ permissions: string[] }>(
    `SELECT r.permissions FROM user_roles ur
       JOIN roles r ON r.id = ur.role_id
       WHERE ur.user_id = $1 AND r.workspace_id = $2`,
    [user.id, activeWorkspaceId]
  );
  const permissions = new Set<string>();
  for (const row of permRes.rows) {
    for (const p of row.permissions || []) permissions.add(p);
  }

  return { user, session, permissions, workspace: wsRes.rows[0] };
}

export async function listUserWorkspaces(user_id: string): Promise<Workspace[]> {
  // Explicit column list — never `SELECT *`. The workspaces table carries
  // base64 logo/favicon data URLs (~hundreds of KB each); pulling them on
  // every /api/auth/me would bloat the response for users in many companies.
  // The company switcher only needs id, slug, display_name, brand colors.
  const r = await query<Workspace>(
    `SELECT w.id, w.slug, w.display_name,
            w.brand_primary, w.brand_secondary, w.brand_accent,
            w.classification_default, w.retention_default_days, w.created_at,
            w.product_name, w.product_tagline,
            NULL::text AS logo_data_url,
            NULL::text AS favicon_data_url,
            w.support_email, w.footer_text
       FROM workspaces w
       JOIN user_workspaces uw ON uw.workspace_id = w.id
       WHERE uw.user_id = $1
       ORDER BY w.display_name ASC`,
    [user_id]
  );
  return r.rows;
}

export async function logout(token: string): Promise<void> {
  const tokenHash = hashToken(token);
  await query('UPDATE sessions SET revoked_at = now() WHERE token_hash = $1', [tokenHash]);
}

export async function enrollTotp(user_id: string): Promise<{ secret: string; otpauth_url: string }> {
  const secret = authenticator.generateSecret();
  const userRes = await query<User & { workspace_slug: string }>(
    `SELECT u.*, w.slug AS workspace_slug
       FROM users u JOIN workspaces w ON w.id = u.workspace_id
       WHERE u.id = $1`,
    [user_id]
  );
  if (userRes.rowCount === 0) throw new Error('user not found');
  const u = userRes.rows[0];
  const otpauth_url = authenticator.keyuri(u.email, `Whysper (${u.workspace_slug})`, secret);
  // Store secret; in production, encrypt at rest with a workspace KEK
  await query('UPDATE users SET totp_secret = $1 WHERE id = $2', [secret, user_id]);
  return { secret, otpauth_url };
}
