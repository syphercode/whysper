-- SyberChat — Initial schema
-- PostgreSQL 14+
-- Run with: psql -U syberchat -d syberchat -f 001_initial_schema.sql

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm;       -- fuzzy / substring search
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS citext;        -- case-insensitive text for emails/slugs

-- ============================================================================
-- WORKSPACES & TEAMS
-- ============================================================================

CREATE TABLE workspaces (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug            CITEXT UNIQUE NOT NULL,        -- e.g. 'syberjet'
  display_name    TEXT NOT NULL,
  brand_primary   TEXT DEFAULT '#E31F26',        -- SyberJet crimson
  brand_secondary TEXT DEFAULT '#1a1a1a',
  brand_accent    TEXT DEFAULT '#8a8a8a',
  classification_default TEXT DEFAULT 'INTERNAL',-- INTERNAL | CONFIDENTIAL | CUI | ITAR | EAR
  retention_default_days INT DEFAULT 2555,       -- ~7 years
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE teams (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  slug            CITEXT NOT NULL,
  display_name    TEXT NOT NULL,
  description     TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, slug)
);

-- ============================================================================
-- USERS, AUTH, ROLES
-- ============================================================================

CREATE TABLE users (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  email           CITEXT NOT NULL,
  username        CITEXT NOT NULL,
  display_name    TEXT NOT NULL,
  password_hash   TEXT,                          -- bcrypt; NULL if SSO-only
  totp_secret     TEXT,                          -- encrypted; NULL until MFA enrolled
  webauthn_creds  JSONB DEFAULT '[]'::jsonb,     -- FIDO2 credentials
  clearance_level TEXT DEFAULT 'STANDARD',       -- STANDARD | ELEVATED | SECRET (free-form per org)
  attributes      JSONB DEFAULT '{}'::jsonb,     -- ABAC attributes (citizenship, programs, etc.)
  avatar_url      TEXT,
  title           TEXT,
  status          TEXT DEFAULT 'active',         -- active | suspended | deactivated
  presence        TEXT DEFAULT 'offline',        -- online | away | dnd | offline
  presence_at     TIMESTAMPTZ DEFAULT now(),
  last_login_at   TIMESTAMPTZ,
  sso_subject     TEXT,                          -- SAML NameID or OIDC sub
  sso_provider    TEXT,                          -- 'saml' | 'oidc' | NULL
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, email),
  UNIQUE (workspace_id, username)
);

CREATE INDEX idx_users_workspace ON users(workspace_id) WHERE status = 'active';
CREATE INDEX idx_users_sso ON users(sso_provider, sso_subject) WHERE sso_subject IS NOT NULL;

CREATE TABLE sessions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash      TEXT NOT NULL UNIQUE,          -- SHA-256 of bearer token
  ip              INET,
  user_agent      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at      TIMESTAMPTZ NOT NULL,
  revoked_at      TIMESTAMPTZ
);

CREATE INDEX idx_sessions_token ON sessions(token_hash);
CREATE INDEX idx_sessions_user ON sessions(user_id);

-- Roles & permissions (RBAC + ABAC hooks)
CREATE TABLE roles (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name            TEXT NOT NULL,                 -- e.g. 'admin', 'compliance', 'member'
  description     TEXT,
  system          BOOLEAN DEFAULT FALSE,         -- built-in vs custom
  permissions     JSONB NOT NULL DEFAULT '[]'::jsonb, -- ['channel.create','message.delete.any',...]
  abac_policy     JSONB DEFAULT '{}'::jsonb,     -- e.g. {"requires_clearance":["SECRET"]}
  UNIQUE (workspace_id, name)
);

CREATE TABLE user_roles (
  user_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id  UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  assigned_by UUID REFERENCES users(id),
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, role_id)
);

-- ============================================================================
-- CHANNELS & MEMBERSHIP
-- ============================================================================

CREATE TABLE channels (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  team_id         UUID REFERENCES teams(id) ON DELETE SET NULL,
  slug            CITEXT NOT NULL,
  display_name    TEXT NOT NULL,
  purpose         TEXT,
  topic           TEXT,
  type            TEXT NOT NULL,                 -- public | private | direct | group_dm
  classification  TEXT NOT NULL DEFAULT 'INTERNAL', -- inherits workspace default unless overridden
  e2ee_enabled    BOOLEAN DEFAULT FALSE,         -- end-to-end encryption flag
  retention_days  INT,                            -- NULL = use workspace default
  archived        BOOLEAN DEFAULT FALSE,
  created_by      UUID REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, slug)
);

