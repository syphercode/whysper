-- Migration 010 — Scheduled meetings (calendar) with LiveKit video conferencing.

CREATE TABLE meetings (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id    UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  channel_id      UUID REFERENCES channels(id) ON DELETE SET NULL,
  organizer_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title           TEXT NOT NULL,
  description     TEXT,
  location        TEXT,                              -- optional free-form (e.g. "Phoenix HQ — Conf 3")
  starts_at       TIMESTAMPTZ NOT NULL,
  ends_at         TIMESTAMPTZ NOT NULL,
  livekit_room    TEXT NOT NULL,                     -- room name used when joining the call
  recurrence_rule TEXT,                              -- RFC 5545 RRULE; NULL for single events
  classification  TEXT,                              -- inherits workspace_default if NULL
  cancelled_at    TIMESTAMPTZ,
  reminder_sent_at TIMESTAMPTZ,                      -- bookkeeping for the reminder worker
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at)
);
CREATE INDEX idx_meetings_workspace_start ON meetings(workspace_id, starts_at);
CREATE INDEX idx_meetings_organizer ON meetings(organizer_id);
CREATE INDEX idx_meetings_channel ON meetings(channel_id) WHERE channel_id IS NOT NULL;
CREATE INDEX idx_meetings_upcoming ON meetings(starts_at)
  WHERE cancelled_at IS NULL AND reminder_sent_at IS NULL;

CREATE TABLE meeting_participants (
  meeting_id      UUID NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rsvp            TEXT NOT NULL DEFAULT 'pending',   -- pending | accepted | declined | tentative
  is_required     BOOLEAN NOT NULL DEFAULT TRUE,
  added_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  responded_at    TIMESTAMPTZ,
  PRIMARY KEY (meeting_id, user_id)
);
CREATE INDEX idx_meeting_participants_user ON meeting_participants(user_id);
