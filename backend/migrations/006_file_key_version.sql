-- Migration 006 — track which channel-key version was used to encrypt each
-- E2EE attachment so re-keys don't break old files.
-- Existing rows default to version 1 (channel_keys default).

ALTER TABLE files ADD COLUMN IF NOT EXISTS key_version INT NOT NULL DEFAULT 1;
