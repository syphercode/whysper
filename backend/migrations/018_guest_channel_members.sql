-- 018_guest_channel_members.sql
-- Cross-org guest channels: a user from workspace A can be explicitly added
-- as a member of a channel in workspace B without becoming a member of
-- workspace B as a whole. The is_guest flag lets the UI group these in a
-- "Shared with you" section and makes audit queries trivially filterable.
--
-- Backfill semantics: any existing channel_member whose home workspace
-- doesn't match the channel's workspace is retro-flagged as a guest. This
-- shouldn't return any rows in current deployments (the feature didn't
-- exist) but the backfill keeps the invariant honest.

BEGIN;

ALTER TABLE channel_members
  ADD COLUMN IF NOT EXISTS is_guest BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE channel_members cm
   SET is_guest = TRUE
  FROM users u, channels c
 WHERE cm.user_id = u.id
   AND cm.channel_id = c.id
   AND u.workspace_id <> c.workspace_id
   AND cm.is_guest = FALSE;

CREATE INDEX IF NOT EXISTS idx_channel_members_guest
  ON channel_members(user_id) WHERE is_guest = TRUE;

COMMIT;
