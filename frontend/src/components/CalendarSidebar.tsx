import { useMemo } from 'react';
import { useStore, Meeting } from '../lib/store';
import { Hash, Lock, Plus, Video } from 'lucide-react';
import { formatTime, formatDayLabel, isPast, startOfDay, addDays } from '../lib/calendarTime';

function groupByDay(meetings: Meeting[]): Array<{ day: Date; items: Meeting[] }> {
  const out = new Map<string, { day: Date; items: Meeting[] }>();
  for (const m of meetings) {
    if (m.cancelled_at) continue;
    const d = startOfDay(new Date(m.starts_at));
    const key = d.toISOString();
    const bucket = out.get(key) ?? { day: d, items: [] };
    bucket.items.push(m);
    out.set(key, bucket);
  }
  return Array.from(out.values()).sort((a, b) => a.day.getTime() - b.day.getTime());
}

export function CalendarSidebar({ onNew }: { onNew: () => void }) {
  const meetings = useStore((s) => s.meetings);
  const setActiveMeeting = useStore((s) => s.setActiveMeeting);
  const setMainView = useStore((s) => s.setMainView);

  const upcoming = useMemo(() => {
    const cutoff = startOfDay(new Date()).getTime();
    return meetings
      .filter((m) => !m.cancelled_at && Date.parse(m.ends_at) >= cutoff)
      .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  }, [meetings]);

  const grouped = useMemo(() => groupByDay(upcoming).slice(0, 7), [upcoming]);

  return (
    <aside className="hidden md:flex w-64 shrink-0 flex-col border-r border-sj-border bg-sj-panel">
      <header className="h-12 px-3 flex items-center justify-between border-b border-sj-border">
        <button
          onClick={() => setMainView('chat')}
          className="text-[11px] uppercase tracking-wide text-sj-dim hover:text-sj-text"
        >
          ← Back to chat
        </button>
        <button
          onClick={onNew}
          className="p-1.5 rounded hover:bg-sj-panel2 text-sj-muted hover:text-sj-text"
          data-tip="New meeting"
          aria-label="New meeting"
        >
          <Plus size={14} />
        </button>
      </header>
      <div className="p-3 border-b border-sj-border">
        <h3 className="font-display font-semibold text-sm flex items-center gap-2">
          <Video size={14} className="text-sj-crimson" />
          Upcoming
        </h3>
        <p className="text-[11px] text-sj-dim mt-0.5">Your next 7 days</p>
      </div>
      <div className="flex-1 overflow-y-auto p-2 space-y-3">
        {grouped.length === 0 && (
          <div className="text-xs text-sj-dim italic px-2 py-4 text-center">
            No upcoming meetings. Click <span className="text-sj-text">+ New meeting</span> to schedule one.
          </div>
        )}
        {grouped.map(({ day, items }) => (
          <div key={day.toISOString()}>
            <div className="text-[10px] uppercase tracking-wide text-sj-dim px-2 mb-1">
              {formatDayLabel(day)}
            </div>
            <ul className="space-y-1">
              {items.map((m) => (
                <li key={m.id}>
                  <button
                    onClick={() => setActiveMeeting(m.id)}
                    className={`w-full text-left rounded px-2 py-1.5 border transition-colors ${
                      isPast(m.ends_at)
                        ? 'border-sj-border bg-sj-panel2 text-sj-muted'
                        : 'border-sj-border bg-sj-ink hover:bg-sj-panel2 hover:border-sj-crimson/50'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-[11px] text-sj-muted">
                      <span className="font-mono">{formatTime(new Date(m.starts_at))}</span>
                      {m.channel_id ? <Hash size={10} /> : null}
                    </div>
                    <div className="text-sm font-medium text-sj-text truncate">{m.title}</div>
                    <div className="text-[10px] text-sj-dim">
                      {m.participants.length} {m.participants.length === 1 ? 'attendee' : 'attendees'}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </aside>
  );
}
