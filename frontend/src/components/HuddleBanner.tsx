import { useEffect, useState } from 'react';
import { useStore } from '../lib/store';
import { api } from '../lib/api';
import { Phone, Loader2, Settings2, X } from 'lucide-react';
import { DeviceCheckModal } from './DeviceCheckModal';

interface Props {
  channelId: string;
}

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  return `${h}h ago`;
}

export function HuddleBanner({ channelId }: Props) {
  const activeHuddle = useStore(s => s.activeHuddle);
  const channelHuddle = useStore(s => s.activeHuddlesByChannel[channelId]);
  const setActiveHuddle = useStore(s => s.setActiveHuddle);
  const usersById = useStore(s => s.usersById);
  const toast = useStore(s => s.toast);
  const dismissedHuddleIds = useStore(s => s.dismissedHuddleIds);
  const dismissHuddle = useStore(s => s.dismissHuddle);
  const [joining, setJoining] = useState(false);
  const [deviceCheckOpen, setDeviceCheckOpen] = useState(false);
  const [, force] = useState(0);

  // Rerender every 30s so the "Xm ago" stays fresh.
  useEffect(() => {
    if (!channelHuddle) return;
    const t = window.setInterval(() => force(n => n + 1), 30000);
    return () => clearInterval(t);
  }, [channelHuddle]);

  if (!channelHuddle) return null;
  // If we're already in this huddle, don't show the banner.
  if (activeHuddle?.huddle_id === channelHuddle.huddle_id) return null;
  // User dismissed this specific huddle locally (e.g. stale "in progress" state).
  if (dismissedHuddleIds.has(channelHuddle.huddle_id)) return null;

  const starter = usersById[channelHuddle.started_by];
  const starterName = starter?.display_name ?? 'Someone';

  async function join() {
    if (joining) return;
    setJoining(true);
    try {
      const r = await api<any>(`/api/channels/${channelId}/huddle`, { method: 'POST' });
      setActiveHuddle(r);
    } catch (e: any) {
      if (e.payload?.error === 'huddles_not_configured') {
        toast('error', 'Huddles are not configured on the backend.');
      } else {
        toast('error', e.payload?.error || 'Could not join huddle');
      }
    } finally {
      setJoining(false);
    }
  }

  return (
    <div className="px-4 py-2 border-b border-sj-border bg-sj-panel/80 flex items-center gap-3">
      <span className="relative inline-flex items-center justify-center w-7 h-7 rounded-md bg-sj-crimson/15 text-sj-crimson">
        <Phone size={14} />
        <span className="absolute inset-0 rounded-md ring-2 ring-sj-crimson/40 animate-pulseDot" aria-hidden />
      </span>
      <div className="flex-1 min-w-0 text-sm">
        <span className="text-sj-text font-medium">Huddle in progress</span>
        <span className="text-sj-muted"> · started by {starterName}</span>
        <span className="text-sj-dim"> · {timeAgo(channelHuddle.started_at)}</span>
      </div>
      <button
        onClick={() => setDeviceCheckOpen(true)}
        className="inline-flex items-center gap-1 px-2 py-1.5 text-xs text-sj-muted hover:text-sj-text hover:bg-sj-panel2 border border-sj-border rounded-md"
        data-tip="Relay check — verify camera, mic & speakers"
      >
        <Settings2 size={12} /> Relay
      </button>
      <button
        onClick={join}
        disabled={joining}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-sj-crimson hover:bg-sj-crimson_d text-white rounded-md disabled:opacity-50"
      >
        {joining ? <><Loader2 size={12} className="animate-spin" /> Joining…</> : 'Join'}
      </button>
      <button
        onClick={() => dismissHuddle(channelHuddle.huddle_id)}
        className="inline-flex items-center justify-center w-6 h-6 text-sj-muted hover:text-sj-text hover:bg-sj-panel2 rounded-md"
        data-tip="Dismiss"
        aria-label="Dismiss huddle banner"
      >
        <X size={14} />
      </button>
      {deviceCheckOpen && (
        <DeviceCheckModal
          onClose={() => setDeviceCheckOpen(false)}
          proceedLabel="Looks good — join huddle"
          onProceed={join}
        />
      )}
    </div>
  );
}
