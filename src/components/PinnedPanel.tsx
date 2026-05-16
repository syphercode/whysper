import { useEffect, useState } from 'react';
import { useStore, Message } from '../lib/store';
import { api } from '../lib/api';
import { decryptFromChannel } from '../lib/e2ee';
import { Pin, Loader2 } from 'lucide-react';
import { EmptyState } from './ui/EmptyState';

export function PinnedPanel() {
  const activeChannelId = useStore(s => s.activeChannelId);
  const channel = useStore(s => s.channels.find(c => c.id === activeChannelId));
  const me = useStore(s => s.user);
  const usersById = useStore(s => s.usersById);
  const pinnedSet = useStore(s => s.pinnedByChannel[activeChannelId ?? ''] ?? new Set());
  const setChannelPinned = useStore(s => s.setChannelPinned);
  const setHighlightedMessage = useStore(s => s.setHighlightedMessage);
  const setRightPanel = useStore(s => s.setRightPanel);
  const toast = useStore(s => s.toast);

  const [items, setItems] = useState<Message[]>([]);
  const [loading, setLoading] = useState(true);

  // Refetch whenever the channel changes or the pinned set size flips.
  useEffect(() => {
    if (!activeChannelId) return;
    let cancelled = false;
    setLoading(true);
    api<{ pinned: Message[] }>(`/api/channels/${activeChannelId}/pinned`)
      .then(async r => {
        const messages = r.pinned;
        if (channel?.e2ee_enabled && me) {
          await Promise.all(messages.map(async (m: any) => {
            if (!m.body || m.is_system) return;
            const encV = Number(m.metadata?.enc_v ?? 1);
            const plain = await decryptFromChannel(activeChannelId, me.id, m.body, encV);
            m.body = plain ?? '[unable to decrypt]';
          }));
        }
        if (!cancelled) {
          setItems(messages);
          setChannelPinned(activeChannelId, messages.map(m => m.id));
        }
      })
      .catch(e => { if (!cancelled) toast('error', e.payload?.error || 'Could not load pins'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  // We want this to rerun whenever the pinned set count changes (pin/unpin events).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeChannelId, pinnedSet.size, channel?.e2ee_enabled]);

  function jumpTo(id: string) {
    setRightPanel('none');
    setHighlightedMessage(id);
    setTimeout(() => {
      const el = document.getElementById(`msg-${id}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 30);
    setTimeout(() => setHighlightedMessage(null), 2200);
  }

  if (loading) return (
    <div className="flex items-center justify-center py-6 text-sj-muted text-xs">
      <Loader2 size={14} className="animate-spin mr-2" /> Loading…
    </div>
  );
  if (items.length === 0) return (
    <EmptyState
      icon={<Pin size={18} />}
      title="No pinned messages"
      description="Pin a message to keep it accessible to everyone in this channel."
    />
  );

  return (
    <div className="p-3 space-y-2 overflow-y-auto">
      {items.map(m => {
        const author = usersById[m.user_id];
        const t = new Date(m.created_at);
        const time = t.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
        return (
          <button
            key={m.id}
            onClick={() => jumpTo(m.id)}
            className="w-full text-left p-3 rounded border border-sj-border hover:bg-sj-panel2 transition-colors"
          >
            <div className="flex items-baseline gap-2 mb-1">
              <span className="text-sm font-semibold text-sj-text">{author?.display_name ?? 'Unknown'}</span>
              <span className="text-[11px] text-sj-dim">{time}</span>
            </div>
            <div className="text-sm text-sj-text whitespace-pre-wrap break-words line-clamp-4">
              {m.body || '(no content)'}
            </div>
          </button>
        );
      })}
    </div>
  );
}
