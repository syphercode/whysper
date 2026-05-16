-- 012_platform_admin.sql
-- Introduce the cross-tenant 'platform.admin' permission and grant it to
-- every existing built-in 'admin' role so the workspace admins of an
-- existing deployment can immediately create new companies via the UI.
--
-- For tighter multi-tenant deployments, revoke this after applying with:
--   UPDATE roles SET permissions = permissions - 'platform.admin'
--     WHERE name = 'admin' AND workspace_id <> '<your bootstrap ws id>';

BEGIN;

UPDATE roles
   SET permissions = (
     CASE
       WHEN permissions ? 'platform.admin' THEN permissions
       ELSE permissions || '["platform.admin"]'::jsonb
     END
   )
 WHERE name = 'admin';

COMMIT;
