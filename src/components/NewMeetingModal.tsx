import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore, Meeting } from '../lib/store';
import { api } from '../lib/api';
import { X, Search, Check, Loader2, Hash } from 'lucide-react';
import { isoToLocalInput, localInputToIso, nextHalfHourSlot } from '../lib/calendarTime';

interface InviteeUser {
  id: string;
  display_name: string;
  email: string;
  avatar_url: string | null;
  title: string | null;
}

interface Props {
  /** If editing, pass the meeting; if creating, pass null. */
  meeting?: Meeting | null;
  /** Optional date/time prefill for new meetings. */
  initial?: { start: string; end: string } | null;
  onClose: () => void;
}

export function NewMeetingModal({ meeting, initial, onClose }: Props) {
  const me = useStore((s) => s.user);
  const channels = useStore((s) => s.channels);
  const upsertMeeting = useStore((s) => s.upsertMeeting);
  const setActiveMeeting = useStore((s) => s.setActiveMeeting);
  const toast = useStore((s) => s.toast);

  const editing = !!meeting;

  const initialWindow = useMemo(() => {
    if (meeting) return { start: meeting.starts_at, end: meeting.ends_at };
    return initial ?? nextHalfHourSlot();
  }, [meeting, initial]);

  const [title, setTitle] = useState(meeting?.title ?? '');
  const [description, setDescription] = useState(meeting?.description ?? '');
  const [location, setLocation] = useState(meeting?.location ?? '');
  const [startsLocal, setStartsLocal] = useState(isoToLocalInput(initialWindow.start));
  const [endsLocal, setEndsLocal] = useState(isoToLocalInput(initialWindow.end));
  const [channelId, setChannelId] = useState<string | null>(meeting?.channel_id ?? null);

  const [invitees, setInvitees] = useState<InviteeUser[]>([]);
  const [selected, setSelected] = useState<Set<string>>(
    new Set(meeting?.participants.filter((p) => p.user_id !== meeting.organizer_id).map((p) => p.user_id) ?? [])
  );
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  useEffect(() => {
    api<{ users: InviteeUser[] }>('/api/meetings/invitees')
      .then((r) => setInvitees(r.users.filter((u) => u.id !== me?.id)))
      .catch(() => toast('error', 'Could not load workspace directory'));
  }, [me?.id, toast]);

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return invitees.slice(0, 50);
    return invitees
      .filter(
        (u) =>
          u.display_name.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q) ||
          (u.title ?? '').toLowerCase().includes(q)
      )
      .slice(0, 50);
  }, [filter, invitees]);

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function submit() {
    if (busy) return;
    if (!title.trim()) {
      toast('warn', 'Give the meeting a title.');
      return;
    }
    const startIso = localInputToIso(startsLocal);
    const endIso = localInputToIso(endsLocal);
    if (Date.parse(endIso) <= Date.parse(startIso)) {
      toast('warn', 'End time must be after start time.');
      return;
    }
    setBusy(true);
    try {
      const body = {
        title: title.trim(),
        description: description?.trim() || null,
        location: location?.trim() || null,
        starts_at: startIso,
        ends_at: endIso,
        channel_id: channelId,
        participant_ids: Array.from(selected)
      };
      const path = editing ? `/api/meetings/${meeting!.id}` : '/api/meetings';
      const method = editing ? 'PATCH' : 'POST';
      const r = await api<{ meeting: Meeting }>(path, {
        method,
        body: JSON.stringify(body)
      });
      upsertMeeting(r.meeting);
      if (!editing) setActiveMeeting(r.meeting.id);
      toast('success', editing ? 'Meeting updated' : 'Meeting scheduled');
      onClose();
    } catch (e: any) {
      toast('error', e.payload?.error || 'Could not save meeting');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 animate-fadeIn"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[90vh] bg-sj-panel border border-sj-border rounded-lg shadow-pop flex flex-col overflow-hidden"
      >
        <header className="flex items-center justify-between px-4 py-3 border-b border-sj-border">
          <h2 className="font-display font-semibold text-base">
            {editing ? 'Edit meeting' : 'Schedule a meeting'}
          </h2>
          <button
            onClick={onClose}
            className="p-1.5 rounded text-sj-muted hover:text-sj-text hover:bg-sj-panel2"
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
          <label className="block">
            <span className="text-xs uppercase tracking-wide text-sj-dim">Title</span>
            <input
              ref={titleRef}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Sprint review"
              className="mt-1 w-full bg-sj-ink border border-sj-border rounded px-3 py-2 text-sm focus:border-sj-crimson focus:outline-none"
            />
          </label>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="block">
              <span className="text-xs uppercase tracking-wide text-sj-dim">Start</span>
              <input
                type="datetime-local"
                value={startsLocal}
                onChange={(e) => setStartsLocal(e.target.value)}
                className="mt-1 w-full bg-sj-ink border border-sj-border rounded px-3 py-2 text-sm focus:border-sj-crimson focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="text-xs uppercase tracking-wide text-sj-dim">End</span>
              <input
                type="datetime-local"
                value={endsLocal}
                onChange={(e) => setEndsLocal(e.target.value)}
                className="mt-1 w-full bg-sj-ink border border-sj-border rounded px-3 py-2 text-sm focus:border-sj-crimson focus:outline-none"
              />
            </label>
          </div>

          <label className="block">
            <span className="text-xs uppercase tracking-wide text-sj-dim">Location <span className="text-sj-dim normal-case">(optional)</span></span>
            <input
              value={location ?? ''}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="Phoenix HQ — Conf 3"
              className="mt-1 w-full bg-sj-ink border border-sj-border rounded px-3 py-2 text-sm focus:border-sj-crimson focus:outline-none"
            />
          </label>

          <label className="block">
            <span className="text-xs uppercase tracking-wide text-sj-dim">Channel <span className="text-sj-dim normal-case">(optional — links the meeting to a channel)</span></span>
            <select
              value={channelId ?? ''}
              onChange={(e) => setChannelId(e.target.value || null)}
              className="mt-1 w-full bg-sj-ink border border-sj-border rounded px-3 py-2 text-sm focus:border-sj-crimson focus:outline-none"
            >
              <option value="">No channel</option>
              {channels
                .filter((c) => c.type === 'public' || c.type === 'private')
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    #{c.slug}
                  </option>
                ))}
            </select>
          </label>

          <label className="block">
            <span className="text-xs uppercase tracking-wide text-sj-dim">Agenda</span>
            <textarea
              value={description ?? ''}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              placeholder="What's this meeting about?"
              className="mt-1 w-full bg-sj-ink border border-sj-border rounded px-3 py-2 text-sm focus:border-sj-crimson focus:outline-none resize-y"
            />
          </label>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs uppercase tracking-wide text-sj-dim">
                Invitees · {selected.size} selected
              </span>
            </div>
            <div className="relative">
              <Search size={13} className="absolute left-2 top-2.5 text-sj-dim" />
              <input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Search teammates…"
                className="w-full pl-7 pr-3 py-2 bg-sj-ink border border-sj-border rounded text-sm focus:border-sj-crimson focus:outline-none"
              />
            </div>
            <ul className="mt-2 max-h-60 overflow-y-auto border border-sj-border rounded bg-sj-ink divide-y divide-sj-border">
              {filtered.length === 0 && (
                <li className="px-3 py-2 text-xs text-sj-dim italic">No matches.</li>
              )}
              {filtered.map((u) => {
                const on = selected.has(u.id);
                return (
                  <li key={u.id}>
                    <button
                      type="button"
                      onClick={() => toggle(u.id)}
                      className="w-full flex items-center gap-2 px-3 py-1.5 text-left hover:bg-sj-panel2"
                    >
                      <span
                        className={`w-5 h-5 rounded border flex items-center justify-center ${
                          on ? 'bg-sj-crimson border-sj-crimson' : 'border-sj-border'
                        }`}
                      >
                        {on && <Check size={13} className="text-white" />}
                      </span>
                      <span className="flex-1 min-w-0">
                        <div className="text-sm text-sj-text truncate">{u.display_name}</div>
                        <div className="text-[11px] text-sj-dim truncate">
                          {u.title ? `${u.title} · ` : ''}
                          {u.email}
                        </div>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>

        <footer className="flex items-center justify-end gap-2 px-4 py-3 border-t border-sj-border bg-sj-panel">
          <button
            onClick={onClose}
            className="px-3 py-1.5 text-sm rounded border border-sj-border text-sj-muted hover:text-sj-text hover:bg-sj-panel2"
            disabled={busy}
          >
            Cancel
          </button>
          <button
            onClick={submit}
            disabled={busy}
            className="px-3 py-1.5 text-sm font-semibold rounded bg-sj-crimson hover:bg-sj-crimson_d text-white inline-flex items-center gap-1.5 disabled:opacity-60"
          >
            {busy && <Loader2 size={14} className="animate-spin" />}
            {editing ? 'Save changes' : 'Schedule meeting'}
          </button>
        </footer>
      </div>
    </div>
  );
}
