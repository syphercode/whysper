import { useState, useEffect } from 'react';
import { api } from '../lib/api';
import { useStore } from '../lib/store';
import { ShieldCheck, KeyRound, ShieldOff, AlertCircle, CheckCircle2, Bell, BellOff, Volume2, VolumeX, Lock, Loader2, Trash2 } from 'lucide-react';
import {
  getPrefs, setSoundEnabled, setDesktopEnabled, requestDesktopPermission, playDing
} from '../lib/notifications';
import { enrollPassphrase, hasServerBundle, clearServerBundle } from '../lib/e2ee';
import { pushStatus, enablePush, disablePush, type PushStatus } from '../lib/push';
import { Smartphone } from 'lucide-react';

type Tab = 'password' | 'totp' | 'notifications' | 'encryption';

export function SettingsPanel() {
  const user = useStore(s => s.user);
  const [tab, setTab] = useState<Tab>('notifications');

  return (
    <div className="flex-1 overflow-hidden flex flex-col">
      <div className="px-3 py-2 border-b border-sj-border bg-sj-panel2/40 text-xs">
        <div className="font-display font-semibold text-sj-text">{user?.display_name}</div>
        <div className="text-sj-dim font-mono">{user?.email}</div>
      </div>
      <div className="flex border-b border-sj-border text-xs font-medium shrink-0 overflow-x-auto">
        <TabBtn label="Notifications" icon={<Bell size={13} />}        active={tab==='notifications'} onClick={()=>setTab('notifications')} />
        <TabBtn label="Encryption"    icon={<Lock size={13} />}        active={tab==='encryption'}    onClick={()=>setTab('encryption')} />
        <TabBtn label="Password"      icon={<KeyRound size={13} />}    active={tab==='password'}      onClick={()=>setTab('password')} />
        <TabBtn label="2FA / TOTP"    icon={<ShieldCheck size={13} />} active={tab==='totp'}          onClick={()=>setTab('totp')} />
      </div>
      <div className="flex-1 overflow-y-auto p-3 text-sm">
        {tab === 'notifications' && <NotificationsTab />}
        {tab === 'encryption' && <EncryptionTab />}
        {tab === 'password' && <PasswordTab />}
        {tab === 'totp' && <TotpTab />}
      </div>
    </div>
  );
}

