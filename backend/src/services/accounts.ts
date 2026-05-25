// Account management — self-service password/TOTP + admin user CRUD.
// All mutations are audit-logged. All admin operations require WORKSPACE_ADMIN.
import { authenticator } from 'otplib';
import { query, tx } from '../db/index.js';
import { hashPassword, verifyPassword } from '../lib/passwords.js';
import { audit } from '../lib/audit.js';
import { AuthContext, User, PERMS } from '../types/index.js';

// ---- password complexity --------------------------------------------------
// NIST 800-63B-style: length matters most. Block obvious garbage.
const MIN_LENGTH = 12;
export interface PasswordCheckResult { ok: boolean; reason?: string; }
export function checkPasswordComplexity(p: string): PasswordCheckResult {
  if (typeof p !== 'string') return { ok: false, reason: 'password_required' };
  if (p.length < MIN_LENGTH)  return { ok: false, reason: `min_length_${MIN_LENGTH}` };
  if (p.length > 200)         return { ok: false, reason: 'max_length_200' };
  // Cheap "is this all the same character" check
  if (/^(.)\1+$/.test(p))     return { ok: false, reason: 'no_variety' };
  return { ok: true };
}

// ---- self-service: change own password ------------------------------------
export async function changeOwnPassword(
  ctx: AuthContext, current_password: string, new_password: string, ip: string | null
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const check = checkPasswordComplexity(new_password);
  if (!check.ok) return { ok: false, reason: check.reason! };

  const row = await query<{ password_hash: string }>(
    'SELECT password_hash FROM users WHERE id = $1', [ctx.user.id]
  );
  if (row.rowCount === 0) return { ok: false, reason: 'user_not_found' };

  const verified = await verifyPassword(row.rows[0].password_hash, current_password);
  if (!verified) {
    await audit({ workspace_id: ctx.workspace.id, action: 'user.password.change',
      outcome: 'denied', actor_id: ctx.user.id, actor_email: ctx.user.email, ip,
      details: { reason: 'bad_current_password' } });
    return { ok: false, reason: 'bad_current_password' };
  }

  const newHash = await hashPassword(new_password);
  await tx(async (client) => {
    await client.query('UPDATE users SET password_hash = $1 WHERE id = $2', [newHash, ctx.user.id]);
    // Force re-login everywhere by revoking other sessions; keep current session active
    await client.query(
      `UPDATE sessions SET revoked_at = now()
         WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL`,
      [ctx.user.id, ctx.session.id]
    );
  });

  await audit({ workspace_id: ctx.workspace.id, action: 'user.password.change',
    outcome: 'success', actor_id: ctx.user.id, actor_email: ctx.user.email, ip });
  return { ok: true };
}

// ---- TOTP: 2-step enrollment ----------------------------------------------
// Step 1: generate a secret. We store it in `totp_pending_secret` (NOT
//         `totp_secret`) so it isn't active yet.
// Step 2: user enters a code from their authenticator. If it verifies,
//         promote pending -> active.
export async function startTotpEnrollment(ctx: AuthContext): Promise<{ secret: string; otpauth_url: string }> {
  const secret = authenticator.generateSecret();
  const otpauth_url = authenticator.keyuri(
    ctx.user.email, `Whysper (${ctx.workspace.slug})`, secret
  );
  await query('UPDATE users SET totp_pending_secret = $1 WHERE id = $2', [secret, ctx.user.id]);
  return { secret, otpauth_url };
}

export async function confirmTotpEnrollment(
  ctx: AuthContext, code: string, ip: string | null
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const row = await query<{ totp_pending_secret: string | null }>(
    'SELECT totp_pending_secret FROM users WHERE id = $1', [ctx.user.id]
  );
  if (row.rowCount === 0) return { ok: false, reason: 'user_not_found' };
  const pending = row.rows[0].totp_pending_secret;
  if (!pending) return { ok: false, reason: 'no_pending_enrollment' };

  if (!authenticator.check(code, pending)) {
    return { ok: false, reason: 'bad_code' };
  }
  await query(
    `UPDATE users SET totp_secret = totp_pending_secret, totp_pending_secret = NULL
      WHERE id = $1`, [ctx.user.id]
  );
  await audit({ workspace_id: ctx.workspace.id, action: 'user.totp.enroll',
    outcome: 'success', actor_id: ctx.user.id, actor_email: ctx.user.email, ip });
  return { ok: true };
}

