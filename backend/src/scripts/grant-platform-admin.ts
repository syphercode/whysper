// Grant the cross-tenant 'platform.admin' permission to a user by appending
// it to the admin role of one of their workspaces.
//
// Usage (inside the backend container):
//   npm run grant-platform-admin -- --email=alice@example.com [--workspace=<slug>]
//
// If --workspace is omitted, uses the user's "home" workspace.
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
    'SELECT id, workspace_id FROM users WHERE email = $1 ORDER BY created_at ASC LIMIT 1',
    [email]
  );
  if (userRow.rowCount === 0) {
    console.error(`no user found with email ${email}`);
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

  // Append 'platform.admin' to the workspace's 'admin' role and grant the role
  // to the user if they don't already have it.
  const role = await query<{ id: string }>(
    `UPDATE roles
       SET permissions = (
         CASE WHEN permissions ? 'platform.admin' THEN permissions
              ELSE permissions || '["platform.admin"]'::jsonb END
       )
     WHERE workspace_id = $1 AND name = 'admin'
     RETURNING id`,
    [workspaceId]
  );
  if (role.rowCount === 0) {
    console.error(`no 'admin' role in workspace ${workspace_slug ?? workspaceId}`);
    process.exit(3);
  }
  await query(
    `INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
    [user.id, role.rows[0].id]
  );

  logger.info({ user_id: user.id, workspace_id: workspaceId, email },
              'platform.admin granted');
  await pool.end();
}

main().catch(err => {
  logger.error({ err }, 'grant-platform-admin failed');
  process.exit(1);
});
