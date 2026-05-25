// Do Not Disturb / snooze.
//
// We keep the source of truth on the server (so DND survives device switches
// and lets the backend suppress Web Push), and cache the timestamp locally so
// the hot path (fireDesktop / playDing) doesn't have to touch the store.

const KEY = 'sc_dnd_until';

import { api } from './api';

export function getLocalDndUntil(): Date | null {
  const raw = localStorage.getItem(KEY);
  if (!raw) return null;
  const ms = Number(raw);
  if (!Number.isFinite(ms) || ms <= Date.now()) {
    localStorage.removeItem(KEY);
    return null;
  }
  return new Date(ms);
}

export function setLocalDndUntil(until: Date | null) {
  if (until && until.getTime() > Date.now()) {
    localStorage.setItem(KEY, String(until.getTime()));
  } else {
    localStorage.removeItem(KEY);
  }
}

export function isDndActive(): boolean {
  return getLocalDndUntil() !== null;
}

export type SnoozePreset = '30m' | '1h' | '4h' | 'today' | 'tomorrow';

export function resolveSnoozePreset(p: SnoozePreset): Date {
  const now = new Date();
  switch (p) {
    case '30m': return new Date(now.getTime() + 30 * 60_000);
    case '1h':  return new Date(now.getTime() + 60 * 60_000);
    case '4h':  return new Date(now.getTime() + 4 * 60 * 60_000);
    case 'today': {
      const eod = new Date(now); eod.setHours(23, 59, 59, 0); return eod;
    }
    case 'tomorrow': {
      const t = new Date(now); t.setDate(t.getDate() + 1); t.setHours(8, 0, 0, 0); return t;
    }
  }
}

/** Push a new DND window. Pass null to clear. Server is best-effort; the
 *  client cache is what actually gates sounds + desktop notifications. */
export async function saveDnd(until: Date | null): Promise<void> {
  setLocalDndUntil(until);
  try {
    await api('/api/me/dnd', {
      method: 'PATCH',
      body: JSON.stringify({ until: until ? until.toISOString() : null })
    });
  } catch {
    // Non-fatal; local cache still gates the UI. Server will reconcile on
    // next /api/auth/me hydrate (see syncDndFromServer).
  }
}

/** Reconcile local cache with what the server thinks. Called after /me. */
export function syncDndFromServer(dnd_until: string | null | undefined) {
  if (!dnd_until) { setLocalDndUntil(null); return; }
  const d = new Date(dnd_until);
  if (Number.isNaN(d.getTime())) return;
  setLocalDndUntil(d);
}

/** Short human label for the current DND state. Empty string if inactive. */
export function dndLabel(): string {
  const until = getLocalDndUntil();
  if (!until) return '';
  const ms = until.getTime() - Date.now();
  if (ms < 60_000) return 'less than a minute';
  const mins = Math.round(ms / 60_000);
  if (mins < 60) return `${mins} min`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} hr`;
  return until.toLocaleDateString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
}