export async function disableTotp(
  ctx: AuthContext, current_password: string, ip: string | null
): Promise<{ ok: true } | { ok: false; reason: string }> {
  // Require password re-auth to disable MFA — common best practice
  const row = await query<{ password_hash: string }>(
    'SELECT password_hash FROM users WHERE id = $1', [ctx.user.id]
  );
  if (row.rowCount === 0) return { ok: false, reason: 'user_not_found' };
  if (!await verifyPassword(row.rows[0].password_hash, current_password)) {
    return { ok: false, reason: 'bad_current_password' };
  }
  await query('UPDATE users SET totp_secret = NULL, totp_pending_secret = NULL WHERE id = $1',
              [ctx.user.id]);
  await audit({ workspace_id: ctx.workspace.id, action: 'user.totp.disable',
    outcome: 'success', actor_id: ctx.user.id, actor_email: ctx.user.email, ip });
  return { ok: true };
}

// ---- admin: list/create/deactivate/role-grant -----------------------------
export interface UserListItem {
  id: string; email: string; display_name: string; status: string;
  totp_enrolled: boolean; created_at: string; last_login_at: string | null;
  roles: string[];
}

export async function adminListUsers(ctx: AuthContext): Promise<UserListItem[]> {
  if (!ctx.permissions.has(PERMS.WORKSPACE_ADMIN)) throw new Error('forbidden');
  // List users who are members of the current workspace (via user_workspaces),
  // not just users whose "home" is this workspace — so cross-functional users
  // show up in both companies' admin panels.
  const r = await query<UserListItem & { totp_secret: string | null; roles_agg: string[] | null }>(
    `SELECT u.id, u.email, u.display_name, u.status, u.created_at, u.last_login_at,
            (u.totp_secret IS NOT NULL) AS totp_enrolled,
            COALESCE(ARRAY_AGG(r.name) FILTER (WHERE r.id IS NOT NULL AND r.workspace_id = $1), '{}') AS roles
       FROM users u
       JOIN user_workspaces uw ON uw.user_id = u.id AND uw.workspace_id = $1
       LEFT JOIN user_roles ur ON ur.user_id = u.id
       LEFT JOIN roles r ON r.id = ur.role_id AND r.workspace_id = $1
       GROUP BY u.id
       ORDER BY u.created_at ASC`,
    [ctx.workspace.id]
  );
  return r.rows.map(row => ({
    id: row.id, email: row.email, display_name: row.display_name,
    status: row.status, totp_enrolled: row.totp_enrolled,
    created_at: row.created_at, last_login_at: row.last_login_at,
    roles: row.roles || []
  }));
}

