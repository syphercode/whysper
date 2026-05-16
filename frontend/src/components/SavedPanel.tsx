import { useEffect, useState } from 'react';
import { useStore, Message } from '../lib/store';
import { api } from '../lib/api';
import { decryptFromChannel } from '../lib/e2ee';
import { Bookmark, Loader2, BookmarkCheck } from 'lucide-react';
import { EmptyState } from './ui/EmptyState';

interface SavedRow extends Message { saved_at: string; }

export function SavedPanel() {
  const me = useStore(s => s.user);
  const usersById = useStore(s => s.usersById);
  const channels = useStore(s => s.channels);
  const savedIds = useStore(s => s.savedMessageIds);
  const setActiveChannel = useStore(s => s.setActiveChannel);
  const setHighlightedMessage = useStore(s => s.setHighlightedMessage);
  const setRightPanel = useStore(s => s.setRightPanel);
  const applySave = useStore(s => s.applySave);
  const toast = useStore(s => s.toast);

  const [items, setItems] = useState<SavedRow[]>([]);
  const [loading, setLoading] = useState(true);

  // Reload whenever the saved set changes (so removed items disappear immediately).
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api<{ saved: SavedRow[] }>('/api/me/saved')
      .then(async r => {
        // Decrypt any E2EE bodies on the client. We can only decrypt channels we still have keys for.
        if (me) {
          await Promise.all(r.saved.map(async (m) => {
            const ch = channels.find(c => c.id === m.channel_id);
            if (ch?.e2ee_enabled && m.body && !m.is_system) {
              const encV = Number((m.metadata as any)?.enc_v ?? 1);
              const plain = await decryptFromChannel(m.channel_id, me.id, m.body, encV);
              m.body = plain ?? '[unable to decrypt]';
            }
          }));
        }
        if (!cancelled) setItems(r.saved);
      })
      .catch(e => { if (!cancelled) toast('error', e.payload?.error || 'Could not load saved'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedIds.size]);

  async function unsave(id: string) {
    applySave(id, 'remove');
    try {
      await api(`/api/messages/${id}/save`, { method: 'DELETE' });
    } catch (e: any) {
      applySave(id, 'add');
      toast('error', e.payload?.error || 'Could not remove');
    }
  }

  function jumpTo(m: SavedRow) {
    setActiveChannel(m.channel_id);
    setRightPanel('none');
    setHighlightedMessage(m.id);
    setTimeout(() => {
      const el = document.getElementById(`msg-${m.id}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 80);
    setTimeout(() => setHighlightedMessage(null), 2400);
  }

  if (loading) return (
    <div className="flex items-center justify-center py-6 text-sj-muted text-xs">
      <Loader2 size={14} className="animate-spin mr-2" /> Loading…
    </div>
  );
  if (items.length === 0) return (
    <EmptyState
      icon={<Bookmark size={18} />}
      title="Nothing saved yet"
      description="Bookmark any message to find it later. Saved items are visible only to you."
    />
  );

  return (
    <div className="p-3 space-y-2 overflow-y-auto">
      {items.map(m => {
        const author = usersById[m.user_id];
        const ch = channels.find(c => c.id === m.channel_id);
        const t = new Date(m.created_at);
        const time = t.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
        return (
          <div key={m.id}
            className="p-3 rounded border border-sj-border hover:bg-sj-panel2 transition-colors group">
            <div className="flex items-baseline gap-2 mb-1">
              <span className="text-sm font-semibold text-sj-text">{author?.display_name ?? 'Unknown'}</span>
              {ch && <span className="text-[11px] text-sj-muted">#{ch.display_name}</span>}
              <span className="text-[11px] text-sj-dim">{time}</span>
              <button
                onClick={() => unsave(m.id)}
                className="ml-auto text-sj-crimson opacity-0 group-hover:opacity-100 transition-opacity"
                data-tip="Unsave"
                aria-label="Unsave"
              >
                <BookmarkCheck size={13} />
              </button>
            </div>
            <button
              onClick={() => jumpTo(m)}
              className="w-full text-left text-sm text-sj-text whitespace-pre-wrap break-words line-clamp-4"
            >
              {m.body || '(no content)'}
            </button>
          </div>
        );
      })}
    </div>
  );
}