CREATE INDEX idx_channels_workspace ON channels(workspace_id) WHERE archived = FALSE;
CREATE INDEX idx_channels_classification ON channels(classification);

CREATE TABLE channel_members (
  channel_id      UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role            TEXT DEFAULT 'member',         -- member | manager | owner
  notification_pref TEXT DEFAULT 'all',          -- all | mentions | none
  last_read_message_id UUID,
  last_read_at    TIMESTAMPTZ,
  joined_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (channel_id, user_id)
);

CREATE INDEX idx_channel_members_user ON channel_members(user_id);

-- ============================================================================
-- MESSAGES & THREADS
-- ============================================================================

CREATE TABLE messages (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id      UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  user_id         UUID NOT NULL REFERENCES users(id),
  parent_id       UUID REFERENCES messages(id) ON DELETE CASCADE,  -- thread root
  body            TEXT NOT NULL,                  -- markdown source
  body_html       TEXT,                           -- pre-rendered sanitized HTML
  classification  TEXT,                           -- override channel default
  is_system       BOOLEAN DEFAULT FALSE,          -- joins/leaves/bot messages
  edited_at       TIMESTAMPTZ,
  deleted_at      TIMESTAMPTZ,                    -- soft delete; hard purge via retention worker
  legal_hold      BOOLEAN DEFAULT FALSE,          -- exempt from retention
  metadata        JSONB DEFAULT '{}'::jsonb,      -- attachments, bot data, etc.
  search_tsv      TSVECTOR,                       -- full-text search
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_messages_channel_created ON messages(channel_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX idx_messages_parent ON messages(parent_id) WHERE parent_id IS NOT NULL;
CREATE INDEX idx_messages_user ON messages(user_id);
CREATE INDEX idx_messages_tsv ON messages USING GIN(search_tsv);
CREATE INDEX idx_messages_body_trgm ON messages USING GIN(body gin_trgm_ops);

-- Trigger to maintain tsvector
CREATE OR REPLACE FUNCTION messages_tsv_update() RETURNS trigger AS $$
BEGIN
  NEW.search_tsv := to_tsvector('english', COALESCE(NEW.body,''));
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_messages_tsv
BEFORE INSERT OR UPDATE OF body ON messages
FOR EACH ROW EXECUTE FUNCTION messages_tsv_update();

CREATE TABLE message_reactions (
  message_id  UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji       TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, user_id, emoji)
);

CREATE TABLE message_mentions (
  message_id  UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (message_id, user_id)
);

-- ============================================================================
-- FILES
-- ============================================================================

CREATE TABLE files (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  uploader_id     UUID NOT NULL REFERENCES users(id),
  channel_id      UUID REFERENCES channels(id) ON DELETE SET NULL,
  message_id      UUID REFERENCES messages(id) ON DELETE SET NULL,
  filename        TEXT NOT NULL,
  mime_type       TEXT,
  size_bytes      BIGINT,
  storage_key     TEXT NOT NULL,                  -- path on disk / S3 key
  sha256          TEXT,
  classification  TEXT,                            -- inherits message default
  dlp_status      TEXT DEFAULT 'pending',          -- pending | clean | flagged | quarantined
  dlp_findings    JSONB,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_files_message ON files(message_id);
CREATE INDEX idx_files_channel ON files(channel_id);

-- ============================================================================
-- AUDIT LOG (tamper-evident chain)
-- ============================================================================

CREATE TABLE audit_log (
  id              BIGSERIAL PRIMARY KEY,
  workspace_id    UUID NOT NULL,
  actor_id        UUID,
  actor_email     TEXT,
  ip              INET,
  action          TEXT NOT NULL,                  -- 'user.login', 'channel.create', etc.
  target_type     TEXT,
  target_id       TEXT,
  outcome         TEXT NOT NULL,                  -- 'success' | 'denied' | 'error'
  details         JSONB,
  prev_hash       TEXT,                            -- chain hash of previous row
  row_hash        TEXT NOT NULL,                   -- SHA-256(prev_hash || canonical(row))
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_audit_workspace_time ON audit_log(workspace_id, created_at DESC);
CREATE INDEX idx_audit_actor ON audit_log(actor_id);
CREATE INDEX idx_audit_action ON audit_log(action);

-- ============================================================================
-- INTEGRATIONS: WEBHOOKS, SLASH COMMANDS, BOTS
-- ============================================================================

CREATE TABLE bots (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  description     TEXT,
  avatar_url      TEXT,
  api_token_hash  TEXT NOT NULL UNIQUE,
  scopes          JSONB DEFAULT '[]'::jsonb,
  created_by      UUID REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE incoming_webhooks (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  channel_id      UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  token           TEXT NOT NULL UNIQUE,            -- random URL component
  created_by      UUID REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE outgoing_webhooks (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  channel_id      UUID REFERENCES channels(id) ON DELETE CASCADE,
  url             TEXT NOT NULL,
  events          JSONB NOT NULL DEFAULT '[]'::jsonb, -- ['message.created','channel.created']
  secret          TEXT NOT NULL,                    -- HMAC signing
  active          BOOLEAN DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE slash_commands (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  trigger         TEXT NOT NULL,                   -- 'deploy' for /deploy
  description     TEXT,
  url             TEXT NOT NULL,
  method          TEXT DEFAULT 'POST',
  secret          TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, trigger)
);

-- ============================================================================
-- RETENTION, LEGAL HOLD, eDISCOVERY
-- ============================================================================

CREATE TABLE retention_policies (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  scope_type      TEXT NOT NULL,                   -- 'workspace' | 'channel' | 'classification'
  scope_value     TEXT,                             -- channel_id or classification label
  retain_days     INT NOT NULL,
  action          TEXT NOT NULL DEFAULT 'delete',   -- 'delete' | 'archive'
  active          BOOLEAN DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE legal_holds (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  case_name       TEXT NOT NULL,
  description     TEXT,
  custodian_user_ids UUID[] DEFAULT '{}',
  channel_ids     UUID[] DEFAULT '{}',
  date_from       TIMESTAMPTZ,
  date_to         TIMESTAMPTZ,
  active          BOOLEAN DEFAULT TRUE,
  created_by      UUID REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE ediscovery_exports (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  requested_by    UUID REFERENCES users(id),
  query           JSONB NOT NULL,                   -- {custodians, channels, date_range, keywords}
  format          TEXT NOT NULL DEFAULT 'json',     -- json | edrm_xml | mbox
  status          TEXT NOT NULL DEFAULT 'queued',   -- queued | running | complete | failed
  output_path     TEXT,
  message_count   INT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at    TIMESTAMPTZ
);

-- ============================================================================
-- HUDDLES / MEETINGS (real-time voice/video session metadata)
-- ============================================================================

CREATE TABLE huddles (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id      UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  started_by      UUID NOT NULL REFERENCES users(id),
  livekit_room    TEXT NOT NULL,                    -- LiveKit / Jitsi room name
  title           TEXT,
  recording_url   TEXT,
  transcript      TEXT,
  ai_summary      TEXT,
  ai_action_items JSONB,
  started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at        TIMESTAMPTZ
);

CREATE INDEX idx_huddles_channel ON huddles(channel_id);

-- ============================================================================
-- AI INTERACTIONS (audit trail of AI assistant usage)
-- ============================================================================

CREATE TABLE ai_interactions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id),
  workspace_id    UUID NOT NULL REFERENCES workspaces(id),
  feature         TEXT NOT NULL,                    -- 'summarize' | 'smart_search' | 'draft' | 'chat'
  prompt          TEXT,
  response        TEXT,
  context_refs    JSONB,                             -- ids of messages used as context
  classification_max TEXT,                            -- highest classification in context
  tokens_in       INT,
  tokens_out      INT,
  model           TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_ai_interactions_user ON ai_interactions(user_id, created_at DESC);

-- ============================================================================
-- SEED: built-in roles
-- ============================================================================

-- Note: workspace-scoped seed rows are inserted by app at workspace creation.

COMMIT;
