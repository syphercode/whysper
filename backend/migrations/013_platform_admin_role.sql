-- 013_platform_admin_role.sql
-- Replace the broad-stroke "add platform.admin to every admin role" approach
-- from migration 012 with a dedicated 'platform_admin' system role per
-- workspace. Existing admin-role holders get grandfathered into the new role
-- so the same humans keep the same capability, but going forward "grant
-- platform admin to a user" is a single user_roles row, not a permission
-- field mutation that affects every other admin too.

BEGIN;

-- 1. Add a 'platform_admin' role to every workspace.
INSERT INTO roles (workspace_id, name, description, system, permissions)
SELECT id,
       'platform_admin',
       'Can create new companies (cross-tenant)',
       TRUE,
       '["platform.admin"]'::jsonb
  FROM workspaces
ON CONFLICT (workspace_id, name) DO NOTHING;

-- 2. Grandfather: every user who currently has the workspace 'admin' role
--    also gets the new 'platform_admin' role in that workspace.
INSERT INTO user_roles (user_id, role_id)
SELECT ur.user_id, p.id
  FROM user_roles ur
  JOIN roles a  ON a.id = ur.role_id AND a.name = 'admin'
  JOIN roles p  ON p.workspace_id = a.workspace_id AND p.name = 'platform_admin'
ON CONFLICT DO NOTHING;

-- 3. Strip platform.admin off the admin role so workspace admins don't
--    auto-inherit the cross-tenant power.
UPDATE roles
   SET permissions = permissions - 'platform.admin'
 WHERE name = 'admin'
   AND permissions ? 'platform.admin';

COMMIT;
