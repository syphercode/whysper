-- Migration 003 — user custom status (emoji + text + optional expiry).
-- Layered on top of the existing presence column (online/away/dnd/offline).
-- status_expires_at is enforced lazily at read time so we don't need a worker.

ALTER TABLE users ADD COLUMN IF NOT EXISTS status_emoji      TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS status_text       TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS status_expires_at TIMESTAMPTZ;
