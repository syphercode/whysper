-- 011_user_workspaces.sql
-- Many-to-many membership between users and workspaces so one user can
-- belong to (and switch between) multiple companies.
--
-- We keep users.workspace_id as the user's "home" workspace — used as the
-- default when a request doesn't specify X-Workspace-Id, and as the
-- workspace whose admin can manage that user's identity.

BEGIN;

CREATE TABLE user_workspaces (
  user_id      UUID NOT NULL REFERENCES users(id)      ON DELETE CASCADE,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  joined_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, workspace_id)
);

CREATE INDEX idx_user_workspaces_workspace ON user_workspaces(workspace_id);
CREATE INDEX idx_user_workspaces_user      ON user_workspaces(user_id);

-- Seed memberships from each user's existing home workspace.
INSERT INTO user_workspaces (user_id, workspace_id, joined_at)
SELECT id, workspace_id, COALESCE(created_at, now())
FROM users
ON CONFLICT DO NOTHING;

COMMIT;
