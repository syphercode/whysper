-- Migration 004 — E2EE key material storage.
--
-- For true E2EE the server stores only PUBLIC keys and CIPHERTEXT. No key
-- material that could decrypt message bodies is ever held server-side in
-- usable form (only per-member wrapped channel keys, each readable only by
-- that member's private key).

-- Per-user identity keypair (public half only). Algorithm + JWK opaque to server.
CREATE TABLE user_public_keys (
  user_id      UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  algorithm    TEXT NOT NULL,                 -- e.g. 'RSA-OAEP-256'
  public_jwk   JSONB NOT NULL,                -- exported JWK
  fingerprint  TEXT,                          -- sha256 of canonical jwk, for UI display
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Per (channel, member) wrapped channel key. The "wrapped_key" is the channel's
-- symmetric AES key encrypted with the member's public key — only that member
-- can unwrap it with their private key.
CREATE TABLE channel_keys (
  channel_id   UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  wrapped_key  BYTEA NOT NULL,                -- ciphertext bytes
  algorithm    TEXT NOT NULL DEFAULT 'AES-GCM-256-WRAP-RSA-OAEP',
  key_version  INT  NOT NULL DEFAULT 1,       -- bumps on channel re-key
  wrapped_by   UUID REFERENCES users(id),     -- who published this wrap
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (channel_id, user_id, key_version)
);

CREATE INDEX idx_channel_keys_user ON channel_keys(user_id);
