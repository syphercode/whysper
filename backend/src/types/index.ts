// Domain types — kept in sync with the schema

export type Classification = 'PUBLIC' | 'INTERNAL' | 'CONFIDENTIAL' | 'CUI' | 'ITAR' | 'EAR' | 'SECRET';

export const CLASSIFICATION_ORDER: Record<Classification, number> = {
  PUBLIC: 0,
  INTERNAL: 1,
  CONFIDENTIAL: 2,
  CUI: 3,
  EAR: 4,
  ITAR: 5,
  SECRET: 6
};

export interface Workspace {
  id: string;
  slug: string;
  display_name: string;
  brand_primary: string;
  brand_secondary: string;
  brand_accent: string;
  classification_default: Classification;
  retention_default_days: number;
  created_at: string;
}

export interface User {
  id: string;
  workspace_id: string;
  email: string;
  username: string;
  display_name: string;
  clearance_level: string;
  attributes: Record<string, unknown>;
  avatar_url: string | null;
  title: string | null;
  status: 'active' | 'suspended' | 'deactivated';
  presence: 'online' | 'away' | 'dnd' | 'offline';
  created_at: string;
}

export interface Channel {
  id: string;
  workspace_id: string;
  team_id: string | null;
  slug: string;
  display_name: string;
  purpose: string | null;
  topic: string | null;
  type: 'public' | 'private' | 'direct' | 'group_dm';
  classification: Classification;
  e2ee_enabled: boolean;
  retention_days: number | null;
  archived: boolean;
  created_at: string;
}

export interface Message {
  id: string;
  channel_id: string;
  user_id: string;
  parent_id: string | null;
  body: string;
  body_html: string | null;
  classification: Classification | null;
  is_system: boolean;
  edited_at: string | null;
  deleted_at: string | null;
  legal_hold: boolean;
  metadata: Record<string, unknown>;
  created_at: string;
}

export type Rsvp = 'pending' | 'accepted' | 'declined' | 'tentative';

export interface Meeting {
  id: string;
  workspace_id: string;
  channel_id: string | null;
  organizer_id: string;
  title: string;
  description: string | null;
  location: string | null;
  starts_at: string;
  ends_at: string;
  livekit_room: string;
  recurrence_rule: string | null;
  classification: Classification | null;
  cancelled_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface MeetingParticipant {
  meeting_id: string;
  user_id: string;
  rsvp: Rsvp;
  is_required: boolean;
  added_at: string;
  responded_at: string | null;
}

export interface MeetingWithParticipants extends Meeting {
  participants: Array<MeetingParticipant & { display_name: string; email: string; avatar_url: string | null }>;
  organizer: { id: string; display_name: string; email: string; avatar_url: string | null };
}

export interface Session {
  id: string;
  user_id: string;
  expires_at: string;
}

export interface AuthContext {
  user: User;
  session: Session;
  permissions: Set<string>;
  workspace: Workspace;
}

// Built-in permission strings
export const PERMS = {
  CHANNEL_CREATE_PUBLIC: 'channel.create.public',
  CHANNEL_CREATE_PRIVATE: 'channel.create.private',
  CHANNEL_DELETE: 'channel.delete',
  CHANNEL_ARCHIVE: 'channel.archive',
  MESSAGE_DELETE_ANY: 'message.delete.any',
  MESSAGE_EDIT_ANY: 'message.edit.any',
  USER_INVITE: 'user.invite',
  USER_DEACTIVATE: 'user.deactivate',
  ROLE_ASSIGN: 'role.assign',
  WEBHOOK_CREATE: 'webhook.create',
  AUDIT_VIEW: 'audit.view',
  EDISCOVERY_RUN: 'ediscovery.run',
  RETENTION_MANAGE: 'retention.manage',
  LEGAL_HOLD_MANAGE: 'legal_hold.manage',
  CLASSIFICATION_SET: 'classification.set',
  WORKSPACE_ADMIN: 'workspace.admin',
  /** Cross-tenant: can create new workspaces (companies). */
  PLATFORM_ADMIN: 'platform.admin',
  MEETING_CREATE: 'meeting.create',
  MEETING_DELETE_ANY: 'meeting.delete.any'
} as const;
