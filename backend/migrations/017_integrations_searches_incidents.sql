-- 017_integrations_searches_incidents.sql
-- Three small, related additions:
--   1. incoming_webhooks.kind — when set ('github'|'jira'|'grafana'), the
--      route parses the inbound JSON shape and renders a nice Markdown
--      message instead of treating the body as plain text.
--   2. saved_searches — per-user named search filters so power users don't
--      retype "messages from @alice in #ops last week" every time.
--   3. channels.incident_active + fields — turns a channel into an
--      incident command center: banner, system message, audit hook.

BEGIN;

ALTER TABLE incoming_webhooks
  ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'generic';
-- Keep the enum loose (TEXT, not a Postgres enum type) so new kinds can be
-- added in a backend release without a schema migration.

CREATE TABLE IF NOT EXISTS saved_searches (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace_id  UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  query         TEXT NOT NULL,
  channel_id    UUID REFERENCES channels(id) ON DELETE SET NULL,
  author_id     UUID REFERENCES users(id)    ON DELETE SET NULL,
  date_preset   TEXT,         -- 'any' | 'today' | 'week' | 'month' | 'custom'
  date_from     TIMESTAMPTZ,
  date_to       TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saved_searches_user
  ON saved_searches(user_id, created_at DESC);

ALTER TABLE channels
  ADD COLUMN IF NOT EXISTS incident_active     BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS incident_started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS incident_started_by UUID REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS incident_summary    TEXT;

CREATE INDEX IF NOT EXISTS idx_channels_incident
  ON channels(workspace_id) WHERE incident_active = TRUE;

COMMIT;
