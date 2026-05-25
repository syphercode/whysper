// Lightweight notification helpers: Web Audio "ding", browser Notification API,
// and local-prefs for global mute / sound toggles.

import { isDndActive } from './dnd';

const PREF_SOUND   = 'sc_notif_sound';
const PREF_DESKTOP = 'sc_notif_desktop';

export interface NotificationPrefs {
  sound: boolean;
  desktop: boolean;
  permission: NotificationPermission;
}

export function getPrefs(): NotificationPrefs {
  return {
    sound:   localStorage.getItem(PREF_SOUND)   !== 'off',
    desktop: localStorage.getItem(PREF_DESKTOP) !== 'off',
    permission: (typeof Notification !== 'undefined') ? Notification.permission : 'denied'
  };
}

export function setSoundEnabled(on: boolean) {
  if (on) localStorage.removeItem(PREF_SOUND);
  else    localStorage.setItem(PREF_SOUND, 'off');
}
export function setDesktopEnabled(on: boolean) {
  if (on) localStorage.removeItem(PREF_DESKTOP);
  else    localStorage.setItem(PREF_DESKTOP, 'off');
}

export async function requestDesktopPermission(): Promise<NotificationPermission> {
  if (typeof Notification === 'undefined') return 'denied';
  if (Notification.permission !== 'default') return Notification.permission;
  try { return await Notification.requestPermission(); }
  catch { return 'denied'; }
}

// Single shared AudioContext, lazily created on first ding.
let ctx: AudioContext | null = null;
function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!ctx) {
    const AC = (window.AudioContext || (window as any).webkitAudioContext);
    if (!AC) return null;
    ctx = new AC();
  }
  return ctx;
}

/** Play a soft two-tone ding (~120ms). No external assets. */
export function playDing() {
  if (isDndActive()) return;
  const prefs = getPrefs();
  if (!prefs.sound) return;
  const audio = getCtx();
  if (!audio) return;
  if (audio.state === 'suspended') audio.resume().catch(() => {});
  const now = audio.currentTime;
  // Two short sine pings, frequencies tuned to be perceptible but not jarring.
  for (const [delay, freq] of [[0, 880], [0.06, 1320]] as const) {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0, now + delay);
    gain.gain.linearRampToValueAtTime(0.18, now + delay + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + delay + 0.25);
    osc.connect(gain).connect(audio.destination);
    osc.start(now + delay);
    osc.stop(now + delay + 0.3);
  }
}

interface FireOpts {
  title: string;
  body: string;
  tag?: string;            // dedupe key (e.g. channel_id)
  onClick?: () => void;
  /** Force the desktop notification even when the tab is focused. Default: only when hidden. */
  alwaysFire?: boolean;
}

/** Fire a desktop Notification — silently no-ops if disabled or denied. */
export function fireDesktop(opts: FireOpts): Notification | null {
  if (typeof Notification === 'undefined') return null;
  if (isDndActive()) return null;
  const prefs = getPrefs();
  if (!prefs.desktop || prefs.permission !== 'granted') return null;
  if (!opts.alwaysFire && document.visibilityState === 'visible') return null;
  try {
    const n = new Notification(opts.title, {
      body: opts.body,
      tag: opts.tag,
      icon: '/favicon.ico',
      silent: true   // we play our own sound via WebAudio so the browser doesn't double-up
    });
    n.onclick = () => {
      window.focus();
      opts.onClick?.();
      n.close();
    };
    return n;
  } catch {
    return null;
  }
}
