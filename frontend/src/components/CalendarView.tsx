import { useEffect, useMemo, useState } from 'react';
import { useStore, Meeting } from '../lib/store';
import { api } from '../lib/api';
import {
  monthGrid,
  weekGrid,
  startOfMonth,
  endOfMonth,
  addMonths,
  addDays,
  startOfWeek,
  isSameDay,
  formatMonth,
  formatTime,
  formatDayLabel,
  meetingOverlapsDay,
  nextHalfHourSlot,
  isPast,
  startOfDay
} from '../lib/calendarTime';
import { Plus, ChevronLeft, ChevronRight, Video, Calendar as CalendarIcon } from 'lucide-react';
import { NewMeetingModal } from './NewMeetingModal';

type ViewMode = 'month' | 'week';

function meetingsOnDay(meetings: Meeting[], day: Date): Meeting[] {
  return meetings
    .filter((m) => !m.cancelled_at && meetingOverlapsDay(m.starts_at, m.ends_at, day))
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
}

export function CalendarView() {
  const meetings = useStore((s) => s.meetings);
  const meetingsLoaded = useStore((s) => s.meetingsLoaded);
  const setMeetings = useStore((s) => s.setMeetings);
  const setActiveMeeting = useStore((s) => s.setActiveMeeting);
  const toast = useStore((s) => s.toast);
  const user = useStore((s) => s.user);

  const [view, setView] = useState<ViewMode>('month');
  const [anchor, setAnchor] = useState<Date>(() => new Date());
  const [createOpen, setCreateOpen] = useState(false);
  const [createPrefill, setCreatePrefill] = useState<{ start: string; end: string } | null>(null);

  // Fetch meetings whenever the visible range changes.
  useEffect(() => {
    if (!user) return;
    const from = view === 'month' ? startOfMonth(anchor) : startOfWeek(anchor);
    const to = view === 'month' ? endOfMonth(anchor) : addDays(startOfWeek(anchor), 7);
    // Pad by a week on each side so events that span boundaries still load cleanly.
    const fromIso = addDays(from, -7).toISOString();
    const toIso = addDays(to, 7).toISOString();
    api<{ meetings: Meeting[] }>(
      `/api/meetings?from=${encodeURIComponent(fromIso)}&to=${encodeURIComponent(toIso)}`
    )
      .then((r) => setMeetings(r.meetings))
      .catch((e: any) => toast('error', e.payload?.error || 'Could not load meetings'));
  }, [user, anchor, view, setMeetings, toast]);

  const monthCells = useMemo(() => monthGrid(anchor), [anchor]);
  const weekCells = useMemo(() => weekGrid(anchor), [anchor]);

  function openNew(day?: Date) {
    if (day) {
      const slot = nextHalfHourSlot(
        isSameDay(day, new Date())
          ? new Date()
          : new Date(day.getFullYear(), day.getMonth(), day.getDate(), 9, 0, 0)
      );
      setCreatePrefill(slot);
    } else {
      setCreatePrefill(nextHalfHourSlot());
    }
    setCreateOpen(true);
  }

  const today = new Date();

  return (
    <main className="flex-1 flex flex-col min-w-0 bg-sj-ink">
      <header className="h-12 px-4 flex items-center gap-3 border-b border-sj-border bg-sj-panel shrink-0">
        <CalendarIcon size={16} className="text-sj-muted" />
        <h2 className="font-display font-semibold text-sm">{formatMonth(anchor)}</h2>

        <div className="ml-3 flex items-center gap-1">
          <button
            onClick={() =>
              setAnchor((d) => (view === 'month' ? addMonths(d, -1) : addDays(d, -7)))
            }
            className="p-1.5 rounded hover:bg-sj-panel2 text-sj-muted hover:text-sj-text"
            aria-label="Previous"
          >
            <ChevronLeft size={16} />
          </button>
          <button
            onClick={() => setAnchor(new Date())}
            className="px-2 py-1 text-xs rounded border border-sj-border text-sj-muted hover:text-sj-text hover:bg-sj-panel2"
          >
            Today
          </button>
          <button
            onClick={() =>
              setAnchor((d) => (view === 'month' ? addMonths(d, 1) : addDays(d, 7)))
            }
            className="p-1.5 rounded hover:bg-sj-panel2 text-sj-muted hover:text-sj-text"
            aria-label="Next"
          >
            <ChevronRight size={16} />
          </button>
        </div>

        <div className="ml-2 flex items-center bg-sj-panel2 border border-sj-border rounded p-0.5">
          {(['month', 'week'] as ViewMode[]).map((v) => (
            <button
              key={v}
              onClick={() => setView(v)}
              className={`px-2 py-0.5 text-xs rounded transition-colors ${
                view === v ? 'bg-sj-crimson text-white' : 'text-sj-muted hover:text-sj-text'
              }`}
            >
              {v[0].toUpperCase() + v.slice(1)}
            </button>
          ))}
        </div>

        <div className="ml-auto">
          <button
            onClick={() => openNew()}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-sj-crimson hover:bg-sj-crimson_d text-white rounded transition-colors"
          >
            <Plus size={14} />
            New meeting
          </button>
        </div>
      </header>

      {view === 'month' ? (
        <MonthGrid
          cells={monthCells}
          anchor={anchor}
          today={today}
          meetings={meetings}
          onPickDay={openNew}
          onPickMeeting={(m) => setActiveMeeting(m.id)}
        />
      ) : (
        <WeekGrid
          cells={weekCells}
          today={today}
          meetings={meetings}
          onPickDay={openNew}
          onPickMeeting={(m) => setActiveMeeting(m.id)}
        />
      )}

      {!meetingsLoaded && (
        <div className="p-3 text-xs text-sj-dim">Loading meetings…</div>
      )}

      {createOpen && (
        <NewMeetingModal
          initial={createPrefill}
          onClose={() => setCreateOpen(false)}
        />
      )}
    </main>
  );
}