export async function adminCreateUser(
  ctx: AuthContext, params: { email: string; display_name: string; password: string; role?: string },
  ip: string | null
): Promise<{ ok: true; user_id: string } | { ok: false; reason: string }> {
  if (!ctx.permissions.has(PERMS.WORKSPACE_ADMIN)) return { ok: false, reason: 'forbidden' };
  const check = checkPasswordComplexity(params.password);
  if (!check.ok) return { ok: false, reason: check.reason! };

  // Email uniqueness within workspace
  const dup = await query('SELECT 1 FROM users WHERE workspace_id = $1 AND email = $2',
                          [ctx.workspace.id, params.email]);
  if (dup.rowCount! > 0) return { ok: false, reason: 'email_exists' };

  // Username: take the email local-part, sanitize, dedupe if needed.
  const localPart = params.email.split('@')[0]!.toLowerCase().replace(/[^a-z0-9._-]/g, '');
  let username = localPart || 'user';
  for (let attempt = 0; attempt < 50; attempt++) {
    const candidate = attempt === 0 ? username : `${username}${attempt + 1}`;
    const dupU = await query('SELECT 1 FROM users WHERE workspace_id = $1 AND username = $2',
                              [ctx.workspace.id, candidate]);
    if (dupU.rowCount === 0) { username = candidate; break; }
  }

  const hash = await hashPassword(params.password);
  const result = await tx(async (client) => {
    const ins = await client.query<{ id: string }>(
      `INSERT INTO users (workspace_id, email, username, display_name, password_hash, status)
         VALUES ($1, $2, $3, $4, $5, 'active') RETURNING id`,
      [ctx.workspace.id, params.email, username, params.display_name, hash]
    );
    const user_id = ins.rows[0].id;

    // First membership: the workspace the admin is in.
    await client.query(
      `INSERT INTO user_workspaces (user_id, workspace_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [user_id, ctx.workspace.id]
    );

    // Grant role if requested, otherwise 'member' by default
    const roleName = params.role || 'member';
    const role = await client.query<{ id: string }>(
      `SELECT id FROM roles WHERE workspace_id = $1 AND name = $2`,
      [ctx.workspace.id, roleName]
    );
    if (role.rowCount === 0) throw new Error(`role_not_found:${roleName}`);
    await client.query(
      `INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [user_id, role.rows[0].id]
    );
    return user_id;
  });

  await audit({ workspace_id: ctx.workspace.id, action: 'user.create', outcome: 'success',
    actor_id: ctx.user.id, actor_email: ctx.user.email, target_type: 'user',
    target_id: result, ip, details: { email: params.email, username, role: params.role || 'member' } });
  return { ok: true, user_id: result };
}

export async function adminSetUserStatus(
  ctx: AuthContext, user_id: string, status: 'active' | 'suspended' | 'deleted', ip: string | null
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!ctx.permissions.has(PERMS.WORKSPACE_ADMIN)) return { ok: false, reason: 'forbidden' };
  if (user_id === ctx.user.id) return { ok: false, reason: 'cannot_modify_self' };
  // Workspace-scoped lookup so admins can't reach across workspaces
  const u = await query<{ id: string; email: string }>(
    'SELECT id, email FROM users WHERE id = $1 AND workspace_id = $2',
    [user_id, ctx.workspace.id]
  );
  if (u.rowCount === 0) return { ok: false, reason: 'user_not_found' };

  await tx(async (client) => {
    await client.query('UPDATE users SET status = $1 WHERE id = $2', [status, user_id]);
    if (status !== 'active') {
      // Kill all live sessions for this user
      await client.query(
        `UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`,
        [user_id]
      );
    }
  });

  await audit({ workspace_id: ctx.workspace.id, action: 'user.status.change',
    outcome: 'success', actor_id: ctx.user.id, actor_email: ctx.user.email,
    target_type: 'user', target_id: user_id, ip,
    details: { email: u.rows[0].email, new_status: status } });
  return { ok: true };
}

export async function adminGrantRole(
  ctx: AuthContext, user_id: string, role_name: string, ip: string | null
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!ctx.permissions.has(PERMS.WORKSPACE_ADMIN)) return { ok: false, reason: 'forbidden' };
  // Membership in the current workspace is sufficient — roles are scoped to it.
  const u = await query(
    `SELECT 1 FROM user_workspaces WHERE user_id = $1 AND workspace_id = $2`,
    [user_id, ctx.workspace.id]);
  if (u.rowCount === 0) return { ok: false, reason: 'user_not_found' };
  const r = await query<{ id: string }>('SELECT id FROM roles WHERE workspace_id = $1 AND name = $2',
                                         [ctx.workspace.id, role_name]);
  if (r.rowCount === 0) return { ok: false, reason: 'role_not_found' };

  await query('INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
              [user_id, r.rows[0].id]);

  await audit({ workspace_id: ctx.workspace.id, action: 'user.role.grant',
    outcome: 'success', actor_id: ctx.user.id, actor_email: ctx.user.email,
    target_type: 'user', target_id: user_id, ip, details: { role: role_name } });
  return { ok: true };
}

