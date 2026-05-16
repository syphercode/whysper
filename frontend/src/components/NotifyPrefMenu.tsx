import { useEffect, useRef, useState } from 'react';
import { useStore } from '../lib/store';
import { api } from '../lib/api';
import { Bell, BellOff, AtSign, Check } from 'lucide-react';

type Pref = 'all' | 'mentions' | 'none';

const ITEMS: { value: Pref; label: string; description: string; Icon: typeof Bell }[] = [
  { value: 'all',      label: 'All messages',    description: 'Default — every new message',     Icon: Bell },
  { value: 'mentions', label: '@mentions only',  description: 'Only when someone @-mentions you', Icon: AtSign },
  { value: 'none',     label: 'Nothing',         description: 'No badges, no notifications',      Icon: BellOff }
];

export function NotifyPrefMenu({ channelId }: { channelId: string }) {
  const channel = useStore(s => s.channels.find(c => c.id === channelId));
  const setChannelNotifyPrefStore = useStore(s => s.setChannelNotifyPref);
  const toast = useStore(s => s.toast);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const pref: Pref = channel?.notification_pref ?? 'all';

  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    function onEsc(e: KeyboardEvent) { if (e.key === 'Escape') setOpen(false); }
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onEsc);
    };
  }, [open]);

  async function set(newPref: Pref) {
    if (newPref === pref) { setOpen(false); return; }
    // Optimistic
    setChannelNotifyPrefStore(channelId, newPref);
    setOpen(false);
    try {
      await api(`/api/channels/${channelId}/notify`, {
        method: 'PATCH',
        body: JSON.stringify({ preference: newPref })
      });
    } catch (e: any) {
      // Roll back
      setChannelNotifyPrefStore(channelId, pref);
      toast('error', e.payload?.error || 'Could not update notifications');
    }
  }

  const Icon = pref === 'none' ? BellOff : Bell;
  const tip = pref === 'none' ? 'Muted' : pref === 'mentions' ? '@mentions only' : 'All messages';

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        data-tip={tip}
        aria-haspopup="menu"
        aria-expanded={open}
        className={`p-1.5 rounded transition-colors ${
          pref === 'none' ? 'text-sj-warn' : 'text-sj-muted hover:text-sj-text hover:bg-sj-panel2'
        }`}
      >
        <Icon size={14} />
      </button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 top-full mt-1 z-30 w-56 bg-sj-panel border border-sj-border rounded-md shadow-pop overflow-hidden"
        >
          <div className="px-3 py-1.5 section-heading border-b border-sj-border">Notify for this channel</div>
          {ITEMS.map(it => {
            const Icon = it.Icon;
            const active = it.value === pref;
            return (
              <button
                key={it.value}
                role="menuitem"
                onClick={() => set(it.value)}
                className={`w-full px-3 py-2 flex items-start gap-2 text-left text-sm ${
                  active ? 'bg-sj-panel2 text-sj-text' : 'text-sj-muted hover:bg-sj-panel2 hover:text-sj-text'
                }`}
              >
                <Icon size={13} className="mt-0.5 shrink-0" />
                <div className="flex-1 min-w-0">
                  <div className="text-sj-text">{it.label}</div>
                  <div className="text-[11px] text-sj-dim">{it.description}</div>
                </div>
                {active && <Check size={14} className="text-sj-crimson shrink-0 mt-0.5" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
