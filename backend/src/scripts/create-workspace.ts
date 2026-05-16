// Create a new workspace (company) from the command line.
//
// Usage (inside the backend container):
//   npm run create-workspace -- \
//     --slug=acme --name="Acme Co" [--admin-email=alice@acme.com] \
//     [--brand-primary=#0066cc]
import { pool, query } from '../db/index.js';
import { logger } from '../lib/logger.js';
import { createWorkspace } from '../services/workspaces.js';

function arg(name: string): string | undefined {
  const p = `--${name}=`;
  const hit = process.argv.find(a => a.startsWith(p));
  return hit ? hit.slice(p.length) : undefined;
}

async function main() {
  const slug = arg('slug');
  const display_name = arg('name');
  const admin_email  = arg('admin-email');
  if (!slug || !display_name) {
    console.error('usage: create-workspace --slug=<slug> --name="<Display Name>" [--admin-email=<email>] [--brand-primary=#rrggbb]');
    process.exit(2);
  }

  let bootstrap_admin_user_id: string | undefined;
  if (admin_email) {
    const r = await query<{ id: string }>(
      'SELECT id FROM users WHERE email = $1 ORDER BY created_at ASC LIMIT 1',
      [admin_email]
    );
    if (r.rowCount === 0) {
      console.error(`no user found with email ${admin_email}`);
      process.exit(3);
    }
    bootstrap_admin_user_id = r.rows[0].id;
  }

  const result = await createWorkspace({
    slug, display_name,
    brand_primary: arg('brand-primary'),
    brand_secondary: arg('brand-secondary'),
    brand_accent: arg('brand-accent'),
    bootstrap_admin_user_id
  });
  if (!result.ok) {
    console.error(`failed: ${result.reason}`);
    process.exit(4);
  }
  logger.info({
    workspace: { id: result.workspace.id, slug: result.workspace.slug, display_name: result.workspace.display_name },
    bootstrap_admin: admin_email ?? null
  }, 'workspace created');
  await pool.end();
}

main().catch(err => {
  logger.error({ err }, 'create-workspace failed');
  process.exit(1);
});
