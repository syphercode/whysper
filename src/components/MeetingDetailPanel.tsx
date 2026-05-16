import { useEffect, useMemo, useState } from 'react';
import { useStore, Meeting, Rsvp } from '../lib/store';
import { api } from '../lib/api';
import { formatRange, formatDayLabel, isPast } from '../lib/calendarTime';
import {
  Video,
  Hash,
  MapPin,
  Calendar,
  Users,
  Pencil,
  Trash2,
  Loader2,
  Check,
  X as XIcon,
  HelpCircle,
  Settings2
} from 'lucide-react';
import { NewMeetingModal } from './NewMeetingModal';
import { DeviceCheckModal } from './DeviceCheckModal';

const RSVP_LABEL: Record<Rsvp, string> = {
  pending: 'Not responded',
  accepted: 'Going',
  declined: 'Declined',
  tentative: 'Maybe'
};

export function MeetingDetailPanel() {
  const me = useStore((s) => s.user);
  const activeMeetingId = useStore((s) => s.activeMeetingId);
  const meeting = useStore((s) =>
    s.meetings.find((m) => m.id === s.activeMeetingId) ?? null
  );
  const upsertMeeting = useStore((s) => s.upsertMeeting);
  const removeMeeting = useStore((s) => s.removeMeeting);
  const setActiveMeeting = useStore((s) => s.setActiveMeeting);
  const setActiveHuddle = useStore((s) => s.setActiveHuddle);
  const setRightPanel = useStore((s) => s.setRightPanel);
  const toast = useStore((s) => s.toast);
  const channels = useStore((s) => s.channels);

  const [editing, setEditing] = useState(false);
  const [joining, setJoining] = useState(false);
  const [hydrating, setHydrating] = useState(false);
  const [deviceCheckOpen, setDeviceCheckOpen] = useState(false);

  // If we know the id but not the full meeting, fetch it.
  useEffect(() => {
    if (!activeMeetingId || meeting) return;
    setHydrating(true);
    api<{ meeting: Meeting }>(`/api/meetings/${activeMeetingId}`)
      .then((r) => upsertMeeting(r.meeting))
      .catch((e: any) => toast('error', e.payload?.error || 'Could not load meeting'))
      .finally(() => setHydrating(false));
  }, [activeMeetingId, meeting, upsertMeeting, toast]);

  const myRsvp: Rsvp = useMemo(() => {
    if (!meeting || !me) return 'pending';
    const p = meeting.participants.find((pp) => pp.user_id === me.id);
    return p?.rsvp ?? 'pending';
  }, [meeting, me]);

  if (!activeMeetingId) {
    return <div className="p-4 text-xs text-sj-dim italic">No meeting selected.</div>;
  }
  if (!meeting) {
    return (
      <div className="p-4 text-sm text-sj-muted flex items-center gap-2">
        <Loader2 size={14} className="animate-spin" /> Loading meeting…
      </div>
    );
  }

  const isOrganizer = meeting.organizer_id === me?.id;
  const channelLink = meeting.channel_id ? channels.find((c) => c.id === meeting.channel_id) : null;
  const start = new Date(meeting.starts_at);
  const end = new Date(meeting.ends_at);
  const ended = isPast(meeting.ends_at);
  const opensAt = Date.parse(meeting.starts_at) - 15 * 60 * 1000;
  const canJoinNow = !ended && Date.now() >= opensAt;

  async function join() {
    if (!meeting || joining) return;
    setJoining(true);
    try {
      const r = await api<{
        meeting_id: string;
        livekit_url: string;
        token: string;
        room: string;
        title: string;
      }>(`/api/meetings/${meeting.id}/join`, { method: 'POST' });
      // Reuse the existing huddle UI as the video surface. The token shape is identical.
      setActiveHuddle({
        token: r.token,
        livekit_url: r.livekit_url,
        room: r.room,
        huddle_id: `meeting:${r.meeting_id}`
      });
      setRightPanel('huddle');
    } catch (e: any) {
      const code = e.payload?.error;
      if (code === 'meeting_not_started') toast('warn', 'The meeting hasn\'t opened yet. Try again 15 minutes before start.');
      else if (code === 'meeting_ended') toast('warn', 'This meeting has ended.');
      else if (code === 'video_not_configured') toast('error', 'Video conferencing is not configured for this workspace.');
      else toast('error', code || 'Could not join meeting');
    } finally {
      setJoining(false);
    }
  }

  async function setRsvp(rsvp: Rsvp) {
    if (!meeting) return;
    try {
      const r = await api<{ meeting: Meeting }>(`/api/meetings/${meeting.id}/rsvp`, {
        method: 'POST',
        body: JSON.stringify({ rsvp })
      });
      upsertMeeting(r.meeting);
    } catch (e: any) {
      toast('error', e.payload?.error || 'Could not update RSVP');
    }
  }

  async function cancel() {
    if (!meeting) return;
    if (!confirm('Cancel this meeting? Invitees will be notified.')) return;
    try {
      await api(`/api/meetings/${meeting.id}`, { method: 'DELETE' });
      toast('success', 'Meeting cancelled');
      removeMeeting(meeting.id);
      setActiveMeeting(null);
    } catch (e: any) {
      toast('error', e.payload?.error || 'Could not cancel meeting');
    }
  }

  return (
    <div className="flex-1 overflow-y-auto p-4 space-y-4">
      <div>
        <div className="flex items-start gap-2">
          <Video size={16} className="text-sj-crimson mt-1 shrink-0" />
          <div className="flex-1 min-w-0">
            <h3 className="font-display font-semibold text-base text-sj-text break-words">
              {meeting.title}
            </h3>
            <div className="text-xs text-sj-muted mt-0.5">
              {formatDayLabel(start)} · {formatRange(start, end)}
            </div>
          </div>
        </div>
      </div>

      {meeting.cancelled_at && (
        <div className="rounded border border-amber-700/50 bg-amber-900/20 text-amber-300 px-3 py-2 text-xs">
          This meeting was cancelled.
        </div>
      )}

      {!meeting.cancelled_at && (
        <div className="space-y-1.5">
          <button
            onClick={join}
            disabled={joining || !canJoinNow}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded font-semibold text-sm bg-sj-crimson hover:bg-sj-crimson_d disabled:bg-sj-panel3 disabled:text-sj-muted disabled:cursor-not-allowed text-white transition-colors"
          >
            {joining ? <Loader2 size={14} className="animate-spin" /> : <Video size={14} />}
            {ended ? 'Meeting ended' : canJoinNow ? 'Join video meeting' : 'Opens 15 min before start'}
          </button>
          {!ended && (
            <button
              onClick={() => setDeviceCheckOpen(true)}
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-1.5 rounded text-xs border border-sj-border text-sj-muted hover:text-sj-text hover:bg-sj-panel2"
            >
              <Settings2 size={12} /> Run Relay check
            </button>
          )}
        </div>
      )}

      <dl className="text-sm space-y-2 border-t border-sj-border pt-3">
        <div className="flex items-start gap-2">
          <Calendar size={14} className="text-sj-muted mt-0.5" />
          <dd>{formatDayLabel(start)} · {formatRange(start, end)}</dd>
        </div>
        {meeting.location && (
          <div className="flex items-start gap-2">
            <MapPin size={14} className="text-sj-muted mt-0.5" />
            <dd>{meeting.location}</dd>
          </div>
        )}
        {channelLink && (
          <div className="flex items-start gap-2">
            <Hash size={14} className="text-sj-muted mt-0.5" />
            <dd className="text-sj-muted">Linked to <span className="text-sj-text">#{channelLink.slug}</span></dd>
          </div>
        )}
      </dl>

      {meeting.description && (
        <div className="border-t border-sj-border pt-3">
          <div className="text-[10px] uppercase tracking-wide text-sj-dim mb-1">Agenda</div>
          <p className="text-sm text-sj-text whitespace-pre-wrap">{meeting.description}</p>
        </div>
      )}

      {!isOrganizer && !meeting.cancelled_at && (
        <div className="border-t border-sj-border pt-3">
          <div className="text-[10px] uppercase tracking-wide text-sj-dim mb-1.5">Your response</div>
          <div className="grid grid-cols-3 gap-1.5">
            <RsvpButton current={myRsvp} value="accepted" label="Going" icon={<Check size={13} />} onClick={() => setRsvp('accepted')} />
            <RsvpButton current={myRsvp} value="tentative" label="Maybe" icon={<HelpCircle size={13} />} onClick={() => setRsvp('tentative')} />
            <RsvpButton current={myRsvp} value="declined" label="Decline" icon={<XIcon size={13} />} onClick={() => setRsvp('declined')} />
          </div>
        </div>
      )}

      <div className="border-t border-sj-border pt-3">
        <div className="text-[10px] uppercase tracking-wide text-sj-dim mb-1.5 flex items-center gap-1.5">
          <Users size={11} /> Attendees · {meeting.participants.length}
        </div>
        <ul className="space-y-1">
          {meeting.participants.map((p) => (
            <li key={p.user_id} className="flex items-center gap-2 text-sm">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  p.rsvp === 'accepted'
                    ? 'bg-sj-success'
                    : p.rsvp === 'declined'
                    ? 'bg-sj-danger'
                    : p.rsvp === 'tentative'
                    ? 'bg-sj-warn'
                    : 'bg-sj-dim'
                }`}
                title={RSVP_LABEL[p.rsvp]}
              />
              <span className="flex-1 truncate">
                {p.display_name}
                {p.user_id === meeting.organizer_id && (
                  <span className="ml-1.5 text-[10px] uppercase tracking-wide text-sj-dim">Organizer</span>
                )}
              </span>
              <span className="text-[10px] text-sj-dim">{RSVP_LABEL[p.rsvp]}</span>
            </li>
          ))}
        </ul>
      </div>

      {isOrganizer && !meeting.cancelled_at && (
        <div className="border-t border-sj-border pt-3 flex items-center gap-2">
          <button
            onClick={() => setEditing(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded border border-sj-border text-sj-muted hover:text-sj-text hover:bg-sj-panel2"
          >
            <Pencil size={12} /> Edit
          </button>
          <button
            onClick={cancel}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded border border-sj-border text-sj-danger hover:bg-sj-danger/10"
          >
            <Trash2 size={12} /> Cancel meeting
          </button>
        </div>
      )}

      {editing && (
        <NewMeetingModal meeting={meeting} onClose={() => setEditing(false)} />
      )}
      {deviceCheckOpen && (
        <DeviceCheckModal
          onClose={() => setDeviceCheckOpen(false)}
          proceedLabel={canJoinNow ? 'Looks good — join meeting' : 'Save and close'}
          onProceed={canJoinNow ? join : undefined}
        />
      )}
    </div>
  );
}

function RsvpButton({
  current,
  value,
  label,
  icon,
  onClick
}: {
  current: Rsvp;
  value: Rsvp;
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
}) {
  const active = current === value;
  return (
    <button
      onClick={onClick}
      className={`inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded text-xs border transition-colors ${
        active
          ? 'bg-sj-crimson border-sj-crimson text-white'
          : 'border-sj-border text-sj-muted hover:text-sj-text hover:bg-sj-panel2'
      }`}
    >
      {icon}
      {label}
    </button>
  );
}
