import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore, User, Channel } from '../lib/store';
import { api } from '../lib/api';
import { Search, X, Loader2 } from 'lucide-react';
import { PresenceDot } from './ui/PresenceDot';
import { Avatar } from './ui/Avatar';
import { effectivePresence, effectiveStatus } from '../lib/userStatus';

interface Props {
  open: boolean;
  onClose: () => void;
}

const AVATAR_HUES = ['#7c3aed', '#0ea5e9', '#10b981', '#f59e0b', '#ec4899', '#ef4444', '#22d3ee'];
function avatarColor(id: string) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return AVATAR_HUES[h % AVATAR_HUES.length];
}

export function NewDmModal({ open, onClose }: Props) {
  const usersById = useStore(s => s.usersById);
  const me = useStore(s => s.user);
  const presence = useStore(s => s.presence);
  const setChannels = useStore(s => s.setChannels);
  const setActiveChannel = useStore(s => s.setActiveChannel);
  const toast = useStore(s => s.toast);

  const [q, setQ] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [highlight, setHighlight] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQ('');
      setHighlight(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const candidates = useMemo<User[]>(() => {
    const all = Object.values(usersById).filter(u => u.id !== me?.id);
    if (!q.trim()) return all.slice(0, 30);
    const needle = q.trim().toLowerCase();
    return all
      .filter(u =>
        u.display_name?.toLowerCase().includes(needle) ||
        u.email?.toLowerCase().includes(needle) ||
        u.username?.toLowerCase().includes(needle)
      )
      .slice(0, 30);
  }, [q, usersById, me?.id]);

  async function startDm(user: User) {
    if (busyId) return;
    setBusyId(user.id);
    try {
      const ch = await api<Channel>(`/api/dm/${user.id}`, { method: 'POST' });
      // Refresh channel list so the new DM appears in the sidebar with peer info.
      const r = await api<{ channels: Channel[] }>('/api/channels');
      setChannels(r.channels);
      setActiveChannel(ch.id);
      onClose();
    } catch (e: any) {
      toast('error', e.payload?.error || 'Could not start direct message');
    } finally {
      setBusyId(null);
    }
  }

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-24 bg-black/60 backdrop-blur-sm animate-fadeIn"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="New direct message"
        className="w-full max-w-md bg-sj-panel border border-sj-border rounded-lg shadow-pop overflow-hidden"
        onClick={e => e.stopPropagation()}
        onKeyDown={e => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setHighlight(h => Math.min(candidates.length - 1, h + 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setHighlight(h => Math.max(0, h - 1)); }
          else if (e.key === 'Enter') {
            e.preventDefault();
            const target = candidates[highlight];
            if (target) startDm(target);
          } else if (e.key === 'Escape') {
            onClose();
          }
        }}
      >
        <div className="flex items-center gap-2 px-3 py-2.5 border-b border-sj-border">
          <Search size={16} className="text-sj-muted" />
          <input
            ref={inputRef}
            value={q}
            onChange={e => { setQ(e.target.value); setHighlight(0); }}
            placeholder="Search people by name, username, or email…"
            className="flex-1 bg-transparent focus:outline-none text-sm"
          />
          <button onClick={onClose} className="p-1 text-sj-muted hover:text-sj-text" aria-label="Close">
            <X size={14} />
          </button>
        </div>
        <div className="max-h-[60vh] overflow-y-auto">
          {candidates.length === 0 && (
            <div className="px-4 py-6 text-center text-sj-muted text-sm">No people match.</div>
          )}
          {candidates.map((u, i) => {
            const p = effectivePresence(u, presence[u.id]);
            const status = effectiveStatus(u);
            return (
              <button
                key={u.id}
                onMouseEnter={() => setHighlight(i)}
                onClick={() => startDm(u)}
                className={`w-full px-3 py-2 flex items-center gap-3 text-left border-b border-sj-border last:border-b-0 ${
                  i === highlight ? 'bg-sj-panel2' : 'hover:bg-sj-panel2'
                }`}
              >
                <div className="relative shrink-0">
                  <Avatar user={u} size={32} />
                  <span className="absolute -bottom-0.5 -right-0.5">
                    <PresenceDot presence={p} ringColor="#15151a" />
                  </span>
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-sm text-sj-text truncate flex items-center gap-1.5">
                    <span className="truncate">{u.display_name}</span>
                    {status.emoji && <span className="text-sj-dim text-xs shrink-0">{status.emoji}</span>}
                  </div>
                  <div className="text-xs text-sj-dim truncate">
                    {status.text || u.email}
                  </div>
                </div>
                {busyId === u.id && <Loader2 size={14} className="animate-spin text-sj-muted" />}
              </button>
            );
          })}
        </div>
        <div className="px-3 py-1.5 text-[10px] text-sj-dim border-t border-sj-border flex justify-between">
          <span>↑↓ navigate · ⏎ start · esc close</span>
          <span>Direct messages are encrypted in transit</span>
        </div>
      </div>
    </div>
  );
}
