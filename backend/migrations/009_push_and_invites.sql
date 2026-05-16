-- Migration 009 — Web Push subscriptions + user invitations.

CREATE TABLE push_subscriptions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint        TEXT NOT NULL,
  p256dh          TEXT NOT NULL,
  auth            TEXT NOT NULL,
  user_agent      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, endpoint)
);
CREATE INDEX idx_push_subs_user ON push_subscriptions(user_id);

CREATE TABLE invitations (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id   UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  email          CITEXT NOT NULL,
  token_hash     TEXT NOT NULL UNIQUE,    -- sha256 of the actual token (sent in URL)
  role           TEXT NOT NULL DEFAULT 'member',
  invited_by     UUID REFERENCES users(id) ON DELETE SET NULL,
  accepted_by    UUID REFERENCES users(id),
  accepted_at    TIMESTAMPTZ,
  expires_at     TIMESTAMPTZ NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, email, accepted_at)
);
CREATE INDEX idx_invitations_workspace ON invitations(workspace_id);
