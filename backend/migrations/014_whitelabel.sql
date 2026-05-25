-- 014_whitelabel.sql
-- Per-workspace whitelabeling: product name, tagline, logo, favicon, and
-- a few footer-style fields. Logo + favicon are stored as data URLs so
-- they can be served to unauthenticated clients (the login page) without
-- exposing the auth-gated /api/files/:id endpoint.

BEGIN;

ALTER TABLE workspaces
  ADD COLUMN IF NOT EXISTS product_name      TEXT,
  ADD COLUMN IF NOT EXISTS product_tagline   TEXT,
  ADD COLUMN IF NOT EXISTS logo_data_url     TEXT,
  ADD COLUMN IF NOT EXISTS favicon_data_url  TEXT,
  ADD COLUMN IF NOT EXISTS support_email     TEXT,
  ADD COLUMN IF NOT EXISTS footer_text       TEXT;

COMMIT;
