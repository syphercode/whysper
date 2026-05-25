import { create } from 'zustand';

export type Classification = 'PUBLIC' | 'INTERNAL' | 'CONFIDENTIAL' | 'CUI' | 'EAR' | 'ITAR' | 'SECRET';

export type Presence = 'online' | 'away' | 'dnd' | 'offline';

export interface User {
  id: string;
  workspace_id: string;
  email: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
  title: string | null;
  presence: Presence;
  clearance_level: string;
  status_emoji?: string | null;
  status_text?: string | null;
  status_expires_at?: string | null;
  /** ISO timestamp; if set and in the future, the user is in self-imposed DND. */
  dnd_until?: string | null;
  /** First-run flag — false until the user dismisses the welcome tour. */
  completed_onboarding?: boolean;
}

export interface Workspace {
  id: string;
  slug: string;
  display_name: string;
  brand_primary: string;
  brand_secondary: string;
  brand_accent: string;
  classification_default: Classification;
  product_name?: string | null;
  product_tagline?: string | null;
  logo_data_url?: string | null;
  favicon_data_url?: string | null;
  support_email?: string | null;
  footer_text?: string | null;
}

export interface Channel {
  id: string;
  slug: string;
  display_name: string;
  type: 'public' | 'private' | 'direct' | 'group_dm';
  classification: Classification;
  purpose: string | null;
  topic: string | null;
  e2ee_enabled: boolean;
  retention_days?: number | null;
  // For DM channels, the *other* member's user id (server-populated).
  peer_user_id?: string | null;
  // Optional realtime counters — populated by server / socket if available.
  unread_count?: number;
  mention_count?: number;
  notification_pref?: 'all' | 'mentions' | 'none';
  /** Per-user star — surfaces this channel in the Starred sidebar section. */
  starred?: boolean;
  /** When true, the channel is in active-incident mode — shows a big banner
   *  and the channel sidebar marks it with a siren. */
  incident_active?: boolean;
  incident_started_at?: string | null;
  incident_started_by?: string | null;
  incident_summary?: string | null;
  /** True when the current user is in this channel as a cross-workspace
   *  guest. Triggers the "Shared with you" sidebar grouping + guest pill. */
  is_guest?: boolean;
  /** Display name of the channel's host workspace — only set when this is
   *  a cross-org guest channel; null for channels in the active workspace. */
  host_workspace_name?: string | null;
}

export interface Attachment {
  id: string;
  filename: string;
  mime_type: string | null;
  size_bytes: number | null;
  classification: Classification | null;
  url: string;
  uploader_id: string;
  created_at: string;
  /** Channel-key version used to encrypt this file. Defaults to 1 for legacy uploads. */
  key_version?: number;
}

export interface ReactionSummary {
  emoji: string;
  count: number;
  user_ids: string[];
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
  metadata: any;
  created_at: string;
  files?: Attachment[];
  reactions?: ReactionSummary[];
  reply_count?: number;
  last_reply_at?: string | null;
}

export type ToastKind = 'info' | 'success' | 'warn' | 'error';
export interface Toast {
  id: number;
  kind: ToastKind;
  message: string;
}

export type RightPanel = 'none' | 'thread' | 'ai' | 'admin' | 'huddle' | 'settings' | 'files' | 'channel_details' | 'pinned' | 'saved' | 'meeting';

export type Rsvp = 'pending' | 'accepted' | 'declined' | 'tentative';

export type MainView = 'chat' | 'calendar';

export interface MeetingParticipant {
  meeting_id: string;
  user_id: string;
  rsvp: Rsvp;
  is_required: boolean;
  added_at: string;
  responded_at: string | null;
  display_name: string;
  email: string;
  avatar_url: string | null;
}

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
  participants: MeetingParticipant[];
  organizer: { id: string; display_name: string; email: string; avatar_url: string | null };
}

interface State {
  // Auth
  user: User | null;
  workspace: Workspace | null;
  /** All workspaces (companies) the signed-in user is a member of. */
  workspaces: Workspace[];
  permissions: Set<string>;

  // Channels
  channels: Channel[];
  channelsLoaded: boolean;
  activeChannelId: string | null;

