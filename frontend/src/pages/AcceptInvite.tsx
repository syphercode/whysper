import { useEffect, useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { Lock, AlertCircle, Loader2, ShieldCheck } from 'lucide-react';

interface InviteInfo {
  email: string;
  role: string;
  workspace_slug: string;
  workspace_name: string;
  expires_at: string;
}

export function AcceptInvite() {
  const { token } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const [info, setInfo] = useState<InviteInfo | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [pw, setPw] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    fetch(`/api/invitations/${encodeURIComponent(token)}`)
      .then(async r => {
        if (r.status === 404) throw new Error('This invitation is not valid.');
        if (r.status === 410) throw new Error('This invitation has expired.');
        if (r.status === 409) throw new Error('This invitation was already accepted.');
        if (!r.ok) throw new Error(`Server error (${r.status}).`);
        return r.json();
      })
      .then(setInfo)
      .catch(e => setLoadErr(e.message));
  }, [token]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !token) return;
    if (pw.length < 12) { setErr('Password must be at least 12 characters.'); return; }
    if (pw !== confirm) { setErr('Passwords do not match.'); return; }
    setBusy(true); setErr(null);
    try {
      const r = await fetch(`/api/invitations/${encodeURIComponent(token)}/accept`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ display_name: name, password: pw })
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) {
        setErr(humanize(data.error));
        return;
      }
      // Account created — send them to the login page with the email prefilled via query.
      navigate(`/login?workspace=${encodeURIComponent(data.workspace_slug)}&email=${encodeURIComponent(data.email ?? info?.email ?? '')}`);
    } catch (e: any) {
      setErr(e.message || 'Could not accept invitation.');
    } finally {
      setBusy(false);
    }
  }

  if (loadErr) {
    return (
      <Shell>
        <div className="text-red-300 text-sm flex items-start gap-2"><AlertCircle size={14} className="mt-0.5" /><span>{loadErr}</span></div>
        <div className="mt-4 text-center"><Link to="/login" className="text-sj-crimson text-sm">Go to sign in</Link></div>
      </Shell>
    );
  }
  if (!info) {
    return <Shell><div className="text-sj-muted text-sm flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> Checking invitation…</div></Shell>;
  }

  return (
    <Shell>
      <div className="mb-4">
        <div className="text-xs uppercase tracking-wider font-mono text-sj-dim">You&apos;ve been invited to</div>
        <div className="text-2xl font-display font-semibold mt-0.5">{info.workspace_name}</div>
        <div className="text-sm text-sj-muted">{info.email} · {info.role}</div>
      </div>

      <form onSubmit={submit} className="space-y-3">
        <div>
          <label className="block text-xs font-mono uppercase tracking-wider text-sj-muted mb-1">Your name</label>
          <input value={name} onChange={e => setName(e.target.value)} autoFocus required
            className="w-full px-3 py-2 bg-sj-panel2 border border-sj-border rounded text-sj-text focus:outline-none focus:border-sj-crimson" />
        </div>
        <div>
          <label className="block text-xs font-mono uppercase tracking-wider text-sj-muted mb-1">Password (≥12 chars)</label>
          <input type="password" value={pw} onChange={e => setPw(e.target.value)} required minLength={12}
            className="w-full px-3 py-2 bg-sj-panel2 border border-sj-border rounded text-sj-text focus:outline-none focus:border-sj-crimson"
            autoComplete="new-password" />
        </div>
        <div>
          <label className="block text-xs font-mono uppercase tracking-wider text-sj-muted mb-1">Confirm password</label>
          <input type="password" value={confirm} onChange={e => setConfirm(e.target.value)} required minLength={12}
            className="w-full px-3 py-2 bg-sj-panel2 border border-sj-border rounded text-sj-text focus:outline-none focus:border-sj-crimson"
            autoComplete="new-password" />
        </div>
        {err && <div className="text-sj-crimson text-sm py-1">{err}</div>}
        <button type="submit" disabled={busy}
          className="w-full inline-flex items-center justify-center gap-2 py-2.5 bg-sj-crimson hover:bg-sj-crimson_d text-white font-medium rounded disabled:opacity-50">
          {busy ? <><Loader2 size={14} className="animate-spin" /> Creating…</> : <><ShieldCheck size={14} /> Create account</>}
        </button>
        <p className="text-[11px] text-sj-dim text-center">
          By creating an account you agree to your organization&apos;s acceptable-use policy.
        </p>
      </form>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-sj-ink">
      <div className="w-full max-w-md p-8 bg-sj-panel border border-sj-border rounded-lg shadow-2xl">
        <div className="flex items-baseline gap-2 mb-6">
          <span className="font-display text-3xl font-bold tracking-tight">Syber<span className="text-sj-crimson">Chat</span></span>
          <Lock size={14} className="text-sj-dim self-end mb-1" />
        </div>
        {children}
      </div>
    </div>
  );
}

function humanize(code?: string): string {
  if (!code) return 'Could not accept invitation.';
  const map: Record<string, string> = {
    invalid_token: 'This invitation link is not valid.',
    expired:       'This invitation has expired.',
    already_accepted: 'This invitation was already accepted.',
    user_exists:   'An account with this email already exists in the workspace.',
    min_length_12: 'Password must be at least 12 characters.',
    max_length_200: 'Password is absurdly long.',
    no_variety:    'Password must have some variety.'
  };
  return map[code] || code;
}
