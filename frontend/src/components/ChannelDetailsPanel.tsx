import { useEffect, useMemo, useState } from 'react';
import { useStore, Channel, Classification, User } from '../lib/store';
import { api } from '../lib/api';
import { effectivePresence, effectiveStatus } from '../lib/userStatus';
import { PresenceDot } from './ui/PresenceDot';
import { Avatar } from './ui/Avatar';
import { CLASSIFICATION_COLORS, CLASSIFICATION_LABEL } from '../lib/classification';
import { publishKeyToMember, rekeyChannel } from '../lib/e2ee';
import {
  Info, Users, UserPlus, X, ShieldCheck, Check, Loader2, Archive, LogOut, AlertTriangle, Search
} from 'lucide-react';

type Tab = 'info' | 'people';

interface Member { user_id: string; display_name: string; has_public_key: boolean; is_guest?: boolean; home_workspace?: string | null; }

const CLASS_OPTIONS: Classification[] = ['PUBLIC', 'INTERNAL', 'CONFIDENTIAL', 'CUI', 'EAR', 'ITAR', 'SECRET'];

const AVATAR_HUES = ['#7c3aed', '#0ea5e9', '#10b981', '#f59e0b', '#ec4899', '#ef4444', '#22d3ee'];
function avatarColor(id: string) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return AVATAR_HUES[h % AVATAR_HUES.length];
}

export function ChannelDetailsPanel() {
  const activeChannelId = useStore(s => s.activeChannelId);
  const channel = useStore(s => s.channels.find(c => c.id === activeChannelId));
  const me = useStore(s => s.user);
  const permissions = useStore(s => s.permissions);

  const [tab, setTab] = useState<Tab>('info');

  if (!channel || !me) {
    return <div className="p-6 text-center text-sj-muted text-sm">No channel selected.</div>;
  }

  return (
    <div className="flex-1 overflow-hidden flex flex-col">
      <div className="flex border-b border-sj-border text-xs font-medium shrink-0">
        <TabBtn label="Info"   icon={<Info size={13} />}  active={tab==='info'}   onClick={() => setTab('info')} />
        <TabBtn label="People" icon={<Users size={13} />} active={tab==='people'} onClick={() => setTab('people')} />
      </div>
      <div className="flex-1 overflow-y-auto">
        {tab === 'info'   && <InfoTab channel={channel} permissions={permissions} />}
        {tab === 'people' && <PeopleTab channel={channel} meId={me.id} />}
      </div>
    </div>
  );
}

function TabBtn({ label, icon, active, onClick }:
                { label: string; icon: React.ReactNode; active: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick}
      className={`flex-1 px-3 py-2 flex items-center justify-center gap-1.5 transition-colors ${
        active ? 'text-sj-text bg-sj-panel2 border-b-2 border-sj-crimson -mb-px'
               : 'text-sj-muted hover:text-sj-text hover:bg-sj-panel2/60'
      }`}>{icon}{label}</button>
  );
}

