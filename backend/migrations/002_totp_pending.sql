-- Migration 002 — add totp_pending_secret for 2-step MFA enrollment flow.
-- Before this, users.totp_secret was set on `enroll` start, locking them
-- into MFA before they'd verified a code worked. Now: pending until confirmed.

ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_pending_secret TEXT;
