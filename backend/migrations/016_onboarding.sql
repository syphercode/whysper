-- 016_onboarding.sql
-- First-run onboarding flag. Default FALSE so existing users see the tour
-- once (intentional: the v2 features — snooze, starring, AI catch-me-up,
-- AI privacy chip — are new and benefit from the same orientation as a
-- brand-new user would get). Admins who don't want this can mark their
-- users opted-out by running `UPDATE users SET completed_onboarding = TRUE;`.

BEGIN;

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS completed_onboarding BOOLEAN NOT NULL DEFAULT FALSE;

COMMIT;
