import { useStore, Channel } from '../lib/store';
import { api } from '../lib/api';
import { effectivePresence, effectiveStatus } from '../lib/userStatus';
import { PresenceDot, PRESENCE_LABEL } from './ui/PresenceDot';
import { Avatar } from './ui/Avatar';
import { X, MessageSquare, Mail, Shield, Briefcase } from 'lucide-react';

export function ProfileSheet() {
  const profileUserId = useStore(s => s.profileUserId);
  const setProfileUser = useStore(s => s.setProfileUser);
  const usersById = useStore(s => s.usersById);
  const presenceMap = useStore(s => s.presence);
  const me = useStore(s => s.user);
  const setChannels = useStore(s => s.setChannels);
  const setActiveChannel = useStore(s => s.setActiveChannel);
  const toast = useStore(s => s.toast);

  if (!profileUserId) return null;
  const u = usersById[profileUserId];
  if (!u) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm" onClick={() => setProfileUser(null)}>
        <div className="bg-sj-panel border border-sj-border rounded-lg p-6 text-sm text-sj-muted">User not found</div>
      </div>
    );
  }

  const p = effectivePresence(u, presenceMap[u.id]);
  const status = effectiveStatus(u);
  const isMe = me?.id === u.id;

  async function startDm() {
    if (!u) return;
    try {
      const ch = await api<Channel>(`/api/dm/${u.id}`, { method: 'POST' });
      const r = await api<{ channels: Channel[] }>('/api/channels');
      setChannels(r.channels);
      setActiveChannel(ch.id);
      setProfileUser(null);
    } catch (e: any) {
      toast('error', e.payload?.error || 'Could not open DM');
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm animate-fadeIn"
      onClick={() => setProfileUser(null)}
      onKeyDown={(e) => { if (e.key === 'Escape') setProfileUser(null); }}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Profile"
        className="w-full max-w-sm bg-sj-panel border border-sj-border rounded-lg shadow-pop overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        <header className="h-12 px-4 flex items-center justify-between border-b border-sj-border">
          <span className="font-display font-semibold text-sm">Profile</span>
          <button onClick={() => setProfileUser(null)} className="p-1 text-sj-muted hover:text-sj-text" aria-label="Close">
            <X size={14} />
          </button>
        </header>

        <div className="p-5 space-y-4">
          <div className="flex items-center gap-3">
            <div className="relative">
              <Avatar user={u} size={64} rounded="lg" />
              <span className="absolute -bottom-0.5 -right-0.5">
                <PresenceDot presence={p} ringColor="#15151a" size={11} />
              </span>
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-lg font-display font-semibold text-sj-text truncate">{u.display_name}</div>
              <div className="text-xs text-sj-dim font-mono truncate">@{u.username}</div>
              <div className="text-xs text-sj-muted mt-0.5">{PRESENCE_LABEL[p]}</div>
            </div>
          </div>

          {(status.emoji || status.text) && (
            <div className="px-3 py-2 rounded border border-sj-border bg-sj-panel2 text-sm text-sj-text flex items-center gap-2">
              {status.emoji && <span className="text-base">{status.emoji}</span>}
              <span className="flex-1">{status.text}</span>
            </div>
          )}

          <dl className="space-y-1.5 text-sm">
            {u.title && (
              <div className="flex items-center gap-2">
                <Briefcase size={13} className="text-sj-dim" />
                <span className="text-sj-text">{u.title}</span>
              </div>
            )}
            <div className="flex items-center gap-2">
              <Mail size={13} className="text-sj-dim" />
              <span className="text-sj-text font-mono text-xs break-all">{u.email}</span>
            </div>
            {u.clearance_level && (
              <div className="flex items-center gap-2">
                <Shield size={13} className="text-sj-dim" />
                <span className="text-sj-text text-xs uppercase tracking-wide">{u.clearance_level}</span>
              </div>
            )}
          </dl>

          {!isMe && (
            <button
              onClick={startDm}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-sj-crimson hover:bg-sj-crimson_d text-white rounded text-sm"
            >
              <MessageSquare size={14} /> Send a direct message
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