export async function adminRevokeRole(
  ctx: AuthContext, user_id: string, role_name: string, ip: string | null
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!ctx.permissions.has(PERMS.WORKSPACE_ADMIN)) return { ok: false, reason: 'forbidden' };
  if (user_id === ctx.user.id && role_name === 'admin') {
    return { ok: false, reason: 'cannot_remove_own_admin' };
  }
  const r = await query<{ id: string }>('SELECT id FROM roles WHERE workspace_id = $1 AND name = $2',
                                         [ctx.workspace.id, role_name]);
  if (r.rowCount === 0) return { ok: false, reason: 'role_not_found' };

  await query('DELETE FROM user_roles WHERE user_id = $1 AND role_id = $2',
              [user_id, r.rows[0].id]);

  await audit({ workspace_id: ctx.workspace.id, action: 'user.role.revoke',
    outcome: 'success', actor_id: ctx.user.id, actor_email: ctx.user.email,
    target_type: 'user', target_id: user_id, ip, details: { role: role_name } });
  return { ok: true };
}

export async function adminResetPassword(
  ctx: AuthContext, user_id: string, new_password: string, ip: string | null
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!ctx.permissions.has(PERMS.WORKSPACE_ADMIN)) return { ok: false, reason: 'forbidden' };
  const check = checkPasswordComplexity(new_password);
  if (!check.ok) return { ok: false, reason: check.reason! };

  const u = await query<{ email: string }>(
    'SELECT email FROM users WHERE id = $1 AND workspace_id = $2',
    [user_id, ctx.workspace.id]
  );
  if (u.rowCount === 0) return { ok: false, reason: 'user_not_found' };

  const hash = await hashPassword(new_password);
  await tx(async (client) => {
    await client.query('UPDATE users SET password_hash = $1 WHERE id = $2', [hash, user_id]);
    // Force re-login
    await client.query(
      `UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`,
      [user_id]
    );
  });

  await audit({ workspace_id: ctx.workspace.id, action: 'user.password.admin_reset',
    outcome: 'success', actor_id: ctx.user.id, actor_email: ctx.user.email,
    target_type: 'user', target_id: user_id, ip, details: { email: u.rows[0].email } });
  return { ok: true };
}

// ---- workspace membership (multi-company) ---------------------------------
// An admin of workspace W can add or remove memberships in W. To add a user
// they don't already know about, they can pass an email — we'll match a
// global user record (any home workspace) and link them into W.