// ---- notifications -------------------------------------------------------
function NotificationsTab() {
  const [prefs, setPrefs] = useState(() => getPrefs());
  const [busy, setBusy] = useState(false);
  const [push, setPush] = useState<PushStatus | null>(null);
  const [pushBusy, setPushBusy] = useState(false);

  function refresh() { setPrefs(getPrefs()); }
  useEffect(() => { pushStatus().then(setPush).catch(() => {}); }, []);

  async function refreshPush() {
    try { setPush(await pushStatus()); } catch { /* ignore */ }
  }

  async function togglePush(on: boolean) {
    setPushBusy(true);
    try {
      if (on) {
        const r = await enablePush();
        if (!r.ok) {
          alert(r.reason === 'server_disabled'
            ? 'Push isn\'t configured on the server (VAPID keys missing).'
            : r.reason === 'permission_denied'
              ? 'Browser denied notification permission.'
              : 'Push is not supported in this browser.');
        }
      } else {
        await disablePush();
      }
    } finally {
      await refreshPush();
      setPushBusy(false);
    }
  }

  async function enableDesktop() {
    setBusy(true);
    await requestDesktopPermission();
    setDesktopEnabled(true);
    refresh();
    setBusy(false);
  }
  function toggleDesktop(on: boolean) { setDesktopEnabled(on); refresh(); }
  function toggleSound(on: boolean) { setSoundEnabled(on); refresh(); }

  const permLabel =
    prefs.permission === 'granted' ? 'Granted'
    : prefs.permission === 'denied' ? 'Denied — change in browser site settings'
    : 'Not yet requested';

  return (
    <div className="space-y-5">
      <p className="text-xs text-sj-muted leading-relaxed">
        Notifications are controlled here and per-channel from each channel's header.
      </p>

      <section className="space-y-2">
        <div className="flex items-center gap-2">
          {prefs.desktop && prefs.permission === 'granted' ? <Bell size={14} className="text-sj-text" /> : <BellOff size={14} className="text-sj-muted" />}
          <div className="font-medium text-sj-text">Desktop notifications</div>
        </div>
        <p className="text-xs text-sj-muted">When the tab is in the background, show a system notification for @mentions and DMs.</p>
        <div className="flex items-center gap-2">
          {prefs.permission !== 'granted' ? (
            <button
              onClick={enableDesktop}
              disabled={busy || prefs.permission === 'denied'}
              className="px-2.5 py-1 text-xs bg-sj-crimson hover:bg-sj-crimson_d disabled:opacity-50 text-white rounded"
            >
              {prefs.permission === 'denied' ? 'Browser blocked' : 'Enable'}
            </button>
          ) : (
            <Toggle label="On" value={prefs.desktop} onChange={toggleDesktop} />
          )}
          <span className="text-[11px] text-sj-dim">{permLabel}</span>
        </div>
      </section>

      <section className="space-y-2 border-t border-sj-border pt-4">
        <div className="flex items-center gap-2">
          {prefs.sound ? <Volume2 size={14} className="text-sj-text" /> : <VolumeX size={14} className="text-sj-muted" />}
          <div className="font-medium text-sj-text">Mention sound</div>
        </div>
        <p className="text-xs text-sj-muted">Play a soft ding when someone @-mentions you.</p>
        <div className="flex items-center gap-2">
          <Toggle label={prefs.sound ? 'On' : 'Off'} value={prefs.sound} onChange={toggleSound} />
          <button onClick={() => playDing()}
            className="px-2 py-1 text-[11px] bg-sj-panel2 hover:bg-sj-panel3 border border-sj-border rounded text-sj-muted">
            Test
          </button>
        </div>
      </section>

      <section className="space-y-2 border-t border-sj-border pt-4">
        <div className="flex items-center gap-2">
          <Smartphone size={14} className={push?.subscribed ? 'text-sj-text' : 'text-sj-muted'} />
          <div className="font-medium text-sj-text">Mobile / background push</div>
          {push?.subscribed && <span className="text-[11px] text-emerald-300">Enabled</span>}
        </div>
        <p className="text-xs text-sj-muted">
          Fire notifications even when this browser tab is closed. Works on most modern desktop +
          Android browsers and on iOS 16.4+ when the app is added to the home screen.
        </p>
        {!push?.supported && (
          <p className="text-[11px] text-amber-300">Push isn&apos;t supported in this browser.</p>
        )}
        {push?.supported && !push.serverEnabled && (
          <p className="text-[11px] text-amber-300">Server hasn&apos;t configured VAPID keys yet.</p>
        )}
        {push?.supported && push.serverEnabled && (
          <div className="flex items-center gap-2">
            <Toggle
              value={push.subscribed}
              onChange={togglePush}
              label={push.subscribed ? 'On' : 'Off'}
            />
            <span className="text-[11px] text-sj-dim">
              {pushBusy ? 'Working…' : push.permission === 'denied' ? 'Permission blocked — change in site settings' : ''}
            </span>
          </div>
        )}
      </section>

      <p className="text-[11px] text-sj-dim pt-2 border-t border-sj-border">
        Desktop + sound prefs are stored locally in this browser. Push subscriptions and per-channel mute are shared across your sessions.
      </p>
    </div>
  );
}

