import { useEffect, useState } from 'react';
import { useStore, Channel } from '../lib/store';
import { api } from '../lib/api';
import { provisionChannelForSelf, publishKeyToMember } from '../lib/e2ee';
import { X, ShieldCheck, Loader2, Lock, AlertTriangle } from 'lucide-react';

interface Props {
  open: boolean;
  channel: Channel;
  onClose: () => void;
}

interface Member {
  user_id: string;
  display_name: string;
  has_public_key: boolean;
}

export function GoPrivateConfirm({ open, channel, onClose }: Props) {
  const me = useStore(s => s.user);
  const usersById = useStore(s => s.usersById);
  const setChannels = useStore(s => s.setChannels);
  const toast = useStore(s => s.toast);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [loadingMembers, setLoadingMembers] = useState(false);

  const isDm = channel.type === 'direct';
  const peerName = (isDm && channel.peer_user_id)
    ? (usersById[channel.peer_user_id]?.display_name ?? 'this person')
    : '';
  const titleSubject = isDm ? `with ${peerName}` : `in #${channel.display_name}`;

  // Load members on open so we can both wrap for everyone and warn about
  // members who haven't published a public key yet.
  useEffect(() => {
    if (!open) return;
    setErr(null);
    setLoadingMembers(true);
    api<{ members: Member[] }>(`/api/channels/${channel.id}/members`)
      .then(r => setMembers(r.members))
      .catch(() => setMembers([]))
      .finally(() => setLoadingMembers(false));
  }, [open, channel.id]);

  const others = members.filter(m => m.user_id !== me?.id);
  const blockers = others.filter(m => !m.has_public_key);
  const canProceed = !loadingMembers && blockers.length === 0;

  async function goPrivate() {
    if (busy || !me || !canProceed) return;
    setBusy(true); setErr(null);
    try {
      // 1) Server flips e2ee_enabled. The all-keys-present check will mirror our local one.
      await api(`/api/channels/${channel.id}/encryption`, {
        method: 'PATCH', body: JSON.stringify({ enabled: true })
      });
      // 2) Generate the channel key + wrap for self (caches the key locally).
      await provisionChannelForSelf(channel.id, me.id);
      // 3) Wrap and publish for every other member.
      for (const m of others) {
        await publishKeyToMember(channel.id, me.id, m.user_id);
      }
      // 4) Refresh channel list so the secure-mode theme kicks in locally too.
      const r = await api<{ channels: Channel[] }>('/api/channels');
      setChannels(r.channels);
      toast('success', isDm
        ? `This conversation is now end-to-end encrypted.`
        : `#${channel.display_name} is now end-to-end encrypted.`);
      onClose();
    } catch (e: any) {
      const code = e.payload?.error ?? e.message;
      if (code === 'members_missing_keys') {
        const names = (e.payload?.missing ?? []).map((u: any) => u.display_name).join(', ');
        setErr(`These members haven't published an encryption key yet: ${names}. Ask them to open Whysper once, then try again.`);
      } else if (code === 'unsupported_channel_type') {
        setErr('Encryption can only be enabled in-place on direct or private channels.');
      } else {
        setErr(e.payload?.message || e.payload?.error || e.message || 'Could not enable encryption');
      }
    } finally {
      setBusy(false);
    }
  }

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm animate-fadeIn"
      onClick={onClose}
      onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Make this conversation private"
        className="w-full max-w-md bg-sj-panel border border-cyan-700/60 rounded-lg shadow-pop overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        <header className="h-12 px-4 flex items-center justify-between border-b border-cyan-900/50 bg-cyan-950/30">
          <span className="font-display font-semibold text-sm inline-flex items-center gap-2 text-cyan-200">
            <Lock size={14} /> Go private {titleSubject}
          </span>
          <button onClick={onClose} className="p-1 text-sj-muted hover:text-sj-text" aria-label="Close">
            <X size={14} />
          </button>
        </header>

        <div className="p-4 space-y-3">
          <div className="flex gap-3">
            <span className="shrink-0 w-9 h-9 rounded bg-cyan-500/15 border border-cyan-700/40 text-cyan-300 flex items-center justify-center">
              <ShieldCheck size={18} />
            </span>
            <div className="text-sm leading-relaxed text-sj-text">
              {isDm ? (
                <>From this point, messages between you and <span className="font-semibold">{peerName}</span> are encrypted in your browser. The server stores only ciphertext — no admin, no auditor, and no integration can read them.</>
              ) : (
                <>From this point, every message in <span className="font-semibold">#{channel.display_name}</span> is encrypted in members' browsers. The server stores only ciphertext — no admin, no auditor, and no integration can read them.</>
              )}
            </div>
          </div>

          {!isDm && others.length > 0 && (
            <div className="text-xs text-sj-muted">
              {others.length} other member{others.length === 1 ? '' : 's'} will get a wrapped key.
            </div>
          )}

          {loadingMembers && (
            <div className="text-xs text-sj-muted flex items-center gap-1.5">
              <Loader2 size={12} className="animate-spin" /> Checking members…
            </div>
          )}

          {!loadingMembers && blockers.length > 0 && (
            <div className="text-xs px-3 py-2 rounded border border-amber-700/50 bg-amber-900/30 text-amber-200 flex items-start gap-2">
              <AlertTriangle size={13} className="mt-0.5 shrink-0" />
              <span>
                These members need to sign in once so their encryption key can be published:&nbsp;
                <span className="font-semibold">{blockers.map(b => b.display_name).join(', ')}</span>.
              </span>
            </div>
          )}

          <ul className="text-xs text-sj-muted space-y-1.5 list-disc pl-5">
            <li>Messages already sent here stay readable as they are — you'll see a marker where encryption begins.</li>
            <li>AI assistance is disabled inside encrypted conversations. Attachments are encrypted with the same key as messages.</li>
            <li>This change can&apos;t be undone &mdash; you can&apos;t turn encryption off later.</li>
            {!isDm && <li>Anyone added later needs their own wrapped key (a member with the key has to publish it).</li>}
          </ul>

          {err && (
            <div className="text-xs px-3 py-2 rounded border border-red-700/50 bg-red-900/30 text-red-200">
              {err}
            </div>
          )}
        </div>

        <footer className="flex items-center justify-end gap-2 px-4 py-3 border-t border-cyan-900/50">
          <button onClick={onClose} className="px-3 py-1.5 text-xs text-sj-muted hover:text-sj-text">Cancel</button>
          <button
            onClick={goPrivate}
            disabled={busy || !canProceed}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white rounded"
          >
            {busy ? <><Loader2 size={12} className="animate-spin" /> Enabling…</> : <><ShieldCheck size={12} /> Go private</>}
          </button>
        </footer>
      </div>
    </div>
  );
}
