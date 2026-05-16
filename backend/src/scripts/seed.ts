import { pool, query, tx } from '../db/index.js';
import { hashPassword } from '../lib/passwords.js';
import { logger } from '../lib/logger.js';
import { PERMS } from '../types/index.js';

const WORKSPACE_SLUG = process.env.SEED_WORKSPACE ?? 'syberjet';
const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@syberjet.local';
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? 'ChangeMe!2026';

async function seed() {
  await tx(async (client) => {
    // Workspace
    let ws = await client.query(`SELECT id FROM workspaces WHERE slug = $1`, [WORKSPACE_SLUG]);
    let workspace_id: string;
    if (ws.rowCount === 0) {
      const ins = await client.query(
        `INSERT INTO workspaces (slug, display_name, brand_primary, brand_secondary, brand_accent, classification_default)
         VALUES ($1, $2, '#E31F26', '#1a1a1a', '#8a8a8a', 'INTERNAL') RETURNING id`,
        [WORKSPACE_SLUG, 'SyberJet']
      );
      workspace_id = ins.rows[0].id;
      logger.info({ workspace_id, slug: WORKSPACE_SLUG }, 'workspace created');
    } else {
      workspace_id = ws.rows[0].id;
      logger.info({ workspace_id }, 'workspace exists');
    }

    // Built-in roles. The admin role excludes platform.admin — that's a
    // separate cross-tenant role granted explicitly (see 013_platform_admin_role.sql
    // and `npm run grant-platform-admin`).
    const adminPerms = Object.values(PERMS).filter(p => p !== PERMS.PLATFORM_ADMIN);
    const builtins = [
      {
        name: 'admin',
        permissions: adminPerms,
        description: 'Full workspace administration'
      },
      {
        name: 'platform_admin',
        permissions: [PERMS.PLATFORM_ADMIN],
        description: 'Can create new companies (cross-tenant)'
      },
      {
        name: 'compliance',
        permissions: [PERMS.AUDIT_VIEW, PERMS.EDISCOVERY_RUN, PERMS.LEGAL_HOLD_MANAGE, PERMS.RETENTION_MANAGE, PERMS.CLASSIFICATION_SET],
        description: 'Compliance officer — audit, legal hold, eDiscovery'
      },
      {
        name: 'member',
        permissions: [PERMS.CHANNEL_CREATE_PUBLIC, PERMS.CHANNEL_CREATE_PRIVATE, PERMS.WEBHOOK_CREATE],
        description: 'Standard member'
      },
      {
        name: 'guest',
        permissions: [],
        description: 'External guest — read/write in invited channels only'
      }
    ];

    const roleIds: Record<string, string> = {};
    for (const r of builtins) {
      const ex = await client.query(`SELECT id FROM roles WHERE workspace_id = $1 AND name = $2`, [workspace_id, r.name]);
      if (ex.rowCount && ex.rowCount > 0) {
        await client.query(`UPDATE roles SET permissions = $1, description = $2 WHERE id = $3`,
          [JSON.stringify(r.permissions), r.description, ex.rows[0].id]);
        roleIds[r.name] = ex.rows[0].id;
      } else {
        const ins = await client.query(
          `INSERT INTO roles (workspace_id, name, description, system, permissions)
           VALUES ($1, $2, $3, TRUE, $4) RETURNING id`,
          [workspace_id, r.name, r.description, JSON.stringify(r.permissions)]
        );
        roleIds[r.name] = ins.rows[0].id;
      }
    }
    logger.info({ roleIds }, 'roles seeded');

    // Admin user
    let user = await client.query(`SELECT id FROM users WHERE workspace_id = $1 AND email = $2`, [workspace_id, ADMIN_EMAIL]);
    let admin_id: string;
    if (user.rowCount === 0) {
      const hash = await hashPassword(ADMIN_PASSWORD);
      const ins = await client.query(
        `INSERT INTO users (workspace_id, email, username, display_name, password_hash, clearance_level, status)
         VALUES ($1, $2, 'admin', 'Workspace Admin', $3, 'ELEVATED', 'active') RETURNING id`,
        [workspace_id, ADMIN_EMAIL, hash]
      );
      admin_id = ins.rows[0].id;
      logger.info({ admin_id, email: ADMIN_EMAIL }, 'admin user created');
    } else {
      admin_id = user.rows[0].id;
    }

    // Assign admin role
    await client.query(
      `INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [admin_id, roleIds['admin']]
    );

    // Sample channels
    const sampleChannels = [
      { slug: 'general', display_name: 'General', type: 'public', topic: 'Company-wide announcements' },
      { slug: 'it-security', display_name: 'IT Security', type: 'private', topic: 'Security operations and incident response', classification: 'CONFIDENTIAL' },
      { slug: 'compliance', display_name: 'Compliance', type: 'private', topic: 'CMMC, ITAR, EAR, TCP', classification: 'CUI' },
      { slug: 'engineering', display_name: 'Engineering', type: 'public', topic: 'Software and aerospace engineering' },
      { slug: 'random', display_name: 'Random', type: 'public', topic: 'Watercooler' }
    ];
    for (const c of sampleChannels) {
      const exists = await client.query(`SELECT id FROM channels WHERE workspace_id = $1 AND slug = $2`, [workspace_id, c.slug]);
      if (exists.rowCount && exists.rowCount > 0) continue;
      const ins = await client.query(
        `INSERT INTO channels (workspace_id, slug, display_name, type, topic, classification, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [workspace_id, c.slug, c.display_name, c.type, c.topic, (c as any).classification ?? 'INTERNAL', admin_id]
      );
      await client.query(`INSERT INTO channel_members (channel_id, user_id, role) VALUES ($1, $2, 'owner')`,
        [ins.rows[0].id, admin_id]);
    }
    logger.info('sample channels created');

    // Default retention policy: 7 years
    const polEx = await client.query(`SELECT id FROM retention_policies WHERE workspace_id = $1 AND scope_type = 'workspace'`, [workspace_id]);
    if (polEx.rowCount === 0) {
      await client.query(
        `INSERT INTO retention_policies (workspace_id, name, scope_type, retain_days, action)
         VALUES ($1, 'Default 7-year retention', 'workspace', 2555, 'delete')`,
        [workspace_id]
      );
    }
  });

  logger.info({
    workspace: WORKSPACE_SLUG,
    admin_email: ADMIN_EMAIL,
    admin_password_default: ADMIN_PASSWORD === 'ChangeMe!2026' ? 'CHANGE THIS in production!' : '(set via env)'
  }, 'seed complete');
  await pool.end();
}

seed().catch(err => {
  logger.error({ err }, 'seed failed');
  process.exit(1);
});
