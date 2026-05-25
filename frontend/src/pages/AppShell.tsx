import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { useStore, Channel, Message, User, Workspace } from '../lib/store';
import { getSocket, disconnectSocket } from '../lib/socket';
import { ChannelSidebar } from '../components/ChannelSidebar';
import { ChannelView } from '../components/ChannelView';
import { CalendarView } from '../components/CalendarView';
import { CalendarSidebar } from '../components/CalendarSidebar';
import { NewMeetingModal } from '../components/NewMeetingModal';
import { RightPanel } from '../components/RightPanel';
import { nextHalfHourSlot } from '../lib/calendarTime';
import type { Meeting } from '../lib/store';
import { SearchBar } from '../components/SearchBar';
import { TopBar } from '../components/TopBar';
import { Toaster } from '../components/Toaster';
import { ShortcutsHelp } from '../components/ShortcutsHelp';
import { ProfileSheet } from '../components/ProfileSheet';
import { fireDesktop, playDing } from '../lib/notifications';
import { syncDndFromServer } from '../lib/dnd';
import { bootstrapIdentity, decryptFromChannel, ensureChannelKey, peekBootstrap } from '../lib/e2ee';
import { RestorePassphraseModal } from '../components/RestorePassphraseModal';
import { OnboardingTour } from '../components/OnboardingTour';
import { usePermalink } from '../lib/usePermalink';
import { applyBrandColor } from '../lib/brandColors';