// ---- encryption (multi-device key bundle) ------------------------------
function EncryptionTab() {
  const me = useStore(s => s.user);
  const toast = useStore(s => s.toast);
  const [hasBundle, setHasBundle] = useState<boolean | null>(null);
  const [pw, setPw] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [showForm, setShowForm] = useState(false);

  useEffect(() => {
    hasServerBundle()
      .then(setHasBundle)
      .catch(() => setHasBundle(false));
  }, []);

  async function enroll() {
    if (!me) return;
    if (pw.length < 12) { toast('error', 'Use a passphrase of at least 12 characters.'); return; }
    if (pw !== confirm) { toast('error', 'Passphrases do not match.'); return; }
    setBusy(true);
    try {
      await enrollPassphrase(me.id, pw);
      setHasBundle(true);
      setPw(''); setConfirm(''); setShowForm(false);
      toast('success', 'Encryption passphrase saved. You can now restore on another device.');
    } catch (e: any) {
      toast('error', e?.message || 'Could not save passphrase');
    } finally {
      setBusy(false);
    }
  }

  async function clear() {
    if (!window.confirm('Remove the encryption bundle from the server? You\'ll need to set a new passphrase before restoring on a new device.')) return;
    setBusy(true);
    try {
      await clearServerBundle();
      setHasBundle(false);
      toast('success', 'Encryption bundle removed.');
    } catch (e: any) {
      toast('error', e?.message || 'Could not remove bundle');
    } finally {
      setBusy(false);
    }
  }

  const strength = pw.length === 0 ? '' :
                   pw.length < 12 ? 'too short' :
                   pw.length < 16 ? 'ok' :
                   pw.length < 24 ? 'strong' : 'very strong';
  const matches = pw.length > 0 && pw === confirm;

  return (
    <div className="space-y-5">
      <p className="text-xs text-sj-muted leading-relaxed">
        End-to-end encrypted channels use a private key that lives only in this browser. To read them
        from another device, set a passphrase. We&apos;ll store an encrypted copy of your key on the
        server &mdash; only your passphrase can unlock it.
      </p>

      <section className="space-y-2">
        <div className="flex items-center gap-2">
          <Lock size={14} className={hasBundle ? 'text-cyan-400' : 'text-sj-muted'} />
          <div className="font-medium text-sj-text">Cross-device access</div>
          {hasBundle === null && <Loader2 size={12} className="animate-spin text-sj-dim" />}
          {hasBundle === true && <span className="text-[11px] text-cyan-300">Set up</span>}
          {hasBundle === false && <span className="text-[11px] text-sj-dim">Not set up</span>}
        </div>
        <p className="text-xs text-sj-muted">
          {hasBundle
            ? 'A wrapped copy of your key lives on the server. Sign in on another device and enter your passphrase to read your encrypted history there.'
            : "Without this, signing in elsewhere will create a fresh key and you won't be able to read old encrypted messages from that device."}
        </p>

        {!showForm && (
          <button
            onClick={() => setShowForm(true)}
            disabled={busy}
            className="px-2.5 py-1 text-xs bg-sj-crimson hover:bg-sj-crimson_d disabled:opacity-50 text-white rounded"
          >
            {hasBundle ? 'Change passphrase' : 'Set a passphrase'}
          </button>
        )}

        {showForm && (
          <div className="p-3 rounded border border-sj-border bg-sj-panel2 space-y-2">
            <Field
              label="Passphrase (≥12 characters)"
              type="password"
              value={pw}
              onChange={setPw}
              autoComplete="new-password"
            />
            <Field
              label="Confirm passphrase"
              type="password"
              value={confirm}
              onChange={setConfirm}
              autoComplete="new-password"
            />
            <div className="text-[11px] text-sj-dim font-mono flex items-center gap-3">
              <span className={pw.length >= 12 ? 'text-emerald-400' : ''}>strength: {strength || '—'}</span>
              <span className={matches ? 'text-emerald-400' : ''}>match: {matches ? 'yes' : 'no'}</span>
            </div>
            <div className="text-[11px] text-amber-300 px-2 py-1 rounded border border-amber-700/40 bg-amber-900/20">
              <AlertCircle size={11} className="inline mr-1 -mt-0.5" />
              If you forget this passphrase, your encrypted history can&apos;t be recovered. We don&apos;t
              store it and no admin can reset it.
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => { setShowForm(false); setPw(''); setConfirm(''); }}
                className="px-2.5 py-1 text-xs text-sj-muted hover:text-sj-text">Cancel</button>
              <button
                onClick={enroll}
                disabled={busy || pw.length < 12 || pw !== confirm}
                className="px-2.5 py-1 text-xs bg-sj-crimson hover:bg-sj-crimson_d disabled:opacity-50 text-white rounded inline-flex items-center gap-1.5"
              >
                {busy ? <><Loader2 size={11} className="animate-spin" /> Saving…</> : 'Save passphrase'}
              </button>
            </div>
          </div>
        )}
      </section>

      {hasBundle && (
        <section className="border-t border-sj-border pt-3">
          <button
            onClick={clear}
            disabled={busy}
            className="inline-flex items-center gap-1.5 px-2 py-1 text-xs text-sj-muted hover:text-sj-crimson disabled:opacity-50"
          >
            <Trash2 size={11} /> Remove encrypted bundle from server
          </button>
        </section>
      )}
    </div>
  );
}

function Toggle({ value, onChange, label }: { value: boolean; onChange: (on: boolean) => void; label: string }) {
  return (
    <button
      role="switch"
      aria-checked={value}
      onClick={() => onChange(!value)}
      className={`relative w-9 h-5 rounded-full transition-colors ${value ? 'bg-sj-crimson' : 'bg-sj-panel3'}`}
    >
      <span className={`absolute top-0.5 ${value ? 'left-[18px]' : 'left-0.5'} w-4 h-4 rounded-full bg-white transition-all`} />
      <span className="sr-only">{label}</span>
    </button>
  );
}

