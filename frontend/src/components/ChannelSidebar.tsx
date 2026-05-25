import { useState } from 'react';
import { useStore, Channel } from '../lib/store';
import { CLASSIFICATION_COLORS } from '../lib/classification';
import { Hash, Lock, MessageSquare, Plus, ChevronDown, ChevronRight, UserPlus, ShieldCheck, Star, AlertTriangle, Users } from 'lucide-react';
import { Badge } from './ui/Badge';
import { Skeleton } from './ui/Skeleton';
import { NewDmModal } from './NewDmModal';
import { NewChannelModal } from './NewChannelModal';
import { CompanySwitcher } from './CompanySwitcher';
import { PresenceDot } from './ui/PresenceDot';
import { effectivePresence, effectiveStatus } from '../lib/userStatus';
import { api } from '../lib/api';

type SectionKey = 'starred' | 'public' | 'private' | 'direct' | 'shared';

const SECTION_LABEL: Record<SectionKey, string> = {
  starred: 'Starred',
  public: 'Channels',
  private: 'Private',
  direct: 'Direct messages',
  shared: 'Shared with you'
};

export function ChannelSidebar() {
  const channels = useStore(s => s.channels);
  const channelsLoaded = useStore(s => s.channelsLoaded);
  const activeChannelId = useStore(s => s.activeChannelId);
  const setActiveChannel = useStore(s => s.setActiveChannel);
  const sidebarOpen = useStore(s => s.sidebarOpen);
  const setSidebarOpen = useStore(s => s.setSidebarOpen);
  const [collapsed, setCollapsed] = useState<Record<SectionKey, boolean>>({
    starred: false, public: false, private: false, direct: false, shared: false
  });
  const setChannelStarred = useStore(s => s.setChannelStarred);
  const toast = useStore(s => s.toast);
  const [dmModalOpen, setDmModalOpen] = useState(false);
  const [channelModalOpen, setChannelModalOpen] = useState(false);
  const usersById = useStore(s => s.usersById);
  const presence = useStore(s => s.presence);

  // Starred channels are surfaced into their own section but still appear in
  // their natural section below so power-users keep an unfiltered view.
  // Guest channels (cross-org) collapse into "Shared" and are *removed*
  // from the per-type sections — they don't belong to the active workspace's
  // public/private lists.
  const grouped: Record<SectionKey, Channel[]> = {
    starred: channels.filter(c => !!c.starred),
    public:  channels.filter(c => c.type === 'public'  && !c.is_guest),
    private: channels.filter(c => c.type === 'private' && !c.is_guest),
    direct:  channels.filter(c => (c.type === 'direct' || c.type === 'group_dm') && !c.is_guest),
    shared:  channels.filter(c => !!c.is_guest)
  };

  async function toggleStar(channel: Channel) {
    const next = !channel.starred;
    setChannelStarred(channel.id, next); // optimistic
    try {
      await api(`/api/channels/${channel.id}/star`, {
        method: 'PATCH',
        body: JSON.stringify({ starred: next })
      });
    } catch (e: any) {
      setChannelStarred(channel.id, !next); // rollback
      toast('error', e.payload?.error || 'Could not update star');
    }
  }

  function Item({ channel }: { channel: Channel }) {
    const active = channel.id === activeChannelId;
    const isDm = channel.type === 'direct';
    const peer = isDm && channel.peer_user_id ? usersById[channel.peer_user_id] : undefined;
    const peerPresence = peer ? effectivePresence(peer, presence[peer.id]) : null;
    const peerStatusEmoji = peer ? effectiveStatus(peer).emoji : null;

    const Icon = channel.type === 'private'
      ? Lock
      : channel.type === 'public'
        ? Hash
        : MessageSquare;
    const label = isDm
      ? (peer?.display_name ?? channel.display_name ?? 'Direct message')
      : channel.display_name;

    const unread = channel.unread_count ?? 0;
    const mentions = channel.mention_count ?? 0;
    const hasUnread = unread > 0 || mentions > 0;
    const showClassChip = !['PUBLIC', 'INTERNAL'].includes(channel.classification);
    const classColor = CLASSIFICATION_COLORS[channel.classification];

    return (
      <button
        type="button"
        onClick={() => { setActiveChannel(channel.id); setSidebarOpen(false); }}
        aria-current={active ? 'page' : undefined}
        className={`group w-full flex items-center gap-2 pl-3 pr-2 py-[5px] rounded transition-colors ${
          active
            ? 'active-channel text-sj-text'
            : hasUnread
              ? 'text-sj-text hover:bg-sj-panel2 font-semibold'
              : 'text-sj-muted hover:bg-sj-panel2 hover:text-sj-text'
        }`}
      >
        {isDm && peerPresence ? (
          <PresenceDot presence={peerPresence} size={8} className="shrink-0" />
        ) : (
          <Icon size={14} className="shrink-0" />
        )}
        <span className="flex-1 text-left truncate text-sm">
          {label}
          {peerStatusEmoji && <span className="ml-1 text-sj-dim text-xs">{peerStatusEmoji}</span>}
          {channel.is_guest && channel.host_workspace_name && (
            <span className="ml-1.5 text-[10px] text-sj-dim font-normal truncate">· {channel.host_workspace_name}</span>
          )}
        </span>
        {/* Star toggle: stays visible if starred, fades-in on hover otherwise. */}
        <span
          role="button"
          tabIndex={0}
          aria-pressed={!!channel.starred}
          aria-label={channel.starred ? 'Unstar channel' : 'Star channel'}
          onClick={(e) => { e.stopPropagation(); toggleStar(channel); }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault(); e.stopPropagation(); toggleStar(channel);
            }
          }}
          className={`shrink-0 transition-opacity ${
            channel.starred ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
          }`}
        >
          <Star
            size={11}
            className={channel.starred ? 'text-amber-400' : 'text-sj-muted hover:text-amber-400'}
            fill={channel.starred ? 'currentColor' : 'none'}
          />
        </span>
        {channel.incident_active && (
          <AlertTriangle size={11} className="text-amber-400 shrink-0 animate-pulse" aria-label="Active incident" />
        )}
        {channel.e2ee_enabled && (
          <ShieldCheck size={11} className="text-cyan-400 shrink-0" aria-label="End-to-end encrypted" />
        )}
        {showClassChip && (
          <span
            className="text-[9px] font-semibold uppercase tracking-wide px-1 rounded shrink-0"
            style={{ color: classColor, background: `${classColor}22` }}
            title={channel.classification}
          >
            {channel.classification}
          </span>
        )}
        {mentions > 0 && <Badge variant="mention">{mentions > 99 ? '99+' : mentions}</Badge>}
        {mentions === 0 && unread > 0 && <Badge variant="count">{unread > 99 ? '99+' : unread}</Badge>}
      </button>
    );
  }

  function Section({ k }: { k: SectionKey }) {
    const items = grouped[k];
    const isDirect = k === 'direct';
    // Always show direct section so the "+ DM" button is visible even with zero DMs.
    // The starred section is hidden until the user stars at least one channel.
    if (items.length === 0 && !isDirect) return null;
    const isCollapsed = collapsed[k];
    const unreadTotal = items.reduce((sum, c) => sum + (c.unread_count ?? 0), 0);
    return (
      <div className="mb-3">
        <div className="group flex items-center gap-1 pr-1 rounded hover:bg-sj-panel2/50">
          <button
            type="button"
            onClick={() => setCollapsed(c => ({ ...c, [k]: !c[k] }))}
            className="flex-1 flex items-center gap-1.5 px-2 py-1 rounded"
          >
            {isCollapsed
              ? <ChevronRight size={12} className="text-sj-dim group-hover:text-sj-muted" />
              : <ChevronDown size={12} className="text-sj-dim group-hover:text-sj-muted" />}
            <span className="section-heading">{SECTION_LABEL[k]}</span>
            {isCollapsed && unreadTotal > 0 && <Badge variant="count">{unreadTotal > 99 ? '99+' : unreadTotal}</Badge>}
          </button>
          {isDirect && (
            <button
              type="button"
              onClick={() => setDmModalOpen(true)}
              data-tip="New direct message"
              className="p-1 text-sj-muted hover:text-sj-text rounded"
              aria-label="New direct message"
            >
              <Plus size={13} />
            </button>
          )}
        </div>
        {!isCollapsed && (
          <div className="space-y-px mt-0.5">
            {items.map(c => <Item key={c.id} channel={c} />)}
            {isDirect && items.length === 0 && (
              <button
                type="button"
                onClick={() => setDmModalOpen(true)}
                className="w-full flex items-center gap-2 pl-3 pr-2 py-1 text-xs text-sj-dim hover:text-sj-text hover:bg-sj-panel2 rounded"
              >
                <UserPlus size={12} /> Start a direct message
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  // Wrapper handles responsive behavior: below md, slide-in over content with a backdrop.
  const wrapperBase = 'w-64 shrink-0 border-r border-sj-border bg-sj-panel overflow-y-auto';
  const wrapperResponsive = sidebarOpen
    ? 'fixed inset-y-0 left-0 z-40 translate-x-0 transition-transform md:relative md:translate-x-0 md:z-auto'
    : '-translate-x-full fixed inset-y-0 left-0 z-40 transition-transform md:relative md:translate-x-0 md:z-auto';

  if (!channelsLoaded) {
    return (
      <>
        {sidebarOpen && (
          <div className="md:hidden fixed inset-0 bg-black/50 z-30" onClick={() => setSidebarOpen(false)} />
        )}
        <aside className={`${wrapperBase} ${wrapperResponsive} py-3 px-3 space-y-3`}>
          <CompanySwitcher />
          <div>
            <Skeleton width={80} height={11} />
            <div className="mt-2 space-y-1.5">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} height={20} />
              ))}
            </div>
          </div>
          <div>
            <Skeleton width={64} height={11} />
            <div className="mt-2 space-y-1.5">
              {Array.from({ length: 2 }).map((_, i) => (
                <Skeleton key={i} height={20} />
              ))}
            </div>
          </div>
        </aside>
      </>
    );
  }

  return (
    <>
      {sidebarOpen && (
        <div className="md:hidden fixed inset-0 bg-black/50 z-30" onClick={() => setSidebarOpen(false)} />
      )}
      <aside className={`${wrapperBase} ${wrapperResponsive} py-2 px-1`}>
      <CompanySwitcher />
      <Section k="starred" />
      <Section k="public" />
      <Section k="private" />
      <Section k="direct" />
      <Section k="shared" />

      <button
        type="button"
        onClick={() => setChannelModalOpen(true)}
        className="w-full flex items-center gap-2 px-3 py-1.5 text-sm text-sj-muted hover:text-sj-text hover:bg-sj-panel2 rounded mx-1"
      >
        <Plus size={13} /> New channel
      </button>
      </aside>
      <NewDmModal open={dmModalOpen} onClose={() => setDmModalOpen(false)} />
      <NewChannelModal open={channelModalOpen} onClose={() => setChannelModalOpen(false)} />
    </>
  );
}
