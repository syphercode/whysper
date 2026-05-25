import { useEffect, useRef, useState } from 'react';
import { useStore, Presence } from '../lib/store';
import { api, setToken } from '../lib/api';
import { disconnectSocket } from '../lib/socket';
import { useNavigate } from 'react-router-dom';
import { Settings, LogOut, Smile, Trash2, Check, Bookmark, Camera, BellOff, Moon } from 'lucide-react';
import { PresenceDot, PRESENCE_LABEL } from './ui/PresenceDot';
import { Avatar } from './ui/Avatar';
import { effectivePresence, effectiveStatus } from '../lib/userStatus';
import { StatusEditor } from './StatusEditor';
import { getToken } from '../lib/api';
import { getLocalDndUntil, resolveSnoozePreset, saveDnd, dndLabel, type SnoozePreset } from '../lib/dnd';

const PRESENCE_OPTIONS: { value: Presence; label: string; description: string }[] = [
  { value: 'online', label: 'Active',         description: 'Available' },
  { value: 'away',   label: 'Away',           description: 'Stepped away' },
  { value: 'dnd',    label: 'Do not disturb', description: 'Mute pings + notifications' }
];

export function UserMenu() {
  const me = useStore(s => s.user);
  const presenceMap = useStore(s => s.presence);
  const setPresence = useStore(s => s.setPresence);
  const setUserStatus = useStore(s => s.setUserStatus);
  const patchUser = useStore(s => s.patchUser);
  const setRightPanel = useStore(s => s.setRightPanel);
  const toast = useStore(s => s.toast);
  const fileRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();

  const [open, setOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [dndTick, setDndTick] = useState(0);   // bump to re-render after DND changes
  const ref = useRef<HTMLDivElement>(null);

  // Keep the DND chip honest: re-render once a minute so a 30m snooze label
  // can count down, and clear visually the moment it expires.
  useEffect(() => {
    const t = setInterval(() => setDndTick(x => x + 1), 60_000);
    return () => clearInterval(t);
  }, []);
  void dndTick;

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

  if (!me) return null;

  const myPresence = effectivePresence(me, presenceMap[me.id]);
  const myStatus = effectiveStatus(me);

  async function setPres(p: Presence) {
    setOpen(false);
    setPresence(me!.id, p); // optimistic — store update; server confirms via socket
    try {
      await api('/api/me/presence', { method: 'PATCH', body: JSON.stringify({ presence: p }) });
    } catch (e: any) {
      toast('error', e.payload?.error || 'Could not update presence');
    }
  }

  async function clearStatus() {
    try {
      await api('/api/me/status', { method: 'DELETE' });
      setUserStatus(me!.id, { emoji: null, text: null, expires_at: null });
    } catch (e: any) {
      toast('error', e.payload?.error || 'Could not clear status');
    }
  }

  async function snoozeFor(preset: SnoozePreset) {
    const until = resolveSnoozePreset(preset);
    setOpen(false);
    try { await saveDnd(until); toast('info', `Notifications snoozed for ${dndLabel()}`); setDndTick(x => x + 1); }
    catch { toast('error', 'Could not save snooze'); }
  }
  async function clearSnooze() {
    try { await saveDnd(null); toast('info', 'Snooze cleared'); setDndTick(x => x + 1); }
    catch { toast('error', 'Could not clear snooze'); }
  }

  async function doLogout() {
    try { await api('/api/auth/logout', { method: 'POST' }); } catch {}
    setToken(null);
    disconnectSocket();
    useStore.getState().clearAuth();
    navigate('/login');
  }

  function openSettings() {
    setOpen(false);
    setRightPanel('settings');
  }

  function openStatusEditor() {
    setOpen(false);
    setEditorOpen(true);
  }

  async function uploadAvatar(file: File) {
    if (!me) return;
    if (!file.type.startsWith('image/')) {
      toast('error', 'Pick an image file.');
      return;
    }
    try {
      const token = getToken();
      const fd = new FormData();
      fd.append('file', file);
      const r = await fetch('/api/me/avatar', {
        method: 'POST',
        body: fd,
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : undefined
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const data = await r.json();
      patchUser(me.id, { avatar_url: data.avatar_url });
      toast('success', 'Avatar updated.');
    } catch (e: any) {
      toast('error', e.message || 'Could not upload avatar');
    }
  }

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen(o => !o)}
        className="flex items-center gap-2 hover:bg-sj-panel2 px-1.5 py-0.5 rounded transition-colors"
        aria-haspopup="menu"
        aria-expanded={open}
        data-tip={`Signed in as ${me.email}`}
        data-tip-side="bottom"
      >
        <div className="relative">
          <Avatar user={me} size={32} />
          <span className="absolute -bottom-0.5 -right-0.5">
            <PresenceDot presence={myPresence} ringColor="#15151a" size={10} />
          </span>
        </div>
        <div className="hidden md:flex flex-col leading-tight text-xs text-left min-w-0">
          <span className="text-sj-text truncate max-w-[120px] flex items-center gap-1">
            <span className="truncate">{me.display_name}</span>
            {getLocalDndUntil() && <BellOff size={10} className="text-sj-warn shrink-0" aria-label="Snoozed" />}
          </span>
          <span className="text-sj-dim text-[10px] truncate max-w-[120px]">
            {getLocalDndUntil()
              ? `Snoozed · ${dndLabel()}`
              : myStatus.emoji || myStatus.text
                ? `${myStatus.emoji ?? ''} ${myStatus.text ?? ''}`.trim()
                : PRESENCE_LABEL[myPresence]}
          </span>
        </div>
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 top-full mt-1 z-30 w-72 bg-sj-panel border border-sj-border rounded-md shadow-pop overflow-hidden"
        >
          <div className="px-3 py-2 border-b border-sj-border">
            <div className="text-sm text-sj-text font-semibold truncate">{me.display_name}</div>
            <div className="text-[11px] text-sj-dim truncate font-mono">{me.email}</div>
          </div>

          {/* Status row */}
          <div className="p-2 border-b border-sj-border">
            <button
              onClick={openStatusEditor}
              role="menuitem"
              className="w-full flex items-center gap-2 px-2 py-2 rounded hover:bg-sj-panel2 text-left"
            >
              <span className="text-lg w-5 text-center">
                {myStatus.emoji || <Smile size={14} className="inline text-sj-muted" />}
              </span>
              <div className="flex-1 min-w-0">
                <div className="text-sm text-sj-text truncate">
                  {myStatus.text || 'Update your status'}
                </div>
                {me.status_expires_at && myStatus.emoji && (
                  <div className="text-[11px] text-sj-dim truncate">
                    Clears {new Date(me.status_expires_at).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}
                  </div>
                )}
              </div>
              {(myStatus.emoji || myStatus.text) && (
                <span
                  role="button"
                  tabIndex={0}
                  aria-label="Clear status"
                  className="p-1 text-sj-muted hover:text-sj-crimson rounded"
                  onClick={(e) => { e.stopPropagation(); clearStatus(); }}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); clearStatus(); } }}
                >
                  <Trash2 size={12} />
                </span>
              )}
            </button>
          </div>

          {/* Snooze / Do Not Disturb — combats notification overload */}
          <div className="p-1 border-b border-sj-border">
            <div className="px-2 py-1 flex items-center gap-1.5 text-[10px] uppercase tracking-wide text-sj-dim">
              <Moon size={11} /> Snooze notifications
            </div>
            {getLocalDndUntil() ? (
              <div className="px-2 py-1 flex items-center gap-2">
                <BellOff size={12} className="text-sj-warn" />
                <span className="flex-1 text-xs text-sj-text">On for {dndLabel()}</span>
                <button
                  type="button"
                  onClick={clearSnooze}
                  className="text-[11px] px-2 py-0.5 rounded border border-sj-border text-sj-muted hover:text-sj-text hover:bg-sj-panel2"
                >
                  Turn off
                </button>
              </div>
            ) : (
              <div className="px-2 py-1 grid grid-cols-2 gap-1">
                {([['30m','30 min'],['1h','1 hour'],['4h','4 hours'],['today','Until end of day'],['tomorrow','Until tomorrow 8 am']] as [SnoozePreset,string][]).map(([k,label]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => snoozeFor(k)}
                    className="text-[11px] px-2 py-1 rounded text-left text-sj-muted hover:bg-sj-panel2 hover:text-sj-text"
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Presence options */}
          <div className="p-1 border-b border-sj-border">
            {PRESENCE_OPTIONS.map(opt => {
              const active = opt.value === myPresence;
              return (
                <button
                  key={opt.value}
                  role="menuitemradio"
                  aria-checked={active}
                  onClick={() => setPres(opt.value)}
                  className={`w-full flex items-center gap-2 px-2 py-1.5 rounded text-sm ${
                    active ? 'bg-sj-panel2 text-sj-text' : 'text-sj-muted hover:bg-sj-panel2 hover:text-sj-text'
                  }`}
                >
                  <PresenceDot presence={opt.value} size={9} />
                  <span className="flex-1 text-left">
                    <span className="text-sj-text">{opt.label}</span>
                    <span className="text-sj-dim text-[11px] ml-1.5">{opt.description}</span>
                  </span>
                  {active && <Check size={13} className="text-sj-crimson" />}
                </button>
              );
            })}
          </div>

          {/* Actions */}
          <div className="p-1">
            <button
              role="menuitem"
              onClick={() => { setOpen(false); fileRef.current?.click(); }}
              className="w-full flex items-center gap-2 px-2 py-1.5 rounded text-sm text-sj-muted hover:bg-sj-panel2 hover:text-sj-text"
            >
              <Camera size={14} /> Change photo
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) uploadAvatar(f);
                e.target.value = '';
              }}
            />
            <button
              role="menuitem"
              onClick={() => { setOpen(false); setRightPanel('saved'); }}
              className="w-full flex items-center gap-2 px-2 py-1.5 rounded text-sm text-sj-muted hover:bg-sj-panel2 hover:text-sj-text"
            >
              <Bookmark size={14} /> Saved messages
            </button>
            <button
              role="menuitem"
              onClick={openSettings}
              className="w-full flex items-center gap-2 px-2 py-1.5 rounded text-sm text-sj-muted hover:bg-sj-panel2 hover:text-sj-text"
            >
              <Settings size={14} /> Account settings
            </button>
            <button
              role="menuitem"
              onClick={doLogout}
              className="w-full flex items-center gap-2 px-2 py-1.5 rounded text-sm text-sj-muted hover:bg-sj-panel2 hover:text-sj-crimson"
            >
              <LogOut size={14} /> Sign out
            </button>
          </div>
        </div>
      )}

      <StatusEditor open={editorOpen} onClose={() => setEditorOpen(false)} />
    </div>
  );
}
