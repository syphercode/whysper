import type { User, Presence } from './store';

/** Returns the effective presence for a user — honors live store overrides + offline if missing. */
export function effectivePresence(user: User | undefined, override?: Presence): Presence {
  return override ?? user?.presence ?? 'offline';
}

/** Returns the current custom status if it hasn't expired yet, else nulls. */
export function effectiveStatus(user: User | undefined): { emoji: string | null; text: string | null } {
  if (!user) return { emoji: null, text: null };
  const exp = user.status_expires_at;
  if (exp && new Date(exp).getTime() < Date.now()) {
    return { emoji: null, text: null };
  }
  return {
    emoji: user.status_emoji ?? null,
    text:  user.status_text ?? null
  };
}

/** Returns a concise label combining presence + status, e.g. "🌴 Vacation". */
export function statusLabel(user: User | undefined): string | null {
  const { emoji, text } = effectiveStatus(user);
  if (emoji && text) return `${emoji} ${text}`;
  if (emoji) return emoji;
  if (text) return text;
  return null;
}