function TabBtn({ label, icon, active, onClick }:
                { label: string; icon: React.ReactNode; active: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick}
      className={`flex-1 px-3 py-2 flex items-center justify-center gap-1.5 transition-colors ${
        active ? 'text-sj-text bg-sj-panel2 border-b-2 border-sj-crimson -mb-px'
               : 'text-sj-muted hover:text-sj-text hover:bg-sj-panel2/60'
      }`}>{icon}{label}</button>
  );
}

// ---- password ------------------------------------------------------------
function PasswordTab() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const len = next.length;
  const ok = len >= 12 && next === confirm && current.length > 0;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ok) return;
    setBusy(true); setErr(null); setDone(false);
    try {
      await api('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ current_password: current, new_password: next })
      });
      setDone(true);
      setCurrent(''); setNext(''); setConfirm('');
    } catch (e: any) {
      setErr(humanize(e.payload?.error || e.message));
    } finally { setBusy(false); }
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <p className="text-xs text-sj-muted">
        Changing your password will sign out other sessions. Your current session stays active.
      </p>
      <Field label="Current password" type="password" value={current} onChange={setCurrent} autoComplete="current-password" />
      <Field label="New password" type="password" value={next} onChange={setNext} autoComplete="new-password" />
      <Field label="Confirm new password" type="password" value={confirm} onChange={setConfirm} autoComplete="new-password" />
      <div className="text-[11px] text-sj-dim flex items-center gap-3 font-mono">
        <span className={len >= 12 ? 'text-emerald-400' : ''}>≥12 chars: {len}/12</span>
        <span className={(next === confirm && len > 0) ? 'text-emerald-400' : ''}>matches: {next === confirm && len > 0 ? 'yes' : 'no'}</span>
      </div>
      {err && <ErrLine msg={err} />}
      {done && <OkLine msg="Password changed." />}
      <button type="submit" disabled={!ok || busy}
        className="w-full py-2 rounded bg-sj-crimson hover:bg-sj-crimson/90 disabled:bg-sj-panel3 disabled:text-sj-dim text-white font-medium text-sm transition-colors">
        {busy ? 'Changing…' : 'Change password'}
      </button>
    </form>
  );
}

// ---- TOTP ----------------------------------------------------------------
function TotpTab() {
  // We don't know enrollment state from /me; check by trying disable with bad pw.
  // Simpler: just expose both actions; backend will refuse disable if not enrolled.
  const [enrollment, setEnrollment] = useState<{ secret: string; otpauth_url: string } | null>(null);
  const [code, setCode] = useState('');
  const [pwForDisable, setPwForDisable] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<'enrolled' | 'disabled' | null>(null);

  async function start() {
    setBusy(true); setErr(null);
    try {
      const r = await api<{ secret: string; otpauth_url: string }>('/api/auth/totp/start', { method: 'POST' });
      setEnrollment(r);
    } catch (e: any) { setErr(humanize(e.payload?.error || e.message)); }
    finally { setBusy(false); }
  }

  async function confirm() {
    if (code.length < 6) return;
    setBusy(true); setErr(null);
    try {
      await api('/api/auth/totp/confirm', { method: 'POST', body: JSON.stringify({ code }) });
      setEnrollment(null); setCode(''); setDone('enrolled');
    } catch (e: any) { setErr(humanize(e.payload?.error || e.message)); }
    finally { setBusy(false); }
  }

  async function disable() {
    if (!pwForDisable) return;
    setBusy(true); setErr(null);
    try {
      await api('/api/auth/totp/disable', { method: 'POST', body: JSON.stringify({ current_password: pwForDisable }) });
      setPwForDisable(''); setDone('disabled');
    } catch (e: any) { setErr(humanize(e.payload?.error || e.message)); }
    finally { setBusy(false); }
  }

  return (
    <div className="space-y-4">
      <p className="text-xs text-sj-muted">
        TOTP (time-based one-time password) adds a second factor at sign-in.
        Use an authenticator app like 1Password, Authy, or Google Authenticator.
      </p>

      {!enrollment && (
        <button onClick={start} disabled={busy}
          className="w-full py-2 rounded bg-sj-crimson hover:bg-sj-crimson/90 disabled:bg-sj-panel3 text-white font-medium text-sm transition-colors flex items-center justify-center gap-2">
          <ShieldCheck size={14} /> Enroll a new TOTP device
        </button>
      )}

      {enrollment && (
        <div className="border border-sj-border rounded p-3 bg-sj-panel2 space-y-3">
          <div className="text-xs text-sj-muted">Scan with your authenticator app, or enter the secret manually:</div>
          <QRCodeImg value={enrollment.otpauth_url} />
          <div className="font-mono text-[11px] break-all bg-sj-ink p-2 rounded border border-sj-border select-all">
            {enrollment.secret}
          </div>
          <Field label="6-digit code from app" value={code} onChange={setCode} inputMode="numeric" maxLength={8} />
          <button onClick={confirm} disabled={busy || code.length < 6}
            className="w-full py-1.5 rounded bg-sj-crimson hover:bg-sj-crimson/90 disabled:bg-sj-panel3 text-white text-sm transition-colors">
            {busy ? 'Verifying…' : 'Confirm enrollment'}
          </button>
        </div>
      )}

      <div className="border-t border-sj-border pt-3 space-y-2">
        <div className="text-xs font-medium text-sj-text flex items-center gap-1.5"><ShieldOff size={13} /> Disable TOTP</div>
        <Field label="Current password" type="password" value={pwForDisable} onChange={setPwForDisable} />
        <button onClick={disable} disabled={busy || !pwForDisable}
          className="w-full py-1.5 rounded border border-sj-border bg-sj-panel2 hover:bg-sj-panel3 disabled:opacity-50 text-sj-text text-sm transition-colors">
          Disable TOTP
        </button>
      </div>

      {err && <ErrLine msg={err} />}
      {done === 'enrolled' && <OkLine msg="TOTP enrolled. You'll be prompted for a code on next sign-in." />}
      {done === 'disabled' && <OkLine msg="TOTP disabled." />}
    </div>
  );
}