function MonthGrid({
  cells,
  anchor,
  today,
  meetings,
  onPickDay,
  onPickMeeting
}: {
  cells: Date[];
  anchor: Date;
  today: Date;
  meetings: Meeting[];
  onPickDay: (d: Date) => void;
  onPickMeeting: (m: Meeting) => void;
}) {
  const weekdayLabels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <div className="grid grid-cols-7 border-b border-sj-border bg-sj-panel">
        {weekdayLabels.map((l) => (
          <div key={l} className="px-2 py-1.5 text-[10px] uppercase tracking-wide text-sj-dim">
            {l}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7 grid-rows-6 flex-1 overflow-auto">
        {cells.map((day, i) => {
          const inMonth = day.getMonth() === anchor.getMonth();
          const isToday = isSameDay(day, today);
          const dayMeetings = meetingsOnDay(meetings, day);
          return (
            <button
              key={i}
              onClick={() => onPickDay(day)}
              className={`relative text-left min-h-[96px] border-r border-b border-sj-border p-1.5 transition-colors hover:bg-sj-panel2 focus:outline-none focus:bg-sj-panel2 ${
                inMonth ? 'bg-sj-ink' : 'bg-sj-panel/40 text-sj-dim'
              }`}
            >
              <div className="flex items-center gap-1.5">
                <span
                  className={`text-xs font-semibold inline-flex items-center justify-center w-6 h-6 rounded-full ${
                    isToday ? 'bg-sj-crimson text-white' : ''
                  } ${!inMonth ? 'text-sj-dim' : ''}`}
                >
                  {day.getDate()}
                </span>
              </div>
              <ul className="mt-1 space-y-0.5">
                {dayMeetings.slice(0, 3).map((m) => (
                  <li key={m.id}>
                    <span
                      role="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onPickMeeting(m);
                      }}
                      className={`block truncate text-[11px] px-1.5 py-0.5 rounded cursor-pointer ${
                        isPast(m.ends_at)
                          ? 'bg-sj-panel3 text-sj-muted'
                          : 'bg-sj-crimson/15 text-sj-crimson_l hover:bg-sj-crimson/25'
                      }`}
                      title={`${m.title} — ${formatTime(new Date(m.starts_at))}`}
                    >
                      <span className="font-medium">{formatTime(new Date(m.starts_at))}</span>
                      <span className="ml-1">{m.title}</span>
                    </span>
                  </li>
                ))}
                {dayMeetings.length > 3 && (
                  <li className="text-[10px] text-sj-dim px-1">
                    +{dayMeetings.length - 3} more
                  </li>
                )}
              </ul>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function WeekGrid({
  cells,
  today,
  meetings,
  onPickDay,
  onPickMeeting
}: {
  cells: Date[];
  today: Date;
  meetings: Meeting[];
  onPickDay: (d: Date) => void;
  onPickMeeting: (m: Meeting) => void;
}) {
  return (
    <div className="flex-1 grid grid-cols-7 overflow-auto">
      {cells.map((day) => {
        const isToday = isSameDay(day, today);
        const dayMeetings = meetingsOnDay(meetings, day);
        return (
          <section key={day.toISOString()} className="border-r border-sj-border min-h-full flex flex-col">
            <header className="px-3 py-2 border-b border-sj-border bg-sj-panel flex items-center justify-between">
              <span className="text-xs">
                <span className="text-sj-dim mr-1.5">
                  {day.toLocaleDateString(undefined, { weekday: 'short' })}
                </span>
                <span
                  className={`font-semibold ${
                    isToday ? 'text-sj-crimson_l' : 'text-sj-text'
                  }`}
                >
                  {day.getDate()}
                </span>
              </span>
              <button
                className="text-sj-dim hover:text-sj-text"
                onClick={() => onPickDay(day)}
                aria-label={`New meeting on ${formatDayLabel(day)}`}
              >
                <Plus size={12} />
              </button>
            </header>
            <ol className="flex-1 px-2 py-2 space-y-1 overflow-y-auto">
              {dayMeetings.length === 0 ? (
                <li className="text-[11px] text-sj-dim italic">No meetings</li>
              ) : (
                dayMeetings.map((m) => (
                  <li key={m.id}>
                    <button
                      onClick={() => onPickMeeting(m)}
                      className={`w-full text-left text-[11px] px-2 py-1.5 rounded border ${
                        isPast(m.ends_at)
                          ? 'border-sj-border bg-sj-panel2 text-sj-muted'
                          : 'border-sj-crimson/40 bg-sj-crimson/10 text-sj-crimson_l hover:bg-sj-crimson/20'
                      }`}
                    >
                      <div className="flex items-center gap-1.5">
                        <Video size={11} />
                        <span className="font-semibold">{formatTime(new Date(m.starts_at))}</span>
                      </div>
                      <div className="mt-0.5 truncate text-sj-text font-medium">{m.title}</div>
                      <div className="text-[10px] text-sj-dim">
                        {m.participants.length} {m.participants.length === 1 ? 'attendee' : 'attendees'}
                      </div>
                    </button>
                  </li>
                ))
              )}
            </ol>
          </section>
        );
      })}
    </div>
  );
}