export async function adminAddUserToWorkspace(
  ctx: AuthContext,
  params: { user_id?: string; email?: string },
  ip: string | null
): Promise<{ ok: true; user_id: string } | { ok: false; reason: string }> {
  if (!ctx.permissions.has(PERMS.WORKSPACE_ADMIN)) return { ok: false, reason: 'forbidden' };
  let userId = params.user_id;
  let email = params.email;
  if (!userId && email) {
    // Global email lookup. Today the users table allows the same email
    // in different workspaces (UNIQUE per workspace, not globally), so we
    // must refuse to guess which record the admin meant. They can pass
    // user_id explicitly to disambiguate.
    const r = await query<{ id: string; email: string }>(
      'SELECT id, email FROM users WHERE email = $1 LIMIT 2',
      [email]);
    if (r.rowCount === 0) return { ok: false, reason: 'user_not_found' };
    if (r.rowCount! > 1) return { ok: false, reason: 'email_ambiguous' };
    userId = r.rows[0].id;
    email = r.rows[0].email;
  }
  if (!userId) return { ok: false, reason: 'user_id_or_email_required' };

  await query(
    `INSERT INTO user_workspaces (user_id, workspace_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
    [userId, ctx.workspace.id]
  );
  // Default-grant 'member' role if they have no role in this workspace yet.
  await query(
    `INSERT INTO user_roles (user_id, role_id)
       SELECT $1, r.id FROM roles r
         WHERE r.workspace_id = $2 AND r.name = 'member'
         AND NOT EXISTS (
           SELECT 1 FROM user_roles ur
             JOIN roles r2 ON r2.id = ur.role_id
             WHERE ur.user_id = $1 AND r2.workspace_id = $2
         )
     ON CONFLICT DO NOTHING`,
    [userId, ctx.workspace.id]
  );

  await audit({ workspace_id: ctx.workspace.id, action: 'user.membership.add',
    outcome: 'success', actor_id: ctx.user.id, actor_email: ctx.user.email,
    target_type: 'user', target_id: userId, ip, details: { email: email || null } });
  return { ok: true, user_id: userId };
}

export async function adminRemoveUserFromWorkspace(
  ctx: AuthContext, user_id: string, ip: string | null
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!ctx.permissions.has(PERMS.WORKSPACE_ADMIN)) return { ok: false, reason: 'forbidden' };
  if (user_id === ctx.user.id) return { ok: false, reason: 'cannot_modify_self' };

  // You cannot remove a user from the workspace that is their "home" — that
  // would orphan them. The home-workspace admin should suspend them instead.
  const u = await query<{ workspace_id: string; email: string }>(
    'SELECT workspace_id, email FROM users WHERE id = $1', [user_id]);
  if (u.rowCount === 0) return { ok: false, reason: 'user_not_found' };
  if (u.rows[0].workspace_id === ctx.workspace.id) {
    return { ok: false, reason: 'cannot_remove_from_home_workspace' };
  }

  await tx(async (client) => {
    await client.query(
      `DELETE FROM user_workspaces WHERE user_id = $1 AND workspace_id = $2`,
      [user_id, ctx.workspace.id]);
    // Drop role grants tied to this workspace so a re-add starts clean.
    await client.query(
      `DELETE FROM user_roles ur
         USING roles r
         WHERE ur.role_id = r.id
           AND ur.user_id = $1 AND r.workspace_id = $2`,
      [user_id, ctx.workspace.id]);
  });

  await audit({ workspace_id: ctx.workspace.id, action: 'user.membership.remove',
    outcome: 'success', actor_id: ctx.user.id, actor_email: ctx.user.email,
    target_type: 'user', target_id: user_id, ip, details: { email: u.rows[0].email } });
  return { ok: true };
}

/**
 * Self-service: leave a workspace you belong to.
 *
 * Refused when:
 *  - the workspace is your "home" (would orphan your identity — only an
 *    admin of your home workspace can deactivate you globally), or
 *  - you're the only user with the 'admin' role in this workspace (would
 *    leave the company unowned). Promote someone else first.
 */
export async function leaveWorkspace(
  ctx: AuthContext, workspace_id: string, ip: string | null
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (workspace_id === ctx.user.workspace_id) {
    return { ok: false, reason: 'cannot_leave_home_workspace' };
  }
  const mem = await query(
    'SELECT 1 FROM user_workspaces WHERE user_id = $1 AND workspace_id = $2',
    [ctx.user.id, workspace_id]);
  if (mem.rowCount === 0) return { ok: false, reason: 'not_a_member' };

  // Sole-admin check: count *other* admin-role holders in this workspace.
  const others = await query<{ n: number }>(
    `SELECT COUNT(DISTINCT ur.user_id)::int AS n
       FROM user_roles ur
       JOIN roles r ON r.id = ur.role_id
       WHERE r.workspace_id = $1 AND r.name = 'admin' AND ur.user_id <> $2`,
    [workspace_id, ctx.user.id]);
  if ((others.rows[0]?.n ?? 0) === 0) {
    // Was the caller themselves an admin? If they were the only one, block.
    const self = await query(
      `SELECT 1 FROM user_roles ur
         JOIN roles r ON r.id = ur.role_id
         WHERE ur.user_id = $1 AND r.workspace_id = $2 AND r.name = 'admin'`,
      [ctx.user.id, workspace_id]);
    if (self.rowCount! > 0) return { ok: false, reason: 'sole_admin' };
  }

  await tx(async (client) => {
    await client.query(
      `DELETE FROM user_workspaces WHERE user_id = $1 AND workspace_id = $2`,
      [ctx.user.id, workspace_id]);
    await client.query(
      `DELETE FROM user_roles ur
         USING roles r
         WHERE ur.role_id = r.id
           AND ur.user_id = $1 AND r.workspace_id = $2`,
      [ctx.user.id, workspace_id]);
  });

  await audit({ workspace_id, action: 'user.membership.leave',
    outcome: 'success', actor_id: ctx.user.id, actor_email: ctx.user.email,
    target_type: 'user', target_id: ctx.user.id, ip });
  return { ok: true };
}

export async function adminListUserWorkspaces(
  ctx: AuthContext, user_id: string
): Promise<Array<{ id: string; slug: string; display_name: string; is_home: boolean }>> {
  if (!ctx.permissions.has(PERMS.WORKSPACE_ADMIN)) throw new Error('forbidden');
  // Only allow inspecting users who are a member of the current workspace.
  const member = await query(
    `SELECT 1 FROM user_workspaces WHERE user_id = $1 AND workspace_id = $2`,
    [user_id, ctx.workspace.id]);
  if (member.rowCount === 0) throw new Error('user_not_found');
  const home = await query<{ workspace_id: string }>(
    'SELECT workspace_id FROM users WHERE id = $1', [user_id]);
  const homeId = home.rows[0]?.workspace_id ?? null;
  const r = await query<{ id: string; slug: string; display_name: string }>(
    `SELECT w.id, w.slug, w.display_name
       FROM workspaces w
       JOIN user_workspaces uw ON uw.workspace_id = w.id
       WHERE uw.user_id = $1
       ORDER BY w.display_name`,
    [user_id]);
  return r.rows.map(w => ({ ...w, is_home: w.id === homeId }));
}

export interface RoleRow {
  id: string;
  name: string;
  description: string | null;
  system: boolean;
  permissions: string[];
}

export async function listRoles(ctx: AuthContext): Promise<RoleRow[]> {
  const r = await query<RoleRow>(
    `SELECT id, name, description, system, permissions
       FROM roles WHERE workspace_id = $1 ORDER BY system DESC, name ASC`,
    [ctx.workspace.id]
  );
  return r.rows;
}

export async function listKnownPermissions(): Promise<string[]> {
  // Returned to admins so they can see/toggle. Values come from the PERMS const
  // in types/index.ts; keeping it in sync is the test bed (cheap to add new ones).
  const { PERMS } = await import('../types/index.js');
  return Object.values(PERMS) as string[];
}

export async function createRole(
  ctx: AuthContext,
  input: { name: string; description?: string; permissions: string[] }
): Promise<RoleRow> {
  if (!ctx.permissions.has(PERMS.WORKSPACE_ADMIN)) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }
  const r = await query<RoleRow>(
    `INSERT INTO roles (workspace_id, name, description, permissions, system)
       VALUES ($1, $2, $3, $4::jsonb, FALSE)
       RETURNING id, name, description, system, permissions`,
    [ctx.workspace.id, input.name, input.description ?? null, JSON.stringify(input.permissions)]
  );
  return r.rows[0];
}

export async function updateRole(
  ctx: AuthContext,
  id: string,
  patch: { name?: string; description?: string | null; permissions?: string[] }
): Promise<RoleRow> {
  if (!ctx.permissions.has(PERMS.WORKSPACE_ADMIN)) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }
  // Don't allow renaming or rewriting system roles' permissions in destructive ways.
  const existing = await query<{ system: boolean; name: string }>(
    `SELECT system, name FROM roles WHERE id = $1 AND workspace_id = $2`,
    [id, ctx.workspace.id]
  );
  if (existing.rowCount === 0) throw Object.assign(new Error('not_found'), { statusCode: 404 });
  if (existing.rows[0].system && patch.name && patch.name !== existing.rows[0].name) {
    throw Object.assign(new Error('cannot_rename_system_role'), { statusCode: 400 });
  }
  const sets: string[] = [];
  const params: any[] = [];
  let i = 0;
  function set(col: string, v: any) { params.push(v); sets.push(`${col} = $${++i}`); }
  if (patch.name !== undefined && !existing.rows[0].system) set('name', patch.name);
  if (patch.description !== undefined) set('description', patch.description);
  if (patch.permissions !== undefined) set('permissions', JSON.stringify(patch.permissions));
  if (sets.length === 0) {
    return (await listRoles(ctx)).find(r => r.id === id)!;
  }
  params.push(id);
  params.push(ctx.workspace.id);
  await query(
    `UPDATE roles SET ${sets.join(', ')}
      WHERE id = $${++i} AND workspace_id = $${++i}`,
    params
  );
  const fresh = await query<RoleRow>(
    `SELECT id, name, description, system, permissions FROM roles WHERE id = $1`,
    [id]
  );
  return fresh.rows[0];
}

export async function deleteRole(ctx: AuthContext, id: string): Promise<void> {
  if (!ctx.permissions.has(PERMS.WORKSPACE_ADMIN)) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }
  const existing = await query<{ system: boolean }>(
    `SELECT system FROM roles WHERE id = $1 AND workspace_id = $2`,
    [id, ctx.workspace.id]
  );
  if (existing.rowCount === 0) throw Object.assign(new Error('not_found'), { statusCode: 404 });
  if (existing.rows[0].system) {
    throw Object.assign(new Error('cannot_delete_system_role'), { statusCode: 400 });
  }
  await query(`DELETE FROM roles WHERE id = $1 AND workspace_id = $2`, [id, ctx.workspace.id]);
}

export async function updateWorkspace(
  ctx: AuthContext,
  patch: {
    display_name?: string;
    brand_primary?: string;
    brand_secondary?: string;
    brand_accent?: string;
    classification_default?: string;
    retention_default_days?: number;
    product_name?: string | null;
    product_tagline?: string | null;
    logo_data_url?: string | null;
    favicon_data_url?: string | null;
    support_email?: string | null;
    footer_text?: string | null;
  }
): Promise<void> {
  if (!ctx.permissions.has(PERMS.WORKSPACE_ADMIN)) {
    throw Object.assign(new Error('forbidden'), { statusCode: 403 });
  }
  const sets: string[] = [];
  const params: any[] = [];
  let i = 0;
  function set(col: string, v: any) { params.push(v); sets.push(`${col} = $${++i}`); }
  if (patch.display_name           !== undefined) set('display_name', patch.display_name);
  if (patch.brand_primary          !== undefined) set('brand_primary', patch.brand_primary);
  if (patch.brand_secondary        !== undefined) set('brand_secondary', patch.brand_secondary);
  if (patch.brand_accent           !== undefined) set('brand_accent', patch.brand_accent);
  if (patch.classification_default !== undefined) set('classification_default', patch.classification_default);
  if (patch.retention_default_days !== undefined) set('retention_default_days', patch.retention_default_days);
  if (patch.product_name           !== undefined) set('product_name', patch.product_name);
  if (patch.product_tagline        !== undefined) set('product_tagline', patch.product_tagline);
  if (patch.logo_data_url          !== undefined) set('logo_data_url', patch.logo_data_url);
  if (patch.favicon_data_url       !== undefined) set('favicon_data_url', patch.favicon_data_url);
  if (patch.support_email          !== undefined) set('support_email', patch.support_email);
  if (patch.footer_text            !== undefined) set('footer_text', patch.footer_text);
  if (sets.length === 0) return;
  sets.push(`updated_at = now()`);
  params.push(ctx.workspace.id);
  await query(`UPDATE workspaces SET ${sets.join(', ')} WHERE id = $${++i}`, params);
}
