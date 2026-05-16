// Workspace lifecycle — creating new companies.
//
// Used by both the HTTP endpoint (POST /api/admin/workspaces) and the CLI
// scripts (npm run create-workspace). The function is idempotent on slug —
// re-running with an existing slug fills in any missing role/channel rows.
import { tx } from '../db/index.js';
import { audit } from '../lib/audit.js';
import { PERMS, Workspace, Classification } from '../types/index.js';

export interface CreateWorkspaceParams {
  slug: string;
  display_name: string;
  brand_primary?: string;
  brand_secondary?: string;
  brand_accent?: string;
  classification_default?: Classification;
  /** If set, this existing user is added to the new workspace and granted 'admin'. */
  bootstrap_admin_user_id?: string;
  /** If set, log the creation as performed by this user (for audit chain). */
  actor_user_id?: string | null;
  actor_email?: string | null;
  actor_ip?: string | null;
}

const SLUG_RX = /^[a-z0-9][a-z0-9_-]{1,62}[a-z0-9]$/;

export async function createWorkspace(
  params: CreateWorkspaceParams
): Promise<{ ok: true; workspace: Workspace } | { ok: false; reason: string }> {
  if (!SLUG_RX.test(params.slug)) return { ok: false, reason: 'invalid_slug' };
  if (!params.display_name?.trim()) return { ok: false, reason: 'display_name_required' };

  const result = await tx(async (client) => {
    // Workspace (idempotent on slug)
    const existing = await client.query<Workspace>(
      `SELECT * FROM workspaces WHERE slug = $1`, [params.slug]
    );
    let workspace: Workspace;
    if (existing.rowCount && existing.rowCount > 0) {
      workspace = existing.rows[0];
    } else {
      const ins = await client.query<Workspace>(
        `INSERT INTO workspaces
           (slug, display_name, brand_primary, brand_secondary, brand_accent, classification_default)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [
          params.slug,
          params.display_name,
          params.brand_primary  ?? '#E31F26',
          params.brand_secondary ?? '#1a1a1a',
          params.brand_accent   ?? '#8a8a8a',
          params.classification_default ?? 'INTERNAL'
        ]
      );
      workspace = ins.rows[0];
    }

    // Built-in roles — same shape as the initial seed. The admin role
    // excludes platform.admin; that's a separate cross-tenant role.
    const adminPerms = Object.values(PERMS).filter(p => p !== PERMS.PLATFORM_ADMIN);
    const builtins = [
      { name: 'admin',          description: 'Full workspace administration',
        permissions: adminPerms },
      { name: 'platform_admin', description: 'Can create new companies (cross-tenant)',
        permissions: [PERMS.PLATFORM_ADMIN] },
      { name: 'compliance',     description: 'Compliance officer — audit, legal hold, eDiscovery',
        permissions: [PERMS.AUDIT_VIEW, PERMS.EDISCOVERY_RUN, PERMS.LEGAL_HOLD_MANAGE, PERMS.RETENTION_MANAGE, PERMS.CLASSIFICATION_SET] },
      { name: 'member',         description: 'Standard member',
        permissions: [PERMS.CHANNEL_CREATE_PUBLIC, PERMS.CHANNEL_CREATE_PRIVATE, PERMS.WEBHOOK_CREATE] },
      { name: 'guest',          description: 'External guest — read/write in invited channels only',
        permissions: [] }
    ];
    const roleIds: Record<string, string> = {};
    for (const r of builtins) {
      const ex = await client.query<{ id: string }>(
        `SELECT id FROM roles WHERE workspace_id = $1 AND name = $2`,
        [workspace.id, r.name]
      );
      if (ex.rowCount && ex.rowCount > 0) {
        roleIds[r.name] = ex.rows[0].id;
      } else {
        const ins = await client.query<{ id: string }>(
          `INSERT INTO roles (workspace_id, name, description, system, permissions)
           VALUES ($1, $2, $3, TRUE, $4) RETURNING id`,
          [workspace.id, r.name, r.description, JSON.stringify(r.permissions)]
        );
        roleIds[r.name] = ins.rows[0].id;
      }
    }

    // Bootstrap admin: add to user_workspaces and grant 'admin' role.
    if (params.bootstrap_admin_user_id) {
      await client.query(
        `INSERT INTO user_workspaces (user_id, workspace_id) VALUES ($1, $2)
         ON CONFLICT DO NOTHING`,
        [params.bootstrap_admin_user_id, workspace.id]
      );
      await client.query(
        `INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)
         ON CONFLICT DO NOTHING`,
        [params.bootstrap_admin_user_id, roleIds['admin']]
      );
    }

    // Seed a #general channel + default retention policy so the new company
    // isn't an empty shell on first login.
    const genEx = await client.query<{ id: string }>(
      `SELECT id FROM channels WHERE workspace_id = $1 AND slug = 'general'`,
      [workspace.id]
    );
    if (genEx.rowCount === 0) {
      const ins = await client.query<{ id: string }>(
        `INSERT INTO channels (workspace_id, slug, display_name, type, topic, classification, created_by)
         VALUES ($1, 'general', 'General', 'public', 'Company-wide announcements', 'INTERNAL', $2)
         RETURNING id`,
        [workspace.id, params.bootstrap_admin_user_id ?? null]
      );
      if (params.bootstrap_admin_user_id) {
        await client.query(
          `INSERT INTO channel_members (channel_id, user_id, role) VALUES ($1, $2, 'owner')
           ON CONFLICT DO NOTHING`,
          [ins.rows[0].id, params.bootstrap_admin_user_id]
        );
      }
    }
    const polEx = await client.query(
      `SELECT id FROM retention_policies WHERE workspace_id = $1 AND scope_type = 'workspace'`,
      [workspace.id]
    );
    if (polEx.rowCount === 0) {
      await client.query(
        `INSERT INTO retention_policies (workspace_id, name, scope_type, retain_days, action)
         VALUES ($1, 'Default 7-year retention', 'workspace', 2555, 'delete')`,
        [workspace.id]
      );
    }

    return workspace;
  });

  await audit({
    workspace_id: result.id,
    action: 'workspace.create',
    outcome: 'success',
    actor_id: params.actor_user_id ?? undefined,
    actor_email: params.actor_email ?? undefined,
    target_type: 'workspace',
    target_id: result.id,
    ip: params.actor_ip ?? null,
    details: { slug: result.slug, display_name: result.display_name }
  });

  return { ok: true, workspace: result };
}
