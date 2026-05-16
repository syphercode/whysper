-- Migration 008 — admin-editable DLP rules per workspace.
-- The built-in default ruleset in lib/dlp.ts still applies; workspace rules
-- are added on top.

CREATE TABLE dlp_rules (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  pattern         TEXT NOT NULL,                                    -- regex source (no slashes)
  flags           TEXT NOT NULL DEFAULT 'g',                        -- regex flags
  severity        TEXT NOT NULL CHECK (severity IN ('low','medium','high','critical')),
  classification  TEXT,                                             -- optional: bump suggested_classification
  active          BOOLEAN NOT NULL DEFAULT TRUE,
  created_by      UUID REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_dlp_rules_ws_active ON dlp_rules(workspace_id) WHERE active = TRUE;
