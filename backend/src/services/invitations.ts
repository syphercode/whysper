// Workspace invitations: admin creates a token-link, recipient signs up via it.
//
// Token UX: a random 32-byte url-safe string is generated; we store only its
// sha256. The raw token is returned ONCE to the inviter (so they can share the
// link). The token is also the public part of the URL — anyone with the link
// can accept (assumed: the inviter chose how to share).

import crypto from 'node:crypto';
import { query, tx } from '../db/index.js';
import { AuthContext, PERMS } from '../types/index.js';
import { audit } from '../lib/audit.js';
import { hashPassword } from '../lib/passwords.js';
import { checkPasswordComplexity } from './accounts.js';

const DEFAULT_TTL_DAYS = 7;

function hashToken(t: string): string {
  return crypto.createHash('sha256').update(t).digest('hex');
}

export interface InvitationInput {
  email: string;
  role?: string;             // 'member' | 'admin' etc — falls back to 'member'
  expires_in_days?: number;
}

export interface Invitation {
  id: string;
  email: string;
  role: string;
  invited_by: string | null;
  expires_at: string;
  accepted_at: string | null;
  created_at: string;
}

export async function listInvitations(ctx: AuthContext): Promise<Invitation[]> {
  if (!ctx.permissions.has(PERMS.WORKSPACE_ADMIN)) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }
  const r = await query<Invitation>(
    `SELECT id, email, role, invited_by, expires_at, accepted_at, created_at
       FROM invitations WHERE workspace_id = $1
       ORDER BY created_at DESC LIMIT 200`,
    [ctx.workspace.id]
  );
  return r.rows;
}

export async function createInvitation(
  ctx: AuthContext, input: InvitationInput, ip: string | null
): Promise<{ invitation: Invitation; token: string }> {
  if (!ctx.permissions.has(PERMS.WORKSPACE_ADMIN)) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }
  // Don't issue an invite for an existing active user.
  const dup = await query('SELECT 1 FROM users WHERE workspace_id = $1 AND email = $2 AND status = $3',
    [ctx.workspace.id, input.email, 'active']);
  if (dup.rowCount! > 0) throw Object.assign(new Error('user_exists'), { statusCode: 409 });

  // Revoke any prior unaccepted invitations for this email so the new link is the only valid one.
  await query(
    `DELETE FROM invitations
       WHERE workspace_id = $1 AND email = $2 AND accepted_at IS NULL`,
    [ctx.workspace.id, input.email]
  );

  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashToken(token);
  const ttlDays = Math.min(Math.max(input.expires_in_days ?? DEFAULT_TTL_DAYS, 1), 30);
  const expiresAt = new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000);

  const r = await query<Invitation>(
    `INSERT INTO invitations
       (workspace_id, email, token_hash, role, invited_by, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, email, role, invited_by, expires_at, accepted_at, created_at`,
    [ctx.workspace.id, input.email, tokenHash, input.role ?? 'member', ctx.user.id, expiresAt]
  );

  await audit({
    workspace_id: ctx.workspace.id, actor_id: ctx.user.id, actor_email: ctx.user.email,
    ip, action: 'invitation.create', target_type: 'invitation', target_id: r.rows[0].id,
    outcome: 'success', details: { email: input.email, role: input.role ?? 'member' }
  });

  return { invitation: r.rows[0], token };
}

export async function revokeInvitation(ctx: AuthContext, id: string, ip: string | null) {
  if (!ctx.permissions.has(PERMS.WORKSPACE_ADMIN)) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }
  const r = await query(
    `DELETE FROM invitations WHERE id = $1 AND workspace_id = $2 AND accepted_at IS NULL`,
    [id, ctx.workspace.id]
  );
  if (r.rowCount === 0) throw Object.assign(new Error('not_found'), { statusCode: 404 });
  await audit({
    workspace_id: ctx.workspace.id, actor_id: ctx.user.id, actor_email: ctx.user.email,
    ip, action: 'invitation.revoke', target_type: 'invitation', target_id: id, outcome: 'success'
  });
  return { ok: true };
}

/** Look up an invitation by raw token (used by the public accept page). */
export async function lookupInvitation(token: string):
  Promise<{ id: string; email: string; role: string; workspace_id: string;
            workspace_slug: string; workspace_name: string;
            expires_at: string; accepted_at: string | null } | null> {
  const tokenHash = hashToken(token);
  const r = await query<any>(
    `SELECT i.id, i.email, i.role, i.workspace_id, i.expires_at, i.accepted_at,
            w.slug AS workspace_slug, w.display_name AS workspace_name
       FROM invitations i
       JOIN workspaces w ON w.id = i.workspace_id
       WHERE i.token_hash = $1`,
    [tokenHash]
  );
  if (r.rowCount === 0) return null;
  return r.rows[0];
}

export async function acceptInvitation(
  token: string,
  params: { display_name: string; password: string }
): Promise<{ ok: true; user_id: string; workspace_slug: string; workspace_name: string; email: string }
        | { ok: false; reason: string }> {
  const inv = await lookupInvitation(token);
  if (!inv) return { ok: false, reason: 'invalid_token' };
  if (inv.accepted_at) return { ok: false, reason: 'already_accepted' };
  if (new Date(inv.expires_at).getTime() < Date.now()) return { ok: false, reason: 'expired' };

  const passOk = checkPasswordComplexity(params.password);
  if (!passOk.ok) return { ok: false, reason: passOk.reason! };

  // Build a username from email local-part.
  const localPart = inv.email.split('@')[0]!.toLowerCase().replace(/[^a-z0-9._-]/g, '');
  let username = localPart || 'user';

  const dup = await query('SELECT 1 FROM users WHERE workspace_id = $1 AND email = $2',
    [inv.workspace_id, inv.email]);
  if (dup.rowCount! > 0) return { ok: false, reason: 'user_exists' };

  for (let i = 0; i < 50; i++) {
    const cand = i === 0 ? username : `${username}${i + 1}`;
    const dupU = await query('SELECT 1 FROM users WHERE workspace_id = $1 AND username = $2',
      [inv.workspace_id, cand]);
    if (dupU.rowCount === 0) { username = cand; break; }
  }

  const hash = await hashPassword(params.password);
  const r = await tx(async (client) => {
    const ins = await client.query<{ id: string }>(
      `INSERT INTO users (workspace_id, email, username, display_name, password_hash, status)
         VALUES ($1, $2, $3, $4, $5, 'active') RETURNING id`,
      [inv.workspace_id, inv.email, username, params.display_name, hash]
    );
    const userId = ins.rows[0].id;
    const role = await client.query<{ id: string }>(
      `SELECT id FROM roles WHERE workspace_id = $1 AND name = $2`,
      [inv.workspace_id, inv.role]
    );
    if (role.rowCount! > 0) {
      await client.query(
        `INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [userId, role.rows[0].id]
      );
    }
    await client.query(
      `UPDATE invitations SET accepted_at = now(), accepted_by = $1 WHERE id = $2`,
      [userId, inv.id]
    );
    return userId;
  });
  return {
    ok: true,
    user_id: r,
    email: inv.email,
    workspace_slug: inv.workspace_slug,
    workspace_name: inv.workspace_name
  };
}
