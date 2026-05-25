import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../lib/store';
import { api, getToken } from '../lib/api';
import { Search, X, Hash, AtSign, Calendar, Check, Bookmark, Trash2 } from 'lucide-react';
import { effectivePresence } from '../lib/userStatus';
import { PresenceDot } from './ui/PresenceDot';

interface Result {
  id: string;
  channel_id: string;
  user_id: string;
  body: string;
  created_at: string;
}

interface SavedSearch {
  id: string;
  name: string;
  query: string;
  channel_id: string | null;
  author_id: string | null;
  date_preset: DatePreset | null;
  date_from: string | null;
  date_to: string | null;
}

type DatePreset = 'any' | 'today' | 'week' | 'month' | 'custom';

function isoStartOfToday(): string { const d = new Date(); d.setHours(0,0,0,0); return d.toISOString(); }
function isoDaysAgo(n: number): string { const d = new Date(); d.setHours(0,0,0,0); d.setDate(d.getDate() - n); return d.toISOString(); }
function isoDateOnly(s: string): string {
  if (!s) return '';
  const d = new Date(s + 'T00:00:00');
  return Number.isNaN(d.getTime()) ? '' : d.toISOString();
}

export function SearchBar() {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [channelFilter, setChannelFilter] = useState<string | null>(null);
  const [userFilter, setUserFilter] = useState<string | null>(null);
  const [datePreset, setDatePreset] = useState<DatePreset>('any');
  const [customFrom, setCustomFrom] = useState<string>('');
  const [customTo, setCustomTo]     = useState<string>('');

  const [results, setResults] = useState<Result[]>([]);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  // Saved searches — loaded once when the dialog first opens.
  const [saved, setSaved] = useState<SavedSearch[]>([]);
  const [savedLoaded, setSavedLoaded] = useState(false);
  const [showSavedMenu, setShowSavedMenu] = useState(false);

  const channels = useStore(s => s.channels);
  const usersById = useStore(s => s.usersById);
  const presenceMap = useStore(s => s.presence);
  const setActiveChannel = useStore(s => s.setActiveChannel);
  const setHighlightedMessage = useStore(s => s.setHighlightedMessage);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        setOpen(o => !o);
      }
      if (e.key === 'Escape' && open) setOpen(false);
    }
    function onCustom() { setOpen(true); }
    window.addEventListener('keydown', onKey);
    window.addEventListener('sc:open-search', onCustom);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('sc:open-search', onCustom);
    };
  }, [open]);

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 30);
  }, [open]);

  // Lazy-load saved searches on first open.
  useEffect(() => {
    if (!open || savedLoaded) return;
    api<{ searches: SavedSearch[] }>('/api/me/saved-searches')
      .then(r => { setSaved(r.searches ?? []); setSavedLoaded(true); })
      .catch(() => setSavedLoaded(true));
  }, [open, savedLoaded]);

  function applySaved(s: SavedSearch) {
    setQ(s.query);
    setChannelFilter(s.channel_id ?? null);
    setUserFilter(s.author_id ?? null);
    setDatePreset(s.date_preset ?? 'any');
    setCustomFrom(s.date_from ? s.date_from.slice(0, 10) : '');
    setCustomTo(s.date_to     ? s.date_to.slice(0, 10)   : '');
    setShowSavedMenu(false);
  }

  async function saveCurrent() {
    if (!q.trim()) return;
    const name = window.prompt('Name this search', q.trim().slice(0, 40));
    if (!name) return;
    try {
      await api('/api/me/saved-searches', {
        method: 'POST',
        body: JSON.stringify({
          name,
          query: q,
          channel_id:  channelFilter,
          author_id:   userFilter,
          date_preset: datePreset,
          date_from:   customFrom ? new Date(customFrom + 'T00:00:00').toISOString() : null,
          date_to:     customTo   ? new Date(customTo   + 'T00:00:00').toISOString() : null
        })
      });
      // Refresh the list.
      const r = await api<{ searches: SavedSearch[] }>('/api/me/saved-searches');
      setSaved(r.searches ?? []);
    } catch { /* non-fatal */ }
  }

  async function deleteSaved(id: string) {
    try {
      await api(`/api/me/saved-searches/${id}`, { method: 'DELETE' });
      setSaved(saved.filter(s => s.id !== id));
    } catch { /* non-fatal */ }
  }

  // Resolve the date preset to before/after ISO timestamps.
  const dateBounds = useMemo<{ after?: string; before?: string }>(() => {
    if (datePreset === 'today') return { after: isoStartOfToday() };
    if (datePreset === 'week')  return { after: isoDaysAgo(7) };
    if (datePreset === 'month') return { after: isoDaysAgo(30) };
    if (datePreset === 'custom') {
      return {
        after:  customFrom ? isoDateOnly(customFrom) : undefined,
        before: customTo   ? isoDateOnly(customTo)   : undefined
      };
    }
    return {};
  }, [datePreset, customFrom, customTo]);

  // Debounced search, with in-flight cancellation. Re-fires on any filter change.
  useEffect(() => {
    if (!q || !open) { setResults([]); return; }
    const ctrl = new AbortController();
    const id = setTimeout(async () => {
      setLoading(true);
      try {
        const token = getToken();
        const headers: Record<string, string> = {};
        if (token) headers.Authorization = `Bearer ${token}`;
        const params = new URLSearchParams();
        params.set('q', q);
        params.set('limit', '30');
        if (channelFilter)    params.set('channel_id', channelFilter);
        if (userFilter)       params.set('user_id', userFilter);
        if (dateBounds.before) params.set('before', dateBounds.before);
        if (dateBounds.after)  params.set('after',  dateBounds.after);
        const r = await fetch(`/api/search?${params.toString()}`, {
          credentials: 'include', headers, signal: ctrl.signal
        });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const data = await r.json();
        setResults(data.messages ?? []);
      } catch (e: any) {
        if (e.name !== 'AbortError') setResults([]);
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    }, 220);
    return () => { clearTimeout(id); ctrl.abort(); };
  }, [q, open, channelFilter, userFilter, dateBounds.before, dateBounds.after]);

  function openResult(m: Result) {
    setActiveChannel(m.channel_id);
    setHighlightedMessage(m.id);
    setOpen(false);
    setTimeout(() => {
      document.getElementById(`msg-${m.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 80);
    setTimeout(() => setHighlightedMessage(null), 2400);
  }

  // Minimal focus trap.
  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key !== 'Tab') return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    const focusable = dialog.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])'
    );
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-24 bg-black/60 backdrop-blur-sm"
      onClick={() => setOpen(false)}
      role="presentation"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Search"
        className="w-full max-w-2xl bg-sj-panel border border-sj-border rounded-lg shadow-2xl overflow-hidden"
        onClick={e => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="flex items-center gap-2 px-3 py-2.5 border-b border-sj-border">
          <Search size={16} className="text-sj-muted" />
          <input
            ref={inputRef}
            value={q}
            onChange={e => setQ(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && results[0]) {
                e.preventDefault();
                openResult(results[0]);
              }
            }}
            placeholder="Search messages…"
            className="flex-1 bg-transparent focus:outline-none text-sm"
          />
          <div className="relative">
            <button
              onClick={() => setShowSavedMenu(o => !o)}
              data-tip="Saved searches"
              data-tip-side="bottom"
              aria-haspopup="menu"
              aria-expanded={showSavedMenu}
              className={`p-1 rounded ${showSavedMenu ? 'text-sj-text bg-sj-panel2' : 'text-sj-muted hover:text-sj-text'}`}
            >
              <Bookmark size={14} />
            </button>
            {showSavedMenu && (
              <div role="menu"
                className="absolute right-0 top-full mt-1 z-30 w-72 max-h-80 overflow-y-auto bg-sj-panel border border-sj-border rounded-md shadow-pop">
                <div className="px-3 py-1.5 section-heading border-b border-sj-border flex items-center justify-between">
                  <span>Saved searches</span>
                  {q.trim() && (
                    <button
                      onClick={saveCurrent}
                      className="text-[11px] text-sj-crimson hover:text-sj-text"
                    >+ Save current</button>
                  )}
                </div>
                {saved.length === 0 ? (
                  <div className="px-3 py-3 text-xs text-sj-dim">
                    No saved searches yet. Type a query + filters, then click <Bookmark size={10} className="inline" /> + Save current.
                  </div>
                ) : saved.map(s => (
                  <div key={s.id} className="group flex items-center gap-1 px-3 py-1.5 hover:bg-sj-panel2">
                    <button
                      onClick={() => applySaved(s)}
                      className="flex-1 min-w-0 text-left"
                    >
                      <div className="text-sm text-sj-text truncate">{s.name}</div>
                      <div className="text-[11px] text-sj-dim truncate">
                        {s.query}{s.date_preset && s.date_preset !== 'any' ? ` · ${s.date_preset}` : ''}
                      </div>
                    </button>
                    <button
                      onClick={(e) => { e.stopPropagation(); deleteSaved(s.id); }}
                      data-tip="Delete saved search"
                      className="p-1 text-sj-dim hover:text-sj-crimson opacity-0 group-hover:opacity-100"
                      aria-label="Delete saved search"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
          <button onClick={() => setOpen(false)} className="p-1 text-sj-muted hover:text-sj-text" aria-label="Close search">
            <X size={14} />
          </button>
        </div>

        {/* Filter row */}
        <div className="px-3 py-2 flex flex-wrap items-center gap-2 border-b border-sj-border bg-sj-panel/60">
          <ChannelChip
            channels={channels}
            value={channelFilter}
            onChange={setChannelFilter}
          />
          <UserChip
            usersById={usersById}
            presence={presenceMap}
            value={userFilter}
            onChange={setUserFilter}
          />
          <DateChip
            preset={datePreset}
            from={customFrom}
            to={customTo}
            onChange={(p, f, t) => { setDatePreset(p); setCustomFrom(f); setCustomTo(t); }}
          />
          {(channelFilter || userFilter || datePreset !== 'any') && (
            <button
              onClick={() => { setChannelFilter(null); setUserFilter(null); setDatePreset('any'); setCustomFrom(''); setCustomTo(''); }}
              className="text-[11px] text-sj-muted hover:text-sj-text ml-auto"
            >
              Clear filters
            </button>
          )}
        </div>

        <div className="max-h-[55vh] overflow-y-auto">
          {loading && <div className="px-4 py-6 text-center text-sj-muted text-sm">Searching…</div>}
          {!loading && q && results.length === 0 && (
            <div className="px-4 py-6 text-center text-sj-muted text-sm">No matches</div>
          )}
          {results.map(m => {
            const ch = channels.find(c => c.id === m.channel_id);
            const u = usersById[m.user_id];
            return (
              <button key={m.id} onClick={() => openResult(m)}
                className="w-full text-left px-3 py-2 hover:bg-sj-panel2 border-b border-sj-border">
                <div className="flex items-baseline gap-2 mb-0.5">
                  <span className="text-sm font-semibold text-sj-text">{u?.display_name ?? 'Unknown'}</span>
                  {ch && <span className="text-[11px] text-sj-muted">#{ch.display_name}</span>}
                  <span className="ml-auto text-[11px] text-sj-dim font-mono">{new Date(m.created_at).toLocaleString()}</span>
                </div>
                <div className="text-sm text-sj-text truncate">{m.body}</div>
              </button>
            );
          })}
        </div>
        <div className="px-3 py-1.5 text-[10px] font-mono text-sj-dim border-t border-sj-border flex justify-between">
          <span>⏎ open  ·  esc close</span>
          <span>Encrypted channels are excluded from full-text search</span>
        </div>
      </div>
    </div>
  );
}

// ---- Filter chips -------------------------------------------------------

function ChipShell({ active, icon, label, onClear, onClick, anchorRef, children }:
  { active: boolean; icon: React.ReactNode; label: string;
    onClear?: () => void; onClick: () => void;
    anchorRef?: React.RefObject<HTMLDivElement>; children?: React.ReactNode }) {
  return (
    <div className="relative" ref={anchorRef}>
      <button
        onClick={onClick}
        className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-[11px] rounded-full border ${
          active
            ? 'bg-sj-crimson/15 border-sj-crimson text-sj-text'
            : 'bg-sj-panel2 border-sj-border text-sj-muted hover:text-sj-text'
        }`}
      >
        {icon}{label}
        {active && onClear && (
          <span
            role="button"
            aria-label="Clear filter"
            onClick={(e) => { e.stopPropagation(); onClear(); }}
            className="ml-1 text-sj-dim hover:text-sj-crimson"
          ><X size={10} /></span>
        )}
      </button>
      {children}
    </div>
  );
}

function ChannelChip({ channels, value, onChange }:
  { channels: any[]; value: string | null; onChange: (id: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useClickOutside(ref, () => setOpen(false), open);
  const selected = channels.find(c => c.id === value);
  return (
    <ChipShell
      active={!!value}
      icon={<Hash size={11} />}
      label={selected ? `#${selected.display_name}` : 'Channel'}
      onClear={() => onChange(null)}
      onClick={() => setOpen(o => !o)}
      anchorRef={ref}
    >
      {open && (
        <div className="absolute z-30 mt-1 w-56 max-h-72 overflow-y-auto bg-sj-panel border border-sj-border rounded-md shadow-pop">
          {channels.map(c => (
            <button key={c.id} onClick={() => { onChange(c.id); setOpen(false); }}
              className={`w-full px-3 py-1.5 flex items-center gap-2 text-left text-sm ${
                value === c.id ? 'bg-sj-panel2 text-sj-text' : 'text-sj-muted hover:bg-sj-panel2 hover:text-sj-text'
              }`}>
              <Hash size={11} className="shrink-0" />
              <span className="truncate">{c.display_name}</span>
              {value === c.id && <Check size={12} className="ml-auto text-sj-crimson" />}
            </button>
          ))}
        </div>
      )}
    </ChipShell>
  );
}

function UserChip({ usersById, presence, value, onChange }:
  { usersById: Record<string, any>; presence: Record<string, any>; value: string | null; onChange: (id: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  useClickOutside(ref, () => { setOpen(false); setQ(''); }, open);
  const selected = value ? usersById[value] : undefined;
  const candidates = useMemo(() => {
    const all = Object.values(usersById);
    if (!q.trim()) return all.slice(0, 30);
    const n = q.trim().toLowerCase();
    return all.filter((u: any) =>
      u.display_name?.toLowerCase().includes(n) ||
      u.username?.toLowerCase().includes(n) ||
      u.email?.toLowerCase().includes(n)
    ).slice(0, 30);
  }, [q, usersById]);
  return (
    <ChipShell
      active={!!value}
      icon={<AtSign size={11} />}
      label={selected ? `@${selected.username}` : 'From anyone'}
      onClear={() => onChange(null)}
      onClick={() => setOpen(o => !o)}
      anchorRef={ref}
    >
      {open && (
        <div className="absolute z-30 mt-1 w-64 max-h-72 overflow-hidden bg-sj-panel border border-sj-border rounded-md shadow-pop flex flex-col">
          <input
            autoFocus
            value={q}
            onChange={e => setQ(e.target.value)}
            placeholder="Search people…"
            className="px-3 py-1.5 text-sm bg-sj-panel2 border-b border-sj-border focus:outline-none placeholder-sj-dim"
          />
          <div className="overflow-y-auto">
            {candidates.map((u: any) => {
              const p = effectivePresence(u, presence[u.id]);
              return (
                <button key={u.id} onClick={() => { onChange(u.id); setOpen(false); setQ(''); }}
                  className={`w-full px-3 py-1.5 flex items-center gap-2 text-left text-sm ${
                    value === u.id ? 'bg-sj-panel2 text-sj-text' : 'text-sj-muted hover:bg-sj-panel2 hover:text-sj-text'
                  }`}>
                  <PresenceDot presence={p} />
                  <span className="truncate">{u.display_name}</span>
                  <span className="text-[10px] text-sj-dim">@{u.username}</span>
                  {value === u.id && <Check size={12} className="ml-auto text-sj-crimson" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </ChipShell>
  );
}

function DateChip({ preset, from, to, onChange }:
  { preset: DatePreset; from: string; to: string; onChange: (p: DatePreset, from: string, to: string) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useClickOutside(ref, () => setOpen(false), open);
  const label = preset === 'any' ? 'Any time'
    : preset === 'today' ? 'Today'
    : preset === 'week' ? 'Last 7 days'
    : preset === 'month' ? 'Last 30 days'
    : preset === 'custom' && (from || to) ? `${from || '…'} – ${to || '…'}`
    : 'Custom range';
  return (
    <ChipShell
      active={preset !== 'any'}
      icon={<Calendar size={11} />}
      label={label}
      onClear={() => onChange('any', '', '')}
      onClick={() => setOpen(o => !o)}
      anchorRef={ref}
    >
      {open && (
        <div className="absolute z-30 mt-1 w-60 bg-sj-panel border border-sj-border rounded-md shadow-pop py-1">
          {(['any', 'today', 'week', 'month'] as DatePreset[]).map(p => (
            <button key={p} onClick={() => { onChange(p, '', ''); setOpen(false); }}
              className={`w-full text-left px-3 py-1.5 text-sm ${
                preset === p ? 'text-sj-text bg-sj-panel2' : 'text-sj-muted hover:bg-sj-panel2 hover:text-sj-text'
              }`}>
              {p === 'any' ? 'Any time' : p === 'today' ? 'Today' : p === 'week' ? 'Last 7 days' : 'Last 30 days'}
              {preset === p && <Check size={12} className="inline ml-2 text-sj-crimson" />}
            </button>
          ))}
          <div className="border-t border-sj-border mt-1 pt-2 px-2 pb-2 space-y-1.5">
            <div className="text-[10px] uppercase tracking-wide text-sj-dim">Custom</div>
            <div className="flex gap-1.5 text-xs">
              <input type="date" value={from} onChange={e => onChange('custom', e.target.value, to)}
                className="flex-1 px-1.5 py-1 bg-sj-panel2 border border-sj-border rounded" />
              <input type="date" value={to} onChange={e => onChange('custom', from, e.target.value)}
                className="flex-1 px-1.5 py-1 bg-sj-panel2 border border-sj-border rounded" />
            </div>
          </div>
        </div>
      )}
    </ChipShell>
  );
}

// Small util: close popover on outside click.
function useClickOutside(ref: React.RefObject<HTMLElement>, onOutside: () => void, when: boolean) {
  useEffect(() => {
    if (!when) return;
    function onDoc(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) onOutside();
    }
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [when, ref, onOutside]);
}
