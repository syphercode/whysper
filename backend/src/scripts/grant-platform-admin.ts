// Grant the cross-tenant 'platform.admin' permission to a specific user by
// assigning them the workspace's 'platform_admin' role. Affects only the
// named user — not every workspace admin.
//
// Usage (inside the backend container):
//   npm run grant-platform-admin -- --email=alice@example.com [--workspace=<slug>]
//
// If --workspace is omitted, uses the user's "home" workspace. The user must
// already be a member of that workspace.
import { pool, query } from '../db/index.js';
import { logger } from '../lib/logger.js';

function arg(name: string): string | undefined {
  const p = `--${name}=`;
  const hit = process.argv.find(a => a.startsWith(p));
  return hit ? hit.slice(p.length) : undefined;
}

async function main() {
  const email = arg('email');
  const workspace_slug = arg('workspace');
  if (!email) {
    console.error('usage: grant-platform-admin --email=<email> [--workspace=<slug>]');
    process.exit(2);
  }

  const userRow = await query<{ id: string; workspace_id: string }>(
    'SELECT id, workspace_id FROM users WHERE email = $1 ORDER BY created_at ASC LIMIT 2',
    [email]
  );
  if (userRow.rowCount === 0) {
    console.error(`no user found with email ${email}`);
    process.exit(3);
  }
  if (userRow.rowCount! > 1) {
    console.error(`email ${email} matches multiple user records; pass --workspace to disambiguate or use the user id directly`);
    process.exit(3);
  }
  const user = userRow.rows[0];

  let workspaceId: string;
  if (workspace_slug) {
    const w = await query<{ id: string }>(
      'SELECT id FROM workspaces WHERE slug = $1', [workspace_slug]
    );
    if (w.rowCount === 0) {
      console.error(`no workspace with slug ${workspace_slug}`);
      process.exit(3);
    }
    workspaceId = w.rows[0].id;
  } else {
    workspaceId = user.workspace_id;
  }

  // Ensure the user is a member of this workspace.
  const mem = await query(
    'SELECT 1 FROM user_workspaces WHERE user_id = $1 AND workspace_id = $2',
    [user.id, workspaceId]
  );
  if (mem.rowCount === 0) {
    console.error(`user ${email} is not a member of workspace ${workspace_slug ?? workspaceId}`);
    process.exit(3);
  }

  // Look up — or self-heal — the platform_admin role for this workspace.
  let role = await query<{ id: string }>(
    `SELECT id FROM roles WHERE workspace_id = $1 AND name = 'platform_admin'`,
    [workspaceId]
  );
  if (role.rowCount === 0) {
    const ins = await query<{ id: string }>(
      `INSERT INTO roles (workspace_id, name, description, system, permissions)
         VALUES ($1, 'platform_admin', 'Can create new companies (cross-tenant)', TRUE, '["platform.admin"]'::jsonb)
       RETURNING id`,
      [workspaceId]
    );
    role = ins;
  }

  const grant = await query(
    `INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)
       ON CONFLICT DO NOTHING
     RETURNING user_id`,
    [user.id, role.rows[0].id]
  );

  logger.info({
    user_id: user.id, workspace_id: workspaceId, email,
    newly_granted: grant.rowCount! > 0
  }, 'platform_admin role granted');
  await pool.end();
}

main().catch(err => {
  logger.error({ err }, 'grant-platform-admin failed');
  process.exit(1);
});
