-- Migration 007 — encrypted private-key bundles for multi-device sync.
--
-- The bundle is the user's RSA private key, exported as PKCS8 and then
-- encrypted client-side with a key derived from a user-chosen passphrase
-- (PBKDF2-SHA256). The server stores ONLY:
--   - the ciphertext blob (wrapped_private_key)
--   - the KDF parameters needed to re-derive the same wrap key on another
--     device (algorithm, salt, iterations)
-- The server NEVER sees the passphrase or the plaintext private key.

CREATE TABLE user_key_bundles (
  user_id              UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  algorithm            TEXT NOT NULL,                     -- e.g. 'PBKDF2-SHA256+AES-GCM-256'
  kdf_salt             BYTEA NOT NULL,
  kdf_iterations       INT  NOT NULL,
  wrapped_private_key  BYTEA NOT NULL,
  /* The IV used by the AES-GCM wrap. 12 bytes. */
  wrap_iv              BYTEA NOT NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
