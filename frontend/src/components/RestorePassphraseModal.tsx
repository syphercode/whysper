import { useState } from 'react';
import { useStore } from '../lib/store';
import { restoreFromPassphrase, bootstrapIdentity } from '../lib/e2ee';
import { Lock, Loader2, AlertCircle, X } from 'lucide-react';

interface Props {
  open: boolean;
  userId: string;
  /** Called once we're done — either restored or chose to start fresh. */
  onDone: () => void;
}

export function RestorePassphraseModal({ open, userId, onDone }: Props) {
  const toast = useStore(s => s.toast);
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function restore() {
    if (!pw || busy) return;
    setBusy(true); setErr(null);
    try {
      await restoreFromPassphrase(userId, pw);
      toast('success', 'Encrypted history is now available on this device.');
      onDone();
    } catch (e: any) {
      if (e?.message === 'wrong_passphrase') setErr('Wrong passphrase. Try again.');
      else setErr(e?.message || 'Could not restore. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function skip() {
    if (busy) return;
    if (!window.confirm("Start fresh? You won't be able to read old encrypted messages on this device. (Other devices keep working.)")) return;
    setBusy(true);
    try {
      await bootstrapIdentity(userId);
      toast('warn', 'New encryption key generated. Old encrypted messages on this device will be unreadable.');
      onDone();
    } catch (e: any) {
      toast('error', e?.message || 'Could not set up encryption');
    } finally {
      setBusy(false);
    }
  }

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm animate-fadeIn"
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Restore encryption key"
        className="w-full max-w-md bg-sj-panel border border-cyan-700/60 rounded-lg shadow-pop overflow-hidden"
      >
        <header className="h-12 px-4 flex items-center justify-between border-b border-cyan-900/50 bg-cyan-950/30">
          <span className="font-display font-semibold text-sm inline-flex items-center gap-2 text-cyan-200">
            <Lock size={14} /> Restore encrypted access
          </span>
          {/* No close button — this gates E2EE functionality and we need a decision. */}
          <span className="text-[10px] text-cyan-400 font-mono uppercase tracking-wide">Secure</span>
        </header>

        <div className="p-4 space-y-3">
          <p className="text-sm text-sj-text leading-relaxed">
            This device has no encryption key yet. Enter your passphrase to restore the one you saved on another device.
          </p>

          <input
            type="password"
            autoFocus
            value={pw}
            onChange={e => setPw(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') restore(); }}
            placeholder="Encryption passphrase"
            className="w-full px-3 py-2 bg-sj-panel2 border border-sj-border rounded text-sm font-mono focus:outline-none focus:border-cyan-500"
            autoComplete="current-password"
          />

          {err && (
            <div className="text-xs px-3 py-2 rounded border border-red-700/50 bg-red-900/30 text-red-200 inline-flex items-start gap-2">
              <AlertCircle size={13} className="mt-0.5 shrink-0" />
              <span>{err}</span>
            </div>
          )}

          <ul className="text-xs text-sj-muted space-y-1 list-disc pl-5">
            <li>If you can&apos;t remember it, you can start fresh — but old encrypted messages on this device will stay unreadable.</li>
            <li>Once you restore, this device can read every encrypted channel you&apos;re a member of.</li>
          </ul>
        </div>

        <footer className="flex items-center justify-between gap-2 px-4 py-3 border-t border-cyan-900/50">
          <button onClick={skip} disabled={busy}
            className="px-2.5 py-1.5 text-xs text-sj-muted hover:text-sj-crimson disabled:opacity-50">
            Skip — start fresh
          </button>
          <button onClick={restore} disabled={busy || !pw}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white rounded">
            {busy ? <><Loader2 size={12} className="animate-spin" /> Restoring…</> : 'Restore'}
          </button>
        </footer>
      </div>
    </div>
  );
}