  // Messages keyed by channel id
  messagesByChannel: Record<string, Message[]>;

  // User directory (for display names, avatars, mentions)
  usersById: Record<string, User>;

  // Presence
  presence: Record<string, 'online' | 'away' | 'dnd' | 'offline'>;

  // Typing indicators per channel
  typing: Record<string, { user_id: string; display_name: string; at: number }[]>;

  // UI state
  rightPanel: RightPanel;
  activeThreadParent: Message | null;
  activeHuddle: { token: string; livekit_url: string; room: string; huddle_id: string } | null;
  /** Per-channel active huddle (someone else may be in it). */
  activeHuddlesByChannel: Record<string, { huddle_id: string; room: string; started_by: string; started_at: string }>;
  /** Huddle IDs the user dismissed locally (banner hidden for this session). */
  dismissedHuddleIds: Set<string>;
  editingMessageId: string | null;
  sidebarOpen: boolean;
  /** Pin index: channel_id -> Set of pinned message ids. */
  pinnedByChannel: Record<string, Set<string>>;
  /** Personal save index: which message ids the current user has saved. */
  savedMessageIds: Set<string>;
  /** Permalink target — when set, the message list scrolls to + briefly highlights it. */
  highlightedMessageId: string | null;
  /** Profile sheet: which user's profile should be displayed (null = closed). */
  profileUserId: string | null;

  // Calendar / meetings
  mainView: MainView;
  meetings: Meeting[];
  meetingsLoaded: boolean;
  activeMeetingId: string | null;
  activeMeetingCall: { meeting_id: string; token: string; livekit_url: string; room: string; title: string } | null;

  // Toasts
  toasts: Toast[];

  // Mutators
  setAuth: (user: User, workspace: Workspace, permissions: string[], workspaces?: Workspace[]) => void;
  setWorkspaces: (workspaces: Workspace[]) => void;
  patchWorkspace: (patch: Partial<Workspace>) => void;
  clearAuth: () => void;
  setChannels: (chs: Channel[]) => void;
  setActiveChannel: (id: string | null) => void;
  appendMessage: (msg: Message) => void;
  setMessages: (channel_id: string, msgs: Message[]) => void;
  upsertMessage: (msg: Message) => void;
  replaceMessage: (channel_id: string, oldId: string, msg: Message) => void;
  removeMessage: (channel_id: string, id: string) => void;
  setEditingMessage: (id: string | null) => void;
  setSidebarOpen: (open: boolean) => void;
  applyReaction: (channel_id: string, message_id: string, emoji: string, user_id: string, op: 'add' | 'remove') => void;
  setChannelPinned: (channel_id: string, ids: string[]) => void;
  applyPin: (channel_id: string, message_id: string, op: 'add' | 'remove') => void;
  setSavedIds: (ids: string[]) => void;
  applySave: (message_id: string, op: 'add' | 'remove') => void;
  setHighlightedMessage: (id: string | null) => void;
  setProfileUser: (id: string | null) => void;
  addUser: (u: User) => void;
  setUsers: (us: User[]) => void;
  setPresence: (user_id: string, p: 'online' | 'away' | 'dnd' | 'offline') => void;
  setUserStatus: (user_id: string, status: { emoji: string | null; text: string | null; expires_at: string | null }) => void;
  patchUser: (user_id: string, patch: Partial<User>) => void;
  addTyping: (channel_id: string, user_id: string, display_name: string) => void;
  pruneTyping: () => void;
  setRightPanel: (panel: RightPanel) => void;
  setActiveThread: (m: Message | null) => void;
  setActiveHuddle: (h: State['activeHuddle']) => void;
  setChannelHuddle: (channel_id: string, info: State['activeHuddlesByChannel'][string] | null) => void;
  dismissHuddle: (huddle_id: string) => void;
  updateChannelCounts: (channel_id: string, patch: Partial<Pick<Channel, 'unread_count' | 'mention_count'>>) => void;
  patchChannel: (channel_id: string, patch: Partial<Channel>) => void;
  setChannelNotifyPref: (channel_id: string, pref: 'all' | 'mentions' | 'none') => void;
  setChannelStarred: (channel_id: string, starred: boolean) => void;
  bumpUnread: (channel_id: string, mention: boolean) => void;
  setMainView: (v: MainView) => void;
  setMeetings: (meetings: Meeting[]) => void;
  upsertMeeting: (m: Meeting) => void;
  removeMeeting: (id: string) => void;
  setActiveMeeting: (id: string | null) => void;
  setActiveMeetingCall: (call: State['activeMeetingCall']) => void;
  toast: (kind: ToastKind, message: string) => void;
  dismissToast: (id: number) => void;
}

