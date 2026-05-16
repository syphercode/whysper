import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore, Channel, User } from '../lib/store';
import { api } from '../lib/api';
import { provisionChannelForSelf, publishKeyToMember } from '../lib/e2ee';
import { X, Lock, Hash, ShieldCheck, Loader2, Search, Check } from 'lucide-react';

interface Props {
  open: boolean;
  onClose: () => void;
}

type ChType = 'public' | 'private';

export function NewChannelModal({ open, onClose }: Props) {
  const me = useStore(s => s.user);
  const usersById = useStore(s => s.usersById);
  const setChannels = useStore(s => s.setChannels);
  const setActiveChannel = useStore(s => s.setActiveChannel);
  const toast = useStore(s => s.toast);

  const [name, setName] = useState('');
  const [type, setType] = useState<ChType>('public');
  const [e2ee, setE2ee] = useState(false);
  const [memberQuery, setMemberQuery] = useState('');
  const [members, setMembers] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setName(''); setType('public'); setE2ee(false);
    setMemberQuery(''); setMembers(new Set());
    setTimeout(() => inputRef.current?.focus(), 20);
  }, [open]);

  // Toggling E2EE forces type to private (server allows either but multi-user
  // E2EE only makes sense with explicit membership).
  useEffect(() => { if (e2ee) setType('private'); }, [e2ee]);

  const candidates = useMemo<User[]>(() => {
    const all = Object.values(usersById).filter(u => u.id !== me?.id);
    if (!memberQuery.trim()) return all.slice(0, 20);
    const q = memberQuery.trim().toLowerCase();
    return all.filter(u =>
      u.display_name?.toLowerCase().includes(q) ||
      u.email?.toLowerCase().includes(q) ||
      u.username?.toLowerCase().includes(q)
    ).slice(0, 20);
  }, [memberQuery, usersById, me?.id]);

  function toggleMember(id: string) {
    setMembers(prev => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id); else n.add(id);
      return n;
    });
  }

  async function submit() {
    if (busy || !name.trim() || !me) return;
    setBusy(true);
    try {
      const slug = name.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '');
      const ch = await api<Channel>('/api/channels', {
        method: 'POST',
        body: JSON.stringify({
          slug, display_name: name.trim(), type, e2ee_enabled: e2ee
        })
      });

      const memberIds = Array.from(members);
      if (memberIds.length > 0) {
        await api(`/api/channels/${ch.id}/members`, {
          method: 'POST',
          body: JSON.stringify({ user_ids: memberIds })
        });
      }

      if (e2ee) {
        // Generate a channel key, wrap for self, publish.
        await provisionChannelForSelf(ch.id, me.id);
        // Wrap and publish for every initial member.
        for (const uid of memberIds) {
          await publishKeyToMember(ch.id, me.id, uid);
        }
      }

      // Refresh channel list and switch to it.
      const r = await api<{ channels: Channel[] }>('/api/channels');
      setChannels(r.channels);
      setActiveChannel(ch.id);
      onClose();
    } catch (e: any) {
      toast('error', e.payload?.error || 'Could not create channel');
    } finally {
      setBusy(false);
    }
  }

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-20 bg-black/60 backdrop-blur-sm animate-fadeIn"
      onClick={onClose}
      onKeyDown={e => { if (e.key === 'Escape') onClose(); }}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="New channel"
        className="w-full max-w-md bg-sj-panel border border-sj-border rounded-lg shadow-pop"
        onClick={e => e.stopPropagation()}
      >
        <header className="h-12 px-4 flex items-center justify-between border-b border-sj-border">
          <span className="font-display font-semibold text-sm">Create a channel</span>
          <button onClick={onClose} className="p-1 text-sj-muted hover:text-sj-text" aria-label="Close"><X size={14} /></button>
        </header>

        <div className="p-4 space-y-4">
          <div>
            <label className="section-heading block mb-1">Name</label>
            <div className="flex items-center gap-2 px-2 py-1.5 bg-sj-panel2 border border-sj-border rounded focus-within:border-sj-crimson">
              <span className="text-sj-dim">#</span>
              <input
                ref={inputRef}
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="incident-response"
                maxLength={64}
                className="flex-1 bg-transparent text-sm focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="section-heading block mb-1">Type</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => !e2ee && setType('public')}
                disabled={e2ee}
                className={`flex items-start gap-2 px-3 py-2 rounded border text-left text-sm transition-colors ${
                  type === 'public' && !e2ee
                    ? 'border-sj-crimson bg-sj-crimson/10 text-sj-text'
                    : 'border-sj-border bg-sj-panel2 text-sj-muted hover:text-sj-text disabled:opacity-50 disabled:cursor-not-allowed'
                }`}
              >
                <Hash size={14} className="mt-0.5 shrink-0" />
                <span>
                  <div className="font-medium">Public</div>
                  <div className="text-[11px] text-sj-dim">Anyone in the workspace can join.</div>
                </span>
              </button>
              <button
                onClick={() => setType('private')}
                className={`flex items-start gap-2 px-3 py-2 rounded border text-left text-sm transition-colors ${
                  type === 'private'
                    ? 'border-sj-crimson bg-sj-crimson/10 text-sj-text'
                    : 'border-sj-border bg-sj-panel2 text-sj-muted hover:text-sj-text'
                }`}
              >
                <Lock size={14} className="mt-0.5 shrink-0" />
                <span>
                  <div className="font-medium">Private</div>
                  <div className="text-[11px] text-sj-dim">Members only.</div>
                </span>
              </button>
            </div>
          </div>

          <div>
            <label className="section-heading block mb-1">Encryption</label>
            <button
              onClick={() => setE2ee(v => !v)}
              className={`w-full flex items-start gap-2 px-3 py-2 rounded border text-left text-sm transition-colors ${
                e2ee
                  ? 'border-cyan-500 bg-cyan-500/10 text-cyan-100'
                  : 'border-sj-border bg-sj-panel2 text-sj-muted hover:text-sj-text'
              }`}
              aria-pressed={e2ee}
            >
              <ShieldCheck size={14} className="mt-0.5 shrink-0" />
              <span className="flex-1">
                <div className="font-medium">End-to-end encrypted</div>
                <div className="text-[11px] opacity-80">Server cannot read messages. Forces private. Attachments + AI disabled.</div>
              </span>
              <span className={`mt-0.5 w-9 h-5 rounded-full transition-colors relative ${e2ee ? 'bg-cyan-500' : 'bg-sj-panel3'}`}>
                <span className={`absolute top-0.5 ${e2ee ? 'left-[18px]' : 'left-0.5'} w-4 h-4 rounded-full bg-white transition-all`} />
              </span>
            </button>
          </div>

          {(type === 'private' || e2ee) && (
            <div>
              <label className="section-heading block mb-1">Initial members</label>
              <div className="flex items-center gap-2 px-2 py-1.5 bg-sj-panel2 border border-sj-border rounded">
                <Search size={13} className="text-sj-muted" />
                <input
                  value={memberQuery}
                  onChange={e => setMemberQuery(e.target.value)}
                  placeholder="Search by name, username, or email…"
                  className="flex-1 bg-transparent text-sm focus:outline-none placeholder-sj-dim"
                />
              </div>
              <div className="mt-2 max-h-40 overflow-y-auto space-y-0.5 border border-sj-border rounded">
                {candidates.map(u => {
                  const selected = members.has(u.id);
                  return (
                    <button
                      key={u.id}
                      onClick={() => toggleMember(u.id)}
                      className={`w-full px-3 py-1.5 flex items-center gap-2 text-left text-sm ${
                        selected ? 'bg-sj-panel2 text-sj-text' : 'hover:bg-sj-panel2 text-sj-muted'
                      }`}
                    >
                      <span className="text-sj-text">{u.display_name}</span>
                      <span className="text-[11px] text-sj-dim">@{u.username}</span>
                      {selected && <Check size={13} className="ml-auto text-sj-crimson" />}
                    </button>
                  );
                })}
                {candidates.length === 0 && <div className="px-3 py-2 text-xs text-sj-dim">No matches</div>}
              </div>
              {e2ee && members.size > 0 && (
                <div className="mt-1.5 text-[11px] text-cyan-200/80">
                  Each member's wrapped key will be published on create.
                </div>
              )}
            </div>
          )}
        </div>

        <footer className="flex items-center justify-end gap-2 px-4 py-3 border-t border-sj-border">
          <button onClick={onClose} className="px-3 py-1.5 text-xs text-sj-muted hover:text-sj-text">Cancel</button>
          <button
            onClick={submit}
            disabled={busy || !name.trim()}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded text-white ${
              e2ee ? 'bg-cyan-600 hover:bg-cyan-500' : 'bg-sj-crimson hover:bg-sj-crimson_d'
            } disabled:opacity-40`}
          >
            {busy ? <><Loader2 size={12} className="animate-spin" /> Creating…</> : 'Create channel'}
          </button>
        </footer>
      </div>
    </div>
  );
}