export function AppShell() {
  const navigate = useNavigate();
  const user = useStore(s => s.user);
  const workspace = useStore(s => s.workspace);
  const setAuth = useStore(s => s.setAuth);
  const setChannels = useStore(s => s.setChannels);
  const setActiveChannel = useStore(s => s.setActiveChannel);
  const setUsers = useStore(s => s.setUsers);
  const appendMessage = useStore(s => s.appendMessage);
  const upsertMessage = useStore(s => s.upsertMessage);
  const setPresence = useStore(s => s.setPresence);
  const setUserStatus = useStore(s => s.setUserStatus);
  const addTyping = useStore(s => s.addTyping);
  const pruneTyping = useStore(s => s.pruneTyping);
  const setChannelHuddle = useStore(s => s.setChannelHuddle);
  const patchChannel = useStore(s => s.patchChannel);
  const applyPin = useStore(s => s.applyPin);
  const setSavedIds = useStore(s => s.setSavedIds);
  const updateChannelCounts = useStore(s => s.updateChannelCounts);
  const setChannelNotifyPrefStore = useStore(s => s.setChannelNotifyPref);
  const bumpUnread = useStore(s => s.bumpUnread);
  const toast = useStore(s => s.toast);
  const clearAuth = useStore(s => s.clearAuth);
  const mainView = useStore(s => s.mainView);
  const upsertMeeting = useStore(s => s.upsertMeeting);
  const removeMeeting = useStore(s => s.removeMeeting);
  const setActiveMeeting = useStore(s => s.setActiveMeeting);
  const setMainView = useStore(s => s.setMainView);

  const [quickCreateOpen, setQuickCreateOpen] = useState(false);

  // Ensure E2EE identity (keypair + published public key) exists for this user.
  // If a server-side wrapped bundle exists but no local key, prompt to restore
  // via passphrase before generating a fresh keypair (which would lock the user
  // out of their old encrypted history from this browser).
  const [restorePromptOpen, setRestorePromptOpen] = useState(false);
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    peekBootstrap(user.id).then(peek => {
      if (cancelled) return;
      if (peek.hasLocal) return;
      if (peek.hasServerBundle) {
        setRestorePromptOpen(true);
      } else {
        bootstrapIdentity(user.id).catch(err => console.warn('E2EE bootstrap failed', err));
      }
    }).catch(err => {
      console.warn('peekBootstrap failed', err);
      bootstrapIdentity(user.id).catch(() => {});
    });
    return () => { cancelled = true; };
  }, [user]);

  // Hydrate auth from server if we have a token but no user
  useEffect(() => {
    if (user) return;
    api<{ user: User; workspace: Workspace; workspaces: Workspace[]; permissions: string[] }>('/api/auth/me')
      .then(async (me) => {
        const { setActiveWorkspaceId } = await import('../lib/api');
        setActiveWorkspaceId(me.workspace.id);
        setAuth(me.user, me.workspace, me.permissions, me.workspaces);
        syncDndFromServer(me.user.dnd_until ?? null);
      })
      .catch(() => { clearAuth(); navigate('/login'); });
  }, [user, setAuth, clearAuth, navigate]);

  // Load channels once authenticated, set first channel active
  useEffect(() => {
    if (!user) return;
    api<{ channels: Channel[] }>('/api/channels').then(r => {
      setChannels(r.channels);
      if (r.channels.length > 0) setActiveChannel(r.channels[0].id);
    });
    // Load user directory so message authors render with display names.
    api<{ users: User[] }>('/api/users')
      .then(r => setUsers(r.users))
      .catch(() => {/* directory unavailable; fall back to ids */});
    // Hydrate the personal saved-message set so the ⭐ shows on already-saved messages.
    api<{ ids: string[] }>('/api/me/saved/ids')
      .then(r => setSavedIds(r.ids))
      .catch(() => { /* non-fatal */ });
  }, [user, setChannels, setActiveChannel, setUsers, setSavedIds]);

  // Socket lifecycle — pass handler refs to off() so we only remove ours.
  useEffect(() => {
    if (!user) return;
    const socket = getSocket();
    const onMessageNew = async (msg: Message) => {
      const state = useStore.getState();
      const channel = state.channels.find(c => c.id === msg.channel_id);
      // If this channel is E2EE, the server-provided body is ciphertext —
      // decrypt before storing so the renderer can show plaintext.
      // System messages (e.g. "encryption enabled") stay plaintext.
      if (channel?.e2ee_enabled && state.user && msg.body && !msg.is_system) {
        const encV = Number((msg.metadata as any)?.enc_v ?? 1);
        try {
          const plain = await decryptFromChannel(msg.channel_id, state.user.id, msg.body, encV);
          msg = { ...msg, body: plain ?? '[unable to decrypt]' };
        } catch {
          msg = { ...msg, body: '[unable to decrypt]' };
        }
      }
      appendMessage(msg);
      if (msg.user_id !== state.user?.id && msg.channel_id !== state.activeChannelId) {
        bumpUnread(msg.channel_id, false);
      }
    };
    const onMessageUpdated = (msg: Message) => upsertMessage(msg);
    const onPresence = ({ user_id, presence }: { user_id: string; presence: User['presence'] }) =>
      setPresence(user_id, presence);
    const onTyping = ({ channel_id, user_id, display_name }: { channel_id: string; user_id: string; display_name: string }) =>
      addTyping(channel_id, user_id, display_name);
    const onChannelRead = (p: { channel_id: string; unread_count: number; mention_count: number }) => {
      updateChannelCounts(p.channel_id, { unread_count: p.unread_count, mention_count: p.mention_count });
    };
    const onChannelNotifyPref = (p: { channel_id: string; preference: 'all' | 'mentions' | 'none' }) => {
      setChannelNotifyPrefStore(p.channel_id, p.preference);
    };
    const onChannelStar = (p: { channel_id: string; starred: boolean }) => {
      useStore.getState().setChannelStarred(p.channel_id, p.starred);
    };
    const onChannelIncident = (p: {
      channel_id: string;
      incident_active: boolean;
      incident_started_at: string | null;
      incident_started_by: string | null;
      incident_summary: string | null;
    }) => {
      patchChannel(p.channel_id, {
        incident_active: p.incident_active,
        incident_started_at: p.incident_started_at,
        incident_started_by: p.incident_started_by,
        incident_summary: p.incident_summary
      });
    };
    const onMentionNew = (p: { channel_id: string; author_id: string; author_name: string; snippet: string }) => {
      const state = useStore.getState();
      const channel = state.channels.find(c => c.id === p.channel_id);
      // Honor the user's stored notify pref. 'none' means we shouldn't even chime; 'mentions' / 'all' do.
      if (channel?.notification_pref === 'none') return;
      // Always bump the mention badge regardless of focus
      bumpUnread(p.channel_id, true);
      // Only chime / popup if we're not actively reading this channel
      const isActiveAndVisible = state.activeChannelId === p.channel_id && document.visibilityState === 'visible';
      if (isActiveAndVisible) return;

      const channelLabel = channel?.display_name ?? 'channel';
      playDing();
      toast('info', `@${p.author_name} mentioned you in #${channelLabel}: ${p.snippet}`);
      fireDesktop({
        title: `${p.author_name} in #${channelLabel}`,
        body: p.snippet,
        tag: `mention-${p.channel_id}`,
        onClick: () => {
          useStore.getState().setActiveChannel(p.channel_id);
        }
      });
    };

    const onHuddleStarted = (h: { channel_id: string; huddle_id: string; room: string; started_by: string; started_at: string }) => {
      setChannelHuddle(h.channel_id, {
        huddle_id: h.huddle_id, room: h.room, started_by: h.started_by, started_at: h.started_at
      });
    };
    const onHuddleEnded = (h: { channel_id: string }) => {
      setChannelHuddle(h.channel_id, null);
    };

    socket.on('message:new', onMessageNew);
    socket.on('message:updated', onMessageUpdated);
    socket.on('presence', onPresence);
    socket.on('typing', onTyping);
    socket.on('huddle:started', onHuddleStarted);
    socket.on('huddle:ended', onHuddleEnded);
    socket.on('channel:read', onChannelRead);
    socket.on('channel:notify_pref', onChannelNotifyPref);
    socket.on('channel:star', onChannelStar);
    socket.on('channel:incident', onChannelIncident);
    socket.on('mention:new', onMentionNew);
    const onUserStatus = (p: { user_id: string; status_emoji: string | null; status_text: string | null; status_expires_at: string | null }) => {
      setUserStatus(p.user_id, { emoji: p.status_emoji, text: p.status_text, expires_at: p.status_expires_at });
    };
    socket.on('user:status', onUserStatus);
    const onChannelUpdated = (p: { id: string; e2ee_enabled?: boolean }) => {
      // Apply the partial. If the channel just flipped to E2EE, fetch the wrapped
      // key in the background so the next message decryption succeeds.
      patchChannel(p.id, p);
      const state = useStore.getState();
      if (p.e2ee_enabled && state.user) {
        ensureChannelKey(p.id, state.user.id).catch(() => { /* no-op */ });
      }
    };
    socket.on('channel:updated', onChannelUpdated);
    const onReactionAdded = (p: { channel_id: string; message_id: string; emoji: string; user_id: string }) => {
      useStore.getState().applyReaction(p.channel_id, p.message_id, p.emoji, p.user_id, 'add');
    };
    const onReactionRemoved = (p: { channel_id: string; message_id: string; emoji: string; user_id: string }) => {
      useStore.getState().applyReaction(p.channel_id, p.message_id, p.emoji, p.user_id, 'remove');
    };
    socket.on('reaction:added', onReactionAdded);
    socket.on('reaction:removed', onReactionRemoved);
    const onPinAdded = (p: { channel_id: string; message_id: string }) => {
      applyPin(p.channel_id, p.message_id, 'add');
    };
    const onPinRemoved = (p: { channel_id: string; message_id: string }) => {
      applyPin(p.channel_id, p.message_id, 'remove');
    };
    socket.on('pin:added', onPinAdded);
    socket.on('pin:removed', onPinRemoved);
    const onChannelRekey = (p: { channel_id: string; key_version: number }) => {
      // Refresh our wrap for the latest version so subsequent encrypt/decrypt succeeds.
      const state = useStore.getState();
      if (state.user) ensureChannelKey(p.channel_id, state.user.id).catch(() => { /* not a member or no key */ });
    };
    socket.on('channel:rekey', onChannelRekey);

    const onMeetingCreated = (p: { meeting: Meeting }) => {
      upsertMeeting(p.meeting);
      if (p.meeting.organizer_id !== user.id) {
        toast('info', `New meeting: ${p.meeting.title}`);
      }
    };
    const onMeetingUpdated = (p: { meeting: Meeting }) => upsertMeeting(p.meeting);
    const onMeetingCancelled = (p: { meeting_id: string }) => removeMeeting(p.meeting_id);
    const onMeetingReminder = (p: { meeting_id: string; title: string; starts_at: string }) => {
      playDing();
      toast('info', `${p.title} is starting`);
      fireDesktop({
        title: 'Meeting reminder',
        body: p.title,
        tag: `meeting-${p.meeting_id}`,
        onClick: () => {
          useStore.getState().setMainView('calendar');
          useStore.getState().setActiveMeeting(p.meeting_id);
        }
      });
    };
    socket.on('meeting:created', onMeetingCreated);
    socket.on('meeting:updated', onMeetingUpdated);
    socket.on('meeting:cancelled', onMeetingCancelled);
    socket.on('meeting:reminder', onMeetingReminder);

    const interval = setInterval(pruneTyping, 1500);

    return () => {
      clearInterval(interval);
      socket.off('message:new', onMessageNew);
      socket.off('message:updated', onMessageUpdated);
      socket.off('presence', onPresence);
      socket.off('typing', onTyping);
      socket.off('huddle:started', onHuddleStarted);
      socket.off('huddle:ended', onHuddleEnded);
      socket.off('channel:read', onChannelRead);
      socket.off('channel:notify_pref', onChannelNotifyPref);
      socket.off('channel:star', onChannelStar);
      socket.off('channel:incident', onChannelIncident);
      socket.off('mention:new', onMentionNew);
      socket.off('user:status', onUserStatus);
      socket.off('channel:updated', onChannelUpdated);
      socket.off('reaction:added', onReactionAdded);
      socket.off('reaction:removed', onReactionRemoved);
      socket.off('pin:added', onPinAdded);
      socket.off('pin:removed', onPinRemoved);
      socket.off('channel:rekey', onChannelRekey);
      socket.off('meeting:created', onMeetingCreated);
      socket.off('meeting:updated', onMeetingUpdated);
      socket.off('meeting:cancelled', onMeetingCancelled);
      socket.off('meeting:reminder', onMeetingReminder);
    };
  }, [user, appendMessage, upsertMessage, setPresence, setUserStatus, addTyping, pruneTyping, setChannelHuddle, updateChannelCounts, setChannelNotifyPrefStore, bumpUnread, patchChannel, applyPin, toast, upsertMeeting, removeMeeting]);

  // Cleanup on unmount
  useEffect(() => () => disconnectSocket(), []);

  // Hash-based permalink: #c/<channelId>/m/<messageId> jumps + highlights.
  usePermalink();

  // Apply the workspace brand color whenever the workspace loads or changes.
  useEffect(() => {
    applyBrandColor(workspace?.brand_primary ?? null);
  }, [workspace?.brand_primary]);

  // Secure-mode CSS class on <html> when the active channel is E2EE.
  const activeChannelId = useStore(s => s.activeChannelId);
  const activeE2EE = useStore(s => s.channels.find(c => c.id === s.activeChannelId)?.e2ee_enabled);
  useEffect(() => {
    document.documentElement.classList.toggle('secure-mode', !!activeE2EE);
    return () => document.documentElement.classList.remove('secure-mode');
  }, [activeChannelId, activeE2EE]);

  // Global keyboard: Alt+↑/↓ to switch channels (ignores when typing in inputs)
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      const state = useStore.getState();
      const chs = state.channels;
      if (chs.length === 0) return;
      const idx = chs.findIndex(c => c.id === state.activeChannelId);
      const next = e.key === 'ArrowDown'
        ? chs[(idx + 1) % chs.length]
        : chs[(idx - 1 + chs.length) % chs.length];
      e.preventDefault();
      state.setActiveChannel(next.id);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!user || !workspace) {
    return (
      <div className="h-screen flex items-center justify-center bg-sj-ink">
        <div className="flex flex-col items-center gap-3 text-sj-muted">
          <div className="w-10 h-10 rounded-md bg-sj-crimson flex items-center justify-center font-display font-bold text-lg animate-pulseDot">S</div>
          <div className="text-sm">Loading your workspace…</div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen flex flex-col bg-sj-ink">
      <TopBar />
      <div className="flex-1 flex overflow-hidden">
        {mainView === 'calendar' ? (
          <>
            <CalendarSidebar onNew={() => setQuickCreateOpen(true)} />
            <CalendarView />
          </>
        ) : (
          <>
            <ChannelSidebar />
            <ChannelView />
          </>
        )}
        <RightPanel />
      </div>
      {quickCreateOpen && (
        <NewMeetingModal
          initial={nextHalfHourSlot()}
          onClose={() => setQuickCreateOpen(false)}
        />
      )}
      <SearchBar />
      <ShortcutsHelp />
      <ProfileSheet />
      {user && (
        <RestorePassphraseModal
          open={restorePromptOpen}
          userId={user.id}
          onDone={() => setRestorePromptOpen(false)}
        />
      )}
      <OnboardingTour />
      <Toaster />
    </div>
  );
}