let toastSeq = 0;

export const useStore = create<State>((set) => ({
  user: null,
  workspace: null,
  workspaces: [],
  permissions: new Set<string>(),

  channels: [],
  channelsLoaded: false,
  activeChannelId: null,

  messagesByChannel: {},
  usersById: {},
  presence: {},
  typing: {},

  rightPanel: 'none',
  activeThreadParent: null,
  activeHuddle: null,
  activeHuddlesByChannel: {},
  dismissedHuddleIds: new Set<string>(),
  editingMessageId: null,
  sidebarOpen: false,
  pinnedByChannel: {},
  savedMessageIds: new Set<string>(),
  highlightedMessageId: null,
  profileUserId: null,

  mainView: 'chat',
  meetings: [],
  meetingsLoaded: false,
  activeMeetingId: null,
  activeMeetingCall: null,

  toasts: [],

  setAuth: (user, workspace, permissions, workspaces) =>
    set((s) => ({
      user, workspace,
      permissions: new Set(permissions),
      usersById: { [user.id]: user },
      workspaces: workspaces ?? (s.workspaces.length ? s.workspaces : [workspace])
    })),
  setWorkspaces: (workspaces) => set({ workspaces }),
  patchWorkspace: (patch) => set((s) => ({
    workspace: s.workspace ? { ...s.workspace, ...patch } : s.workspace,
    workspaces: s.workspace
      ? s.workspaces.map(w => w.id === s.workspace!.id ? { ...w, ...patch } : w)
      : s.workspaces
  })),
  clearAuth: () => set({
    user: null,
    workspace: null,
    workspaces: [],
    permissions: new Set(),
    channels: [],
    channelsLoaded: false,
    activeChannelId: null,
    messagesByChannel: {},
    usersById: {},
    presence: {},
    typing: {},
    rightPanel: 'none',
    activeThreadParent: null,
    activeHuddle: null,
    activeHuddlesByChannel: {},
    dismissedHuddleIds: new Set<string>(),
    editingMessageId: null,
    sidebarOpen: false,
    pinnedByChannel: {},
    savedMessageIds: new Set<string>(),
    highlightedMessageId: null,
    profileUserId: null,
    mainView: 'chat',
    meetings: [],
    meetingsLoaded: false,
    activeMeetingId: null,
    activeMeetingCall: null
  }),

  setChannels: (chs) => set({ channels: chs, channelsLoaded: true }),
  setActiveChannel: (id) => set({ activeChannelId: id, rightPanel: 'none', activeThreadParent: null }),

  appendMessage: (msg) => set((s) => {
    const cur = s.messagesByChannel[msg.channel_id] ?? [];
    if (cur.some(m => m.id === msg.id)) return s;
    // Append to the channel list, and if it's a reply, bump the parent's reply
    // count + last_reply_at so the badge stays current without a refetch.
    let next = [...cur, msg];
    if (msg.parent_id) {
      next = next.map(m => m.id === msg.parent_id
        ? { ...m, reply_count: (m.reply_count ?? 0) + 1, last_reply_at: msg.created_at }
        : m
      );
    }
    return { messagesByChannel: { ...s.messagesByChannel, [msg.channel_id]: next } };
  }),
  setMessages: (channel_id, msgs) =>
    set((s) => ({ messagesByChannel: { ...s.messagesByChannel, [channel_id]: msgs } })),
  upsertMessage: (msg) => set((s) => {
    const cur = s.messagesByChannel[msg.channel_id] ?? [];
    const idx = cur.findIndex(m => m.id === msg.id);
    if (idx === -1) return { messagesByChannel: { ...s.messagesByChannel, [msg.channel_id]: [...cur, msg] } };
    const next = [...cur];
    next[idx] = msg;
    return { messagesByChannel: { ...s.messagesByChannel, [msg.channel_id]: next } };
  }),
  replaceMessage: (channel_id, oldId, msg) => set((s) => {
    const cur = s.messagesByChannel[channel_id] ?? [];
    const idx = cur.findIndex(m => m.id === oldId);
    if (idx === -1) {
      // Old not found — just upsert by new id.
      if (cur.some(m => m.id === msg.id)) return s;
      return { messagesByChannel: { ...s.messagesByChannel, [channel_id]: [...cur, msg] } };
    }
    // If real msg already arrived via socket, drop the temp slot.
    const dupIdx = cur.findIndex(m => m.id === msg.id);
    const next = [...cur];
    next[idx] = msg;
    if (dupIdx !== -1 && dupIdx !== idx) next.splice(dupIdx, 1);
    return { messagesByChannel: { ...s.messagesByChannel, [channel_id]: next } };
  }),
  removeMessage: (channel_id, id) => set((s) => {
    const cur = s.messagesByChannel[channel_id];
    if (!cur) return s;
    return { messagesByChannel: { ...s.messagesByChannel, [channel_id]: cur.filter(m => m.id !== id) } };
  }),
  setEditingMessage: (id) => set({ editingMessageId: id }),
  setSidebarOpen: (open) => set({ sidebarOpen: open }),
  setChannelPinned: (channel_id, ids) => set((s) => ({
    pinnedByChannel: { ...s.pinnedByChannel, [channel_id]: new Set(ids) }
  })),
  applyPin: (channel_id, message_id, op) => set((s) => {
    const cur = new Set(s.pinnedByChannel[channel_id] ?? []);
    if (op === 'add') cur.add(message_id);
    else cur.delete(message_id);
    return { pinnedByChannel: { ...s.pinnedByChannel, [channel_id]: cur } };
  }),
  setSavedIds: (ids) => set({ savedMessageIds: new Set(ids) }),
  applySave: (message_id, op) => set((s) => {
    const next = new Set(s.savedMessageIds);
    if (op === 'add') next.add(message_id);
    else next.delete(message_id);
    return { savedMessageIds: next };
  }),
  setHighlightedMessage: (id) => set({ highlightedMessageId: id }),
  setProfileUser: (id) => set({ profileUserId: id }),

  applyReaction: (channel_id, message_id, emoji, user_id, op) => set((s) => {
    const cur = s.messagesByChannel[channel_id];
    if (!cur) return s;
    const idx = cur.findIndex(m => m.id === message_id);
    if (idx === -1) return s;
    const m = cur[idx];
    const reactions = (m.reactions ?? []).map(r => ({ ...r, user_ids: [...r.user_ids] }));
    const ri = reactions.findIndex(r => r.emoji === emoji);
    if (op === 'add') {
      if (ri === -1) reactions.push({ emoji, count: 1, user_ids: [user_id] });
      else if (!reactions[ri].user_ids.includes(user_id)) {
        reactions[ri].user_ids.push(user_id);
        reactions[ri].count += 1;
      }
    } else {
      if (ri !== -1) {
        const ui = reactions[ri].user_ids.indexOf(user_id);
        if (ui !== -1) {
          reactions[ri].user_ids.splice(ui, 1);
          reactions[ri].count -= 1;
          if (reactions[ri].count <= 0) reactions.splice(ri, 1);
        }
      }
    }
    const next = cur.slice();
    next[idx] = { ...m, reactions };
    return { messagesByChannel: { ...s.messagesByChannel, [channel_id]: next } };
  }),

  addUser: (u) => set((s) => ({ usersById: { ...s.usersById, [u.id]: u } })),
  setUsers: (us) => set((s) => {
    const next = { ...s.usersById };
    for (const u of us) next[u.id] = u;
    return { usersById: next };
  }),
  setPresence: (user_id, p) => set((s) => ({ presence: { ...s.presence, [user_id]: p } })),
  patchUser: (user_id, patch) => set((s) => {
    const cur = s.usersById[user_id];
    const next = { ...s.usersById };
    if (cur) next[user_id] = { ...cur, ...patch };
    const selfPatch = s.user && s.user.id === user_id ? { user: { ...s.user, ...patch } } : {};
    return { usersById: next, ...selfPatch };
  }),
  setUserStatus: (user_id, status) => set((s) => {
    const cur = s.usersById[user_id];
    const next = { ...s.usersById };
    if (cur) {
      next[user_id] = {
        ...cur,
        status_emoji: status.emoji,
        status_text: status.text,
        status_expires_at: status.expires_at
      };
    }
    const selfUpdate = s.user && s.user.id === user_id
      ? { user: { ...s.user, status_emoji: status.emoji, status_text: status.text, status_expires_at: status.expires_at } }
      : {};
    return { usersById: next, ...selfUpdate };
  }),
  addTyping: (channel_id, user_id, display_name) => set((s) => {
    const cur = (s.typing[channel_id] ?? []).filter(t => t.user_id !== user_id);
    return { typing: { ...s.typing, [channel_id]: [...cur, { user_id, display_name, at: Date.now() }] } };
  }),
  pruneTyping: () => set((s) => {
    const cutoff = Date.now() - 4000;
    const next: typeof s.typing = {};
    for (const [k, arr] of Object.entries(s.typing)) {
      const kept = arr.filter(t => t.at > cutoff);
      if (kept.length) next[k] = kept;
    }
    return { typing: next };
  }),

  setRightPanel: (panel) => set({ rightPanel: panel }),
  setActiveThread: (m) => set({ activeThreadParent: m, rightPanel: m ? 'thread' : 'none' }),
  setActiveHuddle: (h) => set({ activeHuddle: h, rightPanel: h ? 'huddle' : 'none' }),
  setChannelHuddle: (channel_id, info) => set((s) => {
    const next = { ...s.activeHuddlesByChannel };
    if (info) next[channel_id] = info;
    else delete next[channel_id];
    return { activeHuddlesByChannel: next };
  }),
  dismissHuddle: (huddle_id) => set((s) => {
    const next = new Set(s.dismissedHuddleIds);
    next.add(huddle_id);
    return { dismissedHuddleIds: next };
  }),
  updateChannelCounts: (channel_id, patch) => set((s) => ({
    channels: s.channels.map(c => c.id === channel_id ? { ...c, ...patch } : c)
  })),
  patchChannel: (channel_id, patch) => set((s) => ({
    channels: s.channels.map(c => c.id === channel_id ? { ...c, ...patch } : c)
  })),
  setChannelNotifyPref: (channel_id, pref) => set((s) => ({
    channels: s.channels.map(c => c.id === channel_id ? { ...c, notification_pref: pref } : c)
  })),
  setChannelStarred: (channel_id, starred) => set((s) => ({
    channels: s.channels.map(c => c.id === channel_id ? { ...c, starred } : c)
  })),
  bumpUnread: (channel_id, mention) => set((s) => ({
    channels: s.channels.map(c => c.id === channel_id
      ? { ...c, unread_count: (c.unread_count ?? 0) + 1, mention_count: (c.mention_count ?? 0) + (mention ? 1 : 0) }
      : c)
  })),

  setMainView: (v) => set({ mainView: v }),
  setMeetings: (meetings) => set({ meetings, meetingsLoaded: true }),
  upsertMeeting: (m) => set((s) => {
    const idx = s.meetings.findIndex((x) => x.id === m.id);
    if (idx === -1) {
      return { meetings: [...s.meetings, m].sort((a, b) => a.starts_at.localeCompare(b.starts_at)) };
    }
    const next = s.meetings.slice();
    next[idx] = m;
    return { meetings: next };
  }),
  removeMeeting: (id) => set((s) => ({
    meetings: s.meetings.filter((m) => m.id !== id),
    activeMeetingId: s.activeMeetingId === id ? null : s.activeMeetingId
  })),
  setActiveMeeting: (id) => set((s) => ({
    activeMeetingId: id,
    rightPanel: id ? 'meeting' : (s.rightPanel === 'meeting' ? 'none' : s.rightPanel)
  })),
  setActiveMeetingCall: (call) => set({ activeMeetingCall: call }),

  toast: (kind, message) => set((s) => ({
    toasts: [...s.toasts, { id: ++toastSeq, kind, message }]
  })),
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter(t => t.id !== id) }))
}));
