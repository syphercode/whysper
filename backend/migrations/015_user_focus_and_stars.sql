-- 015_user_focus_and_stars.sql
-- Address two top enterprise-messaging complaints:
--   * Notification overload  -> per-user "Do Not Disturb until" timestamp.
--   * Channel sprawl         -> per-user channel starring (member-scoped).
--
-- DND is intentionally a single timestamp rather than a schedule table:
-- snooze-now is the dominant use-case and a recurring schedule can be added
-- later as a JSONB column without breaking this contract.

BEGIN;

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS dnd_until TIMESTAMPTZ;

-- "Starred for this user" — stored on the membership row. Public channels
-- the user hasn't explicitly joined can still be starred; the channels
-- service upserts a membership row in that case (mirroring notify_pref).
ALTER TABLE channel_members
  ADD COLUMN IF NOT EXISTS starred BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_channel_members_starred
  ON channel_members(user_id) WHERE starred = TRUE;

COMMIT;
