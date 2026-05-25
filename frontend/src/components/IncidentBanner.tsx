// Channel-level incident banner.
//
// Shown above the channel header when channel.incident_active is true.
// Displays the summary, who declared it, and a resolve button. Designed to
// be high-contrast and unavoidable — incident communication should be the
// first thing anyone entering the channel sees.

import { useState } from 'react';
import { AlertTriangle, Check } from 'lucide-react';
import { Channel, useStore } from '../lib/store';
import { api } from '../lib/api';

interface Props {
  channel: Channel;
}

export function IncidentBanner({ channel }: Props) {
  const usersById = useStore(s => s.usersById);
  const patchChannel = useStore(s => s.patchChannel);
  const toast = useStore(s => s.toast);
  const [busy, setBusy] = useState(false);

  if (!channel.incident_active) return null;

  const starter = channel.incident_started_by ? usersById[channel.incident_started_by] : null;
  const started = channel.incident_started_at ? new Date(channel.incident_started_at) : null;

  async function resolve() {
    if (busy) return;
    if (!window.confirm('Mark this incident resolved?')) return;
    setBusy(true);
    try {
      await api(`/api/channels/${channel.id}/incident`, {
        method: 'PATCH',
        body: JSON.stringify({ active: false })
      });
      patchChannel(channel.id, {
        incident_active: false,
        incident_started_at: null,
        incident_started_by: null,
        incident_summary: null
      });
      toast('success', 'Incident resolved.');
    } catch (e: any) {
      toast('error', e.payload?.error || 'Could not resolve incident');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="border-b border-amber-700/60 bg-gradient-to-r from-amber-950/80 via-red-950/60 to-amber-950/80 text-amber-100 px-4 py-2 flex items-start gap-3"
    >
      <AlertTriangle size={16} className="text-amber-300 shrink-0 mt-0.5 animate-pulse" />
      <div className="flex-1 min-w-0">
        <div className="text-sm font-semibold">
          Active incident
          {starter && <span className="font-normal text-amber-200/80"> · declared by {starter.display_name}</span>}
          {started && <span className="font-normal text-amber-200/60 ml-1">
            {' · '}{started.toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}
          </span>}
        </div>
        {channel.incident_summary && (
          <div className="text-xs text-amber-50/90 mt-0.5 leading-snug">{channel.incident_summary}</div>
        )}
      </div>
      <button
        type="button"
        disabled={busy}
        onClick={resolve}
        className="shrink-0 px-2 py-1 text-xs bg-amber-900/40 hover:bg-amber-900/70 border border-amber-700/60 rounded inline-flex items-center gap-1.5 text-amber-100 disabled:opacity-50"
      >
        <Check size={12} /> Resolve
      </button>
    </div>
  );
}
