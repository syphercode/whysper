-- Migration 005 — pinned + saved messages.
--
-- pinned_messages: per-channel, visible to all channel members.
-- saved_messages: per-user "bookmarks", visible only to that user.

CREATE TABLE pinned_messages (
  channel_id  UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  message_id  UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  pinned_by   UUID NOT NULL REFERENCES users(id) ON DELETE SET NULL,
  pinned_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (channel_id, message_id)
);
CREATE INDEX idx_pinned_channel ON pinned_messages(channel_id);

CREATE TABLE saved_messages (
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message_id  UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  saved_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, message_id)
);
CREATE INDEX idx_saved_user ON saved_messages(user_id, saved_at DESC);
