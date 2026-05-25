import { useEffect, useRef, useState } from 'react';
import { useStore } from '../lib/store';
import { api } from '../lib/api';
import { getSocket } from '../lib/socket';
import { ClassificationBanner } from './ClassificationBanner';
import { MessageList } from './MessageList';
import { MessageComposer } from './MessageComposer';
import { Phone, Bot, Hash, FolderOpen, ShieldCheck, Lock, Pin, Settings2, AlertTriangle } from 'lucide-react';
import { EmptyState } from './ui/EmptyState';
import { HuddleBanner } from './HuddleBanner';
import { NotifyPrefMenu } from './NotifyPrefMenu';
import { decryptFromChannel } from '../lib/e2ee';
import { GoPrivateConfirm } from './GoPrivateConfirm';
import { DeviceCheckModal } from './DeviceCheckModal';
import { AiPrivacyChip } from './AiPrivacyChip';
import { IncidentBanner } from './IncidentBanner';

export function ChannelView() {
  const activeChannelId = useStore(s => s.activeChannelId);
  const channels = useStore(s => s.channels);
  const setMessages = useStore(s => s.setMessages);
  const setRightPanel = useStore(s => s.setRightPanel);
  const setActiveHuddle = useStore(s => s.setActiveHuddle);
  const setChannelHuddle = useStore(s => s.setChannelHuddle);
  const updateChannelCounts = useStore(s => s.updateChannelCounts);
  const setChannelPinned = useStore(s => s.setChannelPinned);
  const pinnedCount = useStore(s => (s.pinnedByChannel[s.activeChannelId ?? '']?.size) ?? 0);
  const toast = useStore(s => s.toast);
  const lastChannel = useRef<string | null>(null);
  const messageCount = useStore(s => (s.messagesByChannel[s.activeChannelId ?? ''] ?? []).length);
  const [goPrivateOpen, setGoPrivateOpen] = useState(false);
  const [deviceCheckOpen, setDeviceCheckOpen] = useState(false);

  const channel = channels.find(c => c.id === activeChannelId);
  const canGoPrivate = !!channel
    && (channel.type === 'direct' || channel.type === 'private')
    && !channel.e2ee_enabled;

  // Subscribe to channel events on the socket, fetch initial messages
  useEffect(() => {
    if (!activeChannelId) return;
    const socket = getSocket();
    if (lastChannel.current && lastChannel.current !== activeChannelId) {
      socket.emit('channel:unsubscribe', lastChannel.current);
    }
    socket.emit('channel:subscribe', activeChannelId, (_ok: boolean) => {});
    lastChannel.current = activeChannelId;

    // Top-level messages only — omit parent_id rather than sending the literal "null".
    api<{ messages: any[] }>(`/api/channels/${activeChannelId}/messages?limit=50`)
      .then(async r => {
        const state = useStore.getState();
        const ch = state.channels.find(c => c.id === activeChannelId);
        if (ch?.e2ee_enabled && state.user) {
          // Decrypt in parallel before handing to the store. System messages
          // (e.g. encryption-enabled markers) stay plaintext.
          await Promise.all(r.messages.map(async (m: any) => {
            if (!m.body || m.is_system) return;
            const encV = Number(m.metadata?.enc_v ?? 1);
            const plain = await decryptFromChannel(activeChannelId, state.user!.id, m.body, encV);
            m.body = plain ?? '[unable to decrypt]';
          }));
        }
        setMessages(activeChannelId, r.messages);
      });

    // Clear unread/mention badges locally for snappy feel; the read POST will confirm.
    updateChannelCounts(activeChannelId, { unread_count: 0, mention_count: 0 });
    // Tell the server we've read this channel (no body — server reads "now").
    api(`/api/channels/${activeChannelId}/read`, { method: 'POST' }).catch(() => { /* idempotent */ });

    // Any huddle already running here? If so, show the banner.
    api<{ huddle: { id: string; room: string; started_by: string; started_at: string } | null }>(
      `/api/channels/${activeChannelId}/huddle/active`
    ).then(r => {
      if (r.huddle) {
        setChannelHuddle(activeChannelId, {
          huddle_id: r.huddle.id,
          room: r.huddle.room,
          started_by: r.huddle.started_by,
          started_at: r.huddle.started_at
        });
      } else {
        setChannelHuddle(activeChannelId, null);
      }
    }).catch(() => { /* huddles may be unconfigured — ignore */ });

    // Hydrate pinned-message ids for this channel.
    api<{ pinned: { id: string }[] }>(`/api/channels/${activeChannelId}/pinned`)
      .then(r => setChannelPinned(activeChannelId, r.pinned.map(p => p.id)))
      .catch(() => { /* non-fatal */ });
  }, [activeChannelId, setMessages, setChannelHuddle, updateChannelCounts, setChannelPinned]);

  // While a channel is open & the tab is visible, mark new messages as read.
  useEffect(() => {
    if (!activeChannelId) return;
    if (document.visibilityState !== 'visible') return;
    // Don't fire on initial mount of the channel (the effect above already POSTs).
    if (lastChannel.current !== activeChannelId) return;
    api(`/api/channels/${activeChannelId}/read`, { method: 'POST' }).catch(() => {});
  }, [activeChannelId, messageCount]);

  async function startHuddle() {
    if (!activeChannelId) return;
    try {
      const r = await api<any>(`/api/channels/${activeChannelId}/huddle`, { method: 'POST' });
      setActiveHuddle(r);
    } catch (e: any) {
      if (e.payload?.error === 'huddles_not_configured') {
        toast('error', 'Huddles are not configured. Set LIVEKIT_URL/API_KEY/API_SECRET on the backend.');
      } else {
        toast('error', e.payload?.error || 'Failed to start huddle');
      }
    }
  }

  if (!channel) {
    return (
      <main className="flex-1 flex">
        <EmptyState
          icon={<Hash size={18} />}
          title="Select a channel"
          description="Pick a channel from the sidebar to start reading and sending messages. Press ⌘K to jump to any channel."
        />
      </main>
    );
  }

  return (
    <main className="flex-1 flex flex-col overflow-hidden">
      <ClassificationBanner classification={channel.classification} />
      <IncidentBanner channel={channel} />

      <header className="h-12 px-4 flex items-center gap-3 border-b border-sj-border bg-sj-panel shrink-0">
        <div className="flex items-baseline gap-2">
          <button
            type="button"
            onClick={() => setRightPanel('channel_details')}
            data-tip="Channel details"
            data-tip-side="bottom"
            className="font-display font-semibold text-left hover:text-sj-crimson transition-colors"
          >
            {channel.type === 'private' ? '🔒 ' : channel.type === 'direct' ? '@ ' : '# '}
            {channel.display_name}
          </button>
          {channel.e2ee_enabled && (
            <span className="text-[10px] font-mono uppercase tracking-wider text-cyan-300 flex items-center gap-1">
              <ShieldCheck size={11} /> Encrypted
            </span>
          )}
          {channel.is_guest && (
            <span
              data-tip={channel.host_workspace_name ? `You're a guest in ${channel.host_workspace_name}` : 'Cross-workspace guest'}
              data-tip-side="bottom"
              className="text-[10px] font-mono uppercase tracking-wider text-violet-300 flex items-center gap-1 px-1.5 py-0.5 rounded bg-violet-950/40 border border-violet-700/40"
            >
              Guest{channel.host_workspace_name ? ` · ${channel.host_workspace_name}` : ''}
            </span>
          )}
          <AiPrivacyChip
            channelClassification={channel.classification}
            channelE2ee={channel.e2ee_enabled}
          />
        </div>
        {channel.topic && (
          <span className="text-sm text-sj-muted truncate">{channel.topic}</span>
        )}
        <div className="ml-auto flex items-center gap-1">
          {canGoPrivate && (
            <button
              onClick={() => setGoPrivateOpen(true)}
              data-tip={channel.type === 'direct'
                ? 'Make this conversation end-to-end encrypted'
                : 'Make this channel end-to-end encrypted'}
              className="px-2 py-1 text-xs bg-cyan-950/40 hover:bg-cyan-900/40 border border-cyan-700/40 rounded flex items-center gap-1.5 text-cyan-200 transition-colors"
            >
              <Lock size={12} /> Go private
            </button>
          )}
          {pinnedCount > 0 && (
            <button
              onClick={() => setRightPanel('pinned')}
              data-tip={`${pinnedCount} pinned message${pinnedCount === 1 ? '' : 's'}`}
              className="px-2 py-1 text-xs bg-amber-900/20 hover:bg-amber-900/40 border border-amber-700/40 rounded flex items-center gap-1.5 text-amber-200"
            >
              <Pin size={12} /> {pinnedCount}
            </button>
          )}
          <NotifyPrefMenu channelId={channel.id} />
          {!channel.incident_active && (
            <button
              onClick={async () => {
                const summary = window.prompt('Declare an incident here? Optional one-line summary:', '');
                if (summary === null) return;
                try {
                  await api(`/api/channels/${channel.id}/incident`, {
                    method: 'PATCH',
                    body: JSON.stringify({ active: true, summary: summary || null })
                  });
                } catch (e: any) {
                  toast('error', e.payload?.error || 'Could not declare incident');
                }
              }}
              data-tip="Declare an incident — pins a banner and audits the action"
              className="px-2 py-1 text-xs bg-sj-panel2 hover:bg-amber-900/30 border border-sj-border hover:border-amber-700/60 rounded flex items-center gap-1.5 text-sj-muted hover:text-amber-200 transition-colors"
            >
              <AlertTriangle size={12} /> Incident
            </button>
          )}
          <button onClick={() => setRightPanel('files')}
            data-tip="Files in this channel"
            className="px-2 py-1 text-xs bg-sj-panel2 hover:bg-sj-panel3 border border-sj-border rounded flex items-center gap-1.5 transition-colors">
            <FolderOpen size={12} /> Files
          </button>
          <div className="flex items-stretch">
            <button onClick={startHuddle}
              data-tip="Start a huddle"
              className="px-2 py-1 text-xs bg-sj-panel2 hover:bg-sj-panel3 border border-sj-border rounded-l flex items-center gap-1.5 transition-colors">
              <Phone size={12} /> Huddle
            </button>
            <button onClick={() => setDeviceCheckOpen(true)}
              data-tip="Verify camera, mic & speakers"
              className="px-2 py-1 text-xs bg-sj-panel2 hover:bg-sj-panel3 border border-l-0 border-sj-border rounded-r flex items-center gap-1 text-sj-muted hover:text-sj-text transition-colors">
              <Settings2 size={12} /> Relay
            </button>
          </div>
          <button
            onClick={() => setRightPanel('ai')}
            disabled={channel.e2ee_enabled}
            data-tip={channel.e2ee_enabled ? 'AI is disabled in encrypted channels' : undefined}
            className="px-2 py-1 text-xs bg-sj-panel2 hover:bg-sj-panel3 border border-sj-border rounded flex items-center gap-1.5 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Bot size={12} /> Summarize
          </button>
        </div>
      </header>

      {channel.e2ee_enabled && (
        <div className="px-4 py-1.5 bg-cyan-950/40 border-b border-cyan-900/50 text-cyan-200 text-xs flex items-center gap-2">
          <ShieldCheck size={12} />
          <span>This channel is end-to-end encrypted. Messages are decrypted only in your browser; the server never sees plaintext.</span>
          <span className="ml-auto text-cyan-400/70 text-[10px] uppercase tracking-wide font-mono">Secure mode</span>
        </div>
      )}
      <HuddleBanner channelId={channel.id} />
      <MessageList channelId={channel.id} />
      <MessageComposer channelId={channel.id} />

      {canGoPrivate && (
        <GoPrivateConfirm
          open={goPrivateOpen}
          channel={channel}
          onClose={() => setGoPrivateOpen(false)}
        />
      )}
      {deviceCheckOpen && (
        <DeviceCheckModal
          onClose={() => setDeviceCheckOpen(false)}
          proceedLabel="Looks good — start huddle"
          onProceed={startHuddle}
        />
      )}
    </main>
  );
}