// ---- helpers -------------------------------------------------------------
function Field({ label, value, onChange, type = 'text', autoComplete, inputMode, maxLength }:
  { label: string; value: string; onChange: (v: string) => void; type?: string;
    autoComplete?: string; inputMode?: any; maxLength?: number }) {
  return (
    <label className="block space-y-1">
      <span className="text-[11px] uppercase tracking-wider text-sj-muted font-medium">{label}</span>
      <input value={value} onChange={(e) => onChange(e.target.value)}
        type={type} autoComplete={autoComplete} inputMode={inputMode} maxLength={maxLength}
        className="w-full px-2.5 py-1.5 bg-sj-ink border border-sj-border rounded text-sm font-mono focus:outline-none focus:border-sj-crimson"
      />
    </label>
  );
}

function ErrLine({ msg }: { msg: string }) {
  return <div className="text-xs text-red-400 flex items-start gap-1.5"><AlertCircle size={13} className="mt-0.5 shrink-0" /><span>{msg}</span></div>;
}
function OkLine({ msg }: { msg: string }) {
  return <div className="text-xs text-emerald-400 flex items-start gap-1.5"><CheckCircle2 size={13} className="mt-0.5 shrink-0" /><span>{msg}</span></div>;
}

function humanize(err: string): string {
  const map: Record<string, string> = {
    bad_current_password: 'Current password is incorrect.',
    bad_code: 'Code is incorrect or expired. Try the next one your app shows.',
    no_pending_enrollment: 'No enrollment in progress — click "Enroll" to start.',
    min_length_12: 'New password must be at least 12 characters.',
    max_length_200: 'New password is absurdly long.',
    no_variety: 'New password must have some variety.',
    invalid_input: 'Check the form and try again.'
  };
  return map[err] || err;
}

// ---- inline QR code ------------------------------------------------------
// Local QR generation via 'qrcode' lib — emits a data: URL so it works under
// our strict CSP (img-src 'self' data: blob:).
import QRCode from 'qrcode';
function QRCodeImg({ value }: { value: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    QRCode.toDataURL(value, { margin: 1, width: 180, errorCorrectionLevel: 'M' })
      .then(setSrc)
      .catch(() => setSrc(null));
  }, [value]);
  if (!src) return <div className="text-[10px] text-sj-dim font-mono break-all px-2 py-1">{value}</div>;
  return (
    <div className="flex justify-center">
      <img src={src} alt="TOTP QR" width={180} height={180} className="bg-white rounded p-1" />
    </div>
  );
}