// ---------- Info ---------------------------------------------------------
function InfoTab({ channel, permissions }: { channel: Channel; permissions: Set<string> }) {
  const toast = useStore(s => s.toast);
  const patchChannel = useStore(s => s.patchChannel);
  const setRightPanel = useStore(s => s.setRightPanel);
  const setActiveChannel = useStore(s => s.setActiveChannel);

  const isAdmin = permissions.has('workspace.admin');
  const canEditSensitive = isAdmin || permissions.has('classification.set');

  const [name, setName]       = useState(channel.display_name);
  const [topic, setTopic]     = useState(channel.topic ?? '');
  const [purpose, setPurpose] = useState(channel.purpose ?? '');
  const [classification, setClassification] = useState<Classification>(channel.classification);
  const [retention, setRetention] = useState<string>('');  // empty = no change
  const [busy, setBusy] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    setName(channel.display_name);
    setTopic(channel.topic ?? '');
    setPurpose(channel.purpose ?? '');
    setClassification(channel.classification);
    setRetention('');
  }, [channel.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const dirty =
    name !== channel.display_name ||
    topic !== (channel.topic ?? '') ||
    purpose !== (channel.purpose ?? '') ||
    classification !== channel.classification ||
    retention.trim() !== '';

  async function save() {
    if (!dirty || busy) return;
    setBusy(true);
    try {
      const patch: any = {};
      if (name !== channel.display_name) patch.display_name = name;
      if (topic !== (channel.topic ?? '')) patch.topic = topic || null;
      if (purpose !== (channel.purpose ?? '')) patch.purpose = purpose || null;
      if (canEditSensitive && classification !== channel.classification) patch.classification = classification;
      if (canEditSensitive && retention.trim() !== '') {
        const n = Number(retention);
        if (Number.isFinite(n) && n > 0) patch.retention_days = n;
      }
      await api(`/api/channels/${channel.id}`, { method: 'PATCH', body: JSON.stringify(patch) });
      patchChannel(channel.id, patch);
      toast('success', 'Channel updated.');
    } catch (e: any) {
      toast('error', e.payload?.error || 'Could not update channel');
    } finally {
      setBusy(false);
    }
  }

  async function archive() {
    if (!confirm(`Archive #${channel.display_name}? It will be hidden from the sidebar; messages are preserved.`)) return;
    setArchiving(true);
    try {
      await api(`/api/channels/${channel.id}/archive`, { method: 'POST' });
      // After archive, leave the panel + reset to no active channel.
      setRightPanel('none');
      setActiveChannel(null);
      toast('success', 'Channel archived.');
    } catch (e: any) {
      toast('error', e.payload?.error || 'Could not archive channel');
    } finally {
      setArchiving(false);
    }
  }

  async function leave() {
    if (!confirm(`Leave #${channel.display_name}? You won't see new messages.`)) return;
    setLeaving(true);
    try {
      await api(`/api/channels/${channel.id}/leave`, { method: 'POST' });
      setRightPanel('none');
      setActiveChannel(null);
      toast('success', 'You left the channel.');
    } catch (e: any) {
      toast('error', e.payload?.error || 'Could not leave channel');
    } finally {
      setLeaving(false);
    }
  }

  return (
    <div className="p-3 space-y-4 text-sm">
      <Field label="Channel name">
        <input value={name} onChange={e => setName(e.target.value)}
          className="w-full px-2 py-1.5 bg-sj-panel2 border border-sj-border rounded text-sm focus:outline-none focus:border-sj-crimson" />
      </Field>

      <Field label="Topic" hint="A short description shown in the header.">
        <input value={topic} onChange={e => setTopic(e.target.value)}
          placeholder="What is this channel about right now?"
          className="w-full px-2 py-1.5 bg-sj-panel2 border border-sj-border rounded text-sm focus:outline-none focus:border-sj-crimson" />
      </Field>

      <Field label="Purpose" hint="Longer description. Shown in channel info only.">
        <textarea value={purpose} onChange={e => setPurpose(e.target.value)} rows={3}
          placeholder="Why does this channel exist?"
          className="w-full px-2 py-1.5 bg-sj-panel2 border border-sj-border rounded text-sm focus:outline-none focus:border-sj-crimson resize-none" />
      </Field>

      <Field label="Classification">
        <div className="flex flex-wrap gap-1.5">
          {CLASS_OPTIONS.map(c => {
            const color = CLASSIFICATION_COLORS[c];
            const selected = classification === c;
            return (
              <button
                key={c}
                disabled={!canEditSensitive}
                onClick={() => setClassification(c)}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] border ${
                  selected ? 'text-white' : 'text-sj-muted'
                } ${canEditSensitive ? 'hover:opacity-100' : 'opacity-70 cursor-not-allowed'}`}
                style={{
                  background: selected ? color : `${color}22`,
                  borderColor: selected ? color : `${color}55`,
                  color: selected ? '#fff' : color
                }}
                title={CLASSIFICATION_LABEL[c]}
              >
                {c}{selected && <Check size={11} />}
              </button>
            );
          })}
        </div>
        {!canEditSensitive && <p className="mt-1 text-[11px] text-sj-dim">Workspace admins can change classification.</p>}
      </Field>

      <Field label="Retention (days)" hint="Messages older than this are purged. Empty keeps current value.">
        <input value={retention} onChange={e => setRetention(e.target.value)}
          type="number" min={1} max={36500}
          disabled={!canEditSensitive}
          placeholder={channel.retention_days != null ? String(channel.retention_days) : 'workspace default'}
          className="w-full px-2 py-1.5 bg-sj-panel2 border border-sj-border rounded text-sm focus:outline-none focus:border-sj-crimson disabled:opacity-50" />
      </Field>

      <div className="flex justify-end">
        <button
          onClick={save}
          disabled={!dirty || busy}
          className="px-3 py-1.5 text-xs bg-sj-crimson hover:bg-sj-crimson_d disabled:opacity-40 text-white rounded inline-flex items-center gap-1.5"
        >
          {busy ? <><Loader2 size={12} className="animate-spin" /> Saving…</> : 'Save changes'}
        </button>
      </div>

      <div className="pt-3 border-t border-sj-border space-y-2">
        {channel.type !== 'direct' && (
          <button onClick={leave} disabled={leaving}
            className="w-full px-3 py-2 text-xs text-sj-muted hover:text-sj-crimson border border-sj-border rounded inline-flex items-center justify-center gap-1.5 disabled:opacity-50">
            <LogOut size={12} /> {leaving ? 'Leaving…' : 'Leave channel'}
          </button>
        )}
        {isAdmin && channel.type !== 'direct' && (
          <button onClick={archive} disabled={archiving}
            className="w-full px-3 py-2 text-xs text-amber-300 hover:text-amber-100 border border-amber-700/50 bg-amber-900/20 rounded inline-flex items-center justify-center gap-1.5 disabled:opacity-50">
            <Archive size={12} /> {archiving ? 'Archiving…' : 'Archive channel'}
          </button>
        )}
      </div>
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="section-heading block mb-1">{label}</label>
      {children}
      {hint && <p className="mt-1 text-[11px] text-sj-dim">{hint}</p>}
    </div>
  );
}

// ---------- People -------------------------------------------------------
function PeopleTab({ channel, meId }: { channel: Channel; meId: string }) {
  const usersById = useStore(s => s.usersById);
  const presence = useStore(s => s.presence);
  const toast = useStore(s => s.toast);
  const [members, setMembers] = useState<Member[]>([]);
  const [loading, setLoading] = useState(true);
  const [adderOpen, setAdderOpen] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const r = await api<{ members: Member[] }>(`/api/channels/${channel.id}/members`);
      setMembers(r.members);
    } catch (e: any) {
      toast('error', e.payload?.error || 'Could not load members');
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { load(); }, [channel.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function removeMember(userId: string) {
    if (channel.type === 'direct') return;
    const msg = channel.e2ee_enabled
      ? `Remove this person from #${channel.display_name}? This will re-key the channel so they can't read new messages.`
      : `Remove this person from #${channel.display_name}?`;
    if (!confirm(msg)) return;
    try {
      await api(`/api/channels/${channel.id}/members/${userId}`, { method: 'DELETE' });
      // For E2EE channels, follow up with a re-key so the removed user is locked out of future content.
      if (channel.e2ee_enabled) {
        const members = await api<{ members: Member[] }>(`/api/channels/${channel.id}/members`);
        const remainingIds = members.members.map(m => m.user_id);
        try {
          const newV = await rekeyChannel(channel.id, meId, remainingIds);
          toast('success', `Member removed. Channel re-keyed to version ${newV}.`);
        } catch (e: any) {
          toast('warn', `Member removed but re-key failed: ${e?.message ?? e}. They may still read new messages until re-key succeeds.`);
        }
      } else {
        toast('success', 'Member removed.');
      }
      load();
    } catch (e: any) {
      toast('error', e.payload?.error || 'Could not remove member');
    }
  }

  return (
    <div className="p-3 space-y-3 text-sm">
      {channel.type !== 'direct' && (
        <div className="space-y-2">
          <button
            onClick={() => setAdderOpen(true)}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs bg-sj-panel2 hover:bg-sj-panel3 border border-sj-border rounded text-sj-muted hover:text-sj-text"
          >
            <UserPlus size={12} /> Add people
          </button>
          {!channel.is_guest && (
            <button
              onClick={async () => {
                const email = window.prompt(
                  'Invite a user from another company.\n\nEnter the email address of an existing Whysper user. They\'ll get access to this channel only, not your workspace.'
                );
                if (!email) return;
                try {
                  const r = await api<{ email: string; display_name: string; is_guest: boolean }>(
                    `/api/channels/${channel.id}/guests`,
                    { method: 'POST', body: JSON.stringify({ email }) }
                  );
                  toast(r.is_guest ? 'success' : 'info',
                    r.is_guest
                      ? `${r.display_name} added as guest.`
                      : `${r.display_name} added as a normal member (same workspace).`
                  );
                  // Refresh member list.
                  api<{ members: Member[] }>(`/api/channels/${channel.id}/members`).then(x => setMembers(x.members));
                } catch (e: any) {
                  toast('error', e.payload?.error === 'user_not_found'
                    ? 'No Whysper user with that email — invite them to a workspace first.'
                    : e.payload?.error || 'Could not invite guest');
                }
              }}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs bg-sj-panel2 hover:bg-violet-950/40 border border-sj-border hover:border-violet-700/60 rounded text-sj-muted hover:text-violet-200"
            >
              <Users size={12} /> Invite from another workspace
            </button>
          )}
        </div>
      )}

      {channel.e2ee_enabled && (
        <div className="flex items-start gap-1.5 px-2 py-1.5 rounded border border-cyan-700/50 bg-cyan-950/30 text-[11px] text-cyan-200">
          <ShieldCheck size={12} className="mt-0.5 shrink-0" />
          <span>Encrypted channel — adding a member wraps the channel key for them. Removed members keep access to messages they already saw (re-key coming soon).</span>
        </div>
      )}

      <div className="text-[11px] uppercase tracking-wide text-sj-dim font-mono">
        {loading ? 'Loading…' : `${members.length} member${members.length === 1 ? '' : 's'}`}
      </div>

      <ul className="space-y-1">
        {members.map(m => {
          const u = usersById[m.user_id];
          const p = u ? effectivePresence(u, presence[m.user_id]) : 'offline';
          const status = u ? effectiveStatus(u) : { emoji: null, text: null };
          const canRemove = channel.type !== 'direct' && m.user_id !== meId;
          return (
            <li key={m.user_id} className="flex items-center gap-3 px-2 py-1.5 rounded hover:bg-sj-panel2">
              <div className="relative shrink-0">
                <Avatar user={u} fallbackId={m.user_id} fallbackInitial={m.display_name[0]} size={32} />
                <span className="absolute -bottom-0.5 -right-0.5">
                  <PresenceDot presence={p} ringColor="#15151a" />
                </span>
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-sm text-sj-text truncate flex items-center gap-1.5">
                  <span className="truncate">{u?.display_name ?? m.display_name}</span>
                  {m.user_id === meId && <span className="text-[10px] text-sj-dim">(you)</span>}
                  {m.is_guest && (
                    <span
                      data-tip={m.home_workspace ? `Guest from ${m.home_workspace}` : 'Guest from another workspace'}
                      className="text-[9px] font-semibold uppercase tracking-wide px-1 rounded text-violet-300 bg-violet-950/40 border border-violet-700/40"
                    >
                      Guest
                    </span>
                  )}
                  {status.emoji && <span className="text-xs text-sj-dim shrink-0">{status.emoji}</span>}
                  {!m.has_public_key && channel.e2ee_enabled && (
                    <span data-tip="No encryption key published" className="ml-1 text-amber-400">
                      <AlertTriangle size={11} />
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-sj-dim truncate">
                  {m.is_guest && m.home_workspace ? `${m.home_workspace} · ` : ''}{status.text || u?.email}
                </div>
              </div>
              {canRemove && (
                <button
                  onClick={() => removeMember(m.user_id)}
                  data-tip="Remove from channel"
                  className="p-1 text-sj-muted hover:text-sj-crimson rounded"
                  aria-label="Remove from channel"
                >
                  <X size={13} />
                </button>
              )}
            </li>
          );
        })}
      </ul>

      <AddPeople
        open={adderOpen}
        channel={channel}
        existing={members.map(m => m.user_id)}
        onClose={() => setAdderOpen(false)}
        onAdded={() => { setAdderOpen(false); load(); }}
      />
    </div>
  );
}

function AddPeople({ open, channel, existing, onClose, onAdded }:
  { open: boolean; channel: Channel; existing: string[]; onClose: () => void; onAdded: () => void }) {
  const usersById = useStore(s => s.usersById);
  const me = useStore(s => s.user);
  const toast = useStore(s => s.toast);
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (open) { setQ(''); setSelected(new Set()); } }, [open]);

  const existingSet = useMemo(() => new Set(existing), [existing]);

  const candidates: User[] = useMemo(() => {
    const all = Object.values(usersById)
      .filter(u => u.id !== me?.id && !existingSet.has(u.id));
    if (!q.trim()) return all.slice(0, 20);
    const needle = q.trim().toLowerCase();
    return all.filter(u =>
      u.display_name?.toLowerCase().includes(needle) ||
      u.email?.toLowerCase().includes(needle) ||
      u.username?.toLowerCase().includes(needle)
    ).slice(0, 20);
  }, [q, usersById, me?.id, existingSet]);

  function toggle(id: string) {
    setSelected(prev => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id); else n.add(id);
      return n;
    });
  }

  async function add() {
    if (busy || selected.size === 0 || !me) return;
    setBusy(true);
    const ids = Array.from(selected);
    try {
      await api(`/api/channels/${channel.id}/members`, {
        method: 'POST', body: JSON.stringify({ user_ids: ids })
      });
      // E2EE: also publish a wrapped key for each new member so they can decrypt.
      if (channel.e2ee_enabled) {
        for (const id of ids) {
          try { await publishKeyToMember(channel.id, me.id, id); }
          catch { /* member may not have a public key — warned below */ }
        }
      }
      onAdded();
    } catch (e: any) {
      toast('error', e.payload?.error || 'Could not add members');
    } finally {
      setBusy(false);
    }
  }

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-24 bg-black/60 backdrop-blur-sm animate-fadeIn"
      onClick={onClose}
      role="presentation"
      onKeyDown={e => { if (e.key === 'Escape') onClose(); }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Add people"
        className="w-full max-w-md bg-sj-panel border border-sj-border rounded-lg shadow-pop overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        <header className="h-12 px-4 flex items-center justify-between border-b border-sj-border">
          <span className="font-display font-semibold text-sm">Add people to #{channel.display_name}</span>
          <button onClick={onClose} className="p-1 text-sj-muted hover:text-sj-text" aria-label="Close"><X size={14} /></button>
        </header>
        <div className="p-3">
          <div className="flex items-center gap-2 px-2 py-1.5 bg-sj-panel2 border border-sj-border rounded">
            <Search size={13} className="text-sj-muted" />
            <input
              autoFocus
              value={q}
              onChange={e => setQ(e.target.value)}
              placeholder="Search by name, username, or email…"
              className="flex-1 bg-transparent text-sm focus:outline-none placeholder-sj-dim"
            />
          </div>
          <div className="mt-2 max-h-72 overflow-y-auto border border-sj-border rounded">
            {candidates.length === 0 && <div className="px-3 py-3 text-xs text-sj-dim">No matches</div>}
            {candidates.map(u => {
              const on = selected.has(u.id);
              return (
                <button
                  key={u.id}
                  onClick={() => toggle(u.id)}
                  className={`w-full px-3 py-1.5 flex items-center gap-2 text-left text-sm ${
                    on ? 'bg-sj-panel2 text-sj-text' : 'hover:bg-sj-panel2 text-sj-muted'
                  }`}
                >
                  <span className="text-sj-text">{u.display_name}</span>
                  <span className="text-[11px] text-sj-dim">@{u.username}</span>
                  {on && <Check size={13} className="ml-auto text-sj-crimson" />}
                </button>
              );
            })}
          </div>
        </div>
        <footer className="flex items-center justify-end gap-2 px-4 py-3 border-t border-sj-border">
          <button onClick={onClose} className="px-3 py-1.5 text-xs text-sj-muted hover:text-sj-text">Cancel</button>
          <button
            onClick={add}
            disabled={busy || selected.size === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs bg-sj-crimson hover:bg-sj-crimson_d disabled:opacity-40 text-white rounded"
          >
            {busy ? <><Loader2 size={12} className="animate-spin" /> Adding…</> : `Add ${selected.size || ''}`}
          </button>
        </footer>
      </div>
    </div>
  );
}
