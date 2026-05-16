import { useEffect, useState } from 'react';
import { useStore } from '../lib/store';
import { api } from '../lib/api';
import { X, Loader2, Trash2 } from 'lucide-react';
import { effectiveStatus } from '../lib/userStatus';

interface Props {
  open: boolean;
  onClose: () => void;
}

type Expiry = 'never' | '30m' | '1h' | '4h' | 'today' | 'this_week';

const EXPIRY_LABEL: Record<Expiry, string> = {
  never:     "Don't clear",
  '30m':     '30 minutes',
  '1h':      '1 hour',
  '4h':      '4 hours',
  today:     'Today',
  this_week: 'This week'
};

const PRESETS: { emoji: string; text: string; expires_in: Expiry }[] = [
  { emoji: '🗓️', text: 'In a meeting',      expires_in: '1h' },
  { emoji: '🤒', text: 'Out sick',          expires_in: 'today' },
  { emoji: '🌴', text: 'Vacationing',       expires_in: 'this_week' },
  { emoji: '🚌', text: 'Commuting',         expires_in: '30m' },
  { emoji: '🏠', text: 'Working remotely',  expires_in: 'today' },
  { emoji: '🍽️', text: 'Lunching',          expires_in: '1h' },
  { emoji: '🧠', text: 'Heads down',        expires_in: '4h' },
  { emoji: '🎧', text: 'Focusing',          expires_in: '4h' }
];

export function StatusEditor({ open, onClose }: Props) {
  const me = useStore(s => s.user);
  const toast = useStore(s => s.toast);
  const setUserStatus = useStore(s => s.setUserStatus);

  const existing = me ? effectiveStatus(me) : { emoji: null, text: null };

  const [emoji, setEmoji] = useState(existing.emoji ?? '');
  const [text, setText]   = useState(existing.text ?? '');
  const [expiry, setExpiry] = useState<Expiry>('never');
  const [busy, setBusy] = useState(false);

  // Reset on open
  useEffect(() => {
    if (!open) return;
    const cur = me ? effectiveStatus(me) : { emoji: null, text: null };
    setEmoji(cur.emoji ?? '');
    setText(cur.text ?? '');
    setExpiry('never');
  }, [open, me]);

  if (!open || !me) return null;

  async function save() {
    if (busy) return;
    setBusy(true);
    try {
      const body: any = {
        emoji: emoji || null,
        text:  text || null
      };
      if (expiry !== 'never') body.expires_in = expiry;
      else body.expires_at = null;
      const r = await api<{ status_emoji: string | null; status_text: string | null; status_expires_at: string | null }>(
        '/api/me/status', { method: 'PATCH', body: JSON.stringify(body) }
      );
      // Optimistically update self even though socket will also broadcast.
      setUserStatus(me!.id, { emoji: r.status_emoji, text: r.status_text, expires_at: r.status_expires_at });
      onClose();
    } catch (e: any) {
      toast('error', e.payload?.error || 'Could not save status');
    } finally {
      setBusy(false);
    }
  }

  async function clear() {
    if (busy) return;
    setBusy(true);
    try {
      await api('/api/me/status', { method: 'DELETE' });
      setUserStatus(me!.id, { emoji: null, text: null, expires_at: null });
      onClose();
    } catch (e: any) {
      toast('error', e.payload?.error || 'Could not clear status');
    } finally {
      setBusy(false);
    }
  }

  function applyPreset(p: typeof PRESETS[number]) {
    setEmoji(p.emoji);
    setText(p.text);
    setExpiry(p.expires_in);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-24 bg-black/60 backdrop-blur-sm animate-fadeIn"
      onClick={onClose}
      role="presentation"
      onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Set status"
        className="w-full max-w-md bg-sj-panel border border-sj-border rounded-lg shadow-pop"
        onClick={e => e.stopPropagation()}
      >
        <header className="h-12 px-4 flex items-center justify-between border-b border-sj-border">
          <span className="font-display font-semibold text-sm">Set a status</span>
          <button onClick={onClose} className="p-1 text-sj-muted hover:text-sj-text" aria-label="Close">
            <X size={14} />
          </button>
        </header>
        <div className="p-4 space-y-4">
          <div className="flex items-center gap-2 bg-sj-panel2 border border-sj-border rounded-md focus-within:border-sj-crimson">
            <input
              value={emoji}
              onChange={e => setEmoji(e.target.value.slice(0, 4))}
              placeholder="🙂"
              className="w-12 text-center bg-transparent px-2 py-2 text-lg focus:outline-none"
              aria-label="Status emoji"
            />
            <span className="w-px h-6 bg-sj-border" />
            <input
              autoFocus
              value={text}
              onChange={e => setText(e.target.value.slice(0, 140))}
              placeholder="What's your status?"
              maxLength={140}
              className="flex-1 bg-transparent px-2 py-2 text-sm focus:outline-none placeholder-sj-dim"
              aria-label="Status text"
              onKeyDown={(e) => { if (e.key === 'Enter' && !busy) save(); }}
            />
            <span className="text-[10px] text-sj-dim pr-2">{text.length}/140</span>
          </div>

          <div>
            <div className="section-heading mb-2">Suggestions</div>
            <div className="flex flex-wrap gap-1.5">
              {PRESETS.map(p => (
                <button
                  key={p.text}
                  onClick={() => applyPreset(p)}
                  className="inline-flex items-center gap-1.5 px-2 py-1 text-xs bg-sj-panel2 hover:bg-sj-panel3 border border-sj-border rounded-md text-sj-muted hover:text-sj-text"
                >
                  <span className="text-sm">{p.emoji}</span>
                  <span>{p.text}</span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block section-heading mb-1">Clear after</label>
            <select
              value={expiry}
              onChange={e => setExpiry(e.target.value as Expiry)}
              className="w-full px-2.5 py-1.5 bg-sj-panel2 border border-sj-border rounded text-sm focus:outline-none focus:border-sj-crimson"
            >
              {(Object.keys(EXPIRY_LABEL) as Expiry[]).map(k => (
                <option key={k} value={k}>{EXPIRY_LABEL[k]}</option>
              ))}
            </select>
          </div>
        </div>
        <footer className="flex items-center justify-between gap-2 px-4 py-3 border-t border-sj-border">
          <button
            onClick={clear}
            disabled={busy || (!existing.emoji && !existing.text)}
            className="inline-flex items-center gap-1.5 px-2 py-1.5 text-xs text-sj-muted hover:text-sj-crimson disabled:opacity-30"
          >
            <Trash2 size={12} /> Clear status
          </button>
          <div className="flex items-center gap-2">
            <button onClick={onClose} className="px-3 py-1.5 text-xs text-sj-muted hover:text-sj-text">Cancel</button>
            <button
              onClick={save}
              disabled={busy || (!emoji && !text)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs bg-sj-crimson hover:bg-sj-crimson_d disabled:opacity-40 text-white rounded"
            >
              {busy ? <><Loader2 size={12} className="animate-spin" /> Saving…</> : 'Save'}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
