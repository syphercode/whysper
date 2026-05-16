import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, setToken } from '../lib/api';
import { useStore, User, Workspace } from '../lib/store';

const LOGIN_ERRORS: Record<string, string> = {
  invalid_credentials: 'Invalid credentials.',
  mfa_invalid: 'Invalid authenticator code.',
  suspended: 'Account suspended.',
  rate_limited: 'Too many attempts. Try again shortly.'
};

function humanizeLoginError(code: string | undefined): string {
  if (!code) return 'Login failed.';
  return LOGIN_ERRORS[code] || 'Login failed.';
}

export function Login() {
  const navigate = useNavigate();
  const setAuth = useStore(s => s.setAuth);
  const [search] = useSearchParams();
  const [workspace, setWorkspace] = useState(search.get('workspace') ?? 'syberjet');
  const [email, setEmail] = useState(search.get('email') ?? '');
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [mfaRequired, setMfaRequired] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // If we landed here via invite acceptance, surface a welcome line.
  useEffect(() => {
    if (search.get('email')) setError('Account created — sign in to continue.');
  }, [search]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const r = await api<{ token: string; user: User; workspaces?: Workspace[] }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ workspace, email, password, totp_code: totp || undefined })
      });
      setToken(r.token);
      // Default active workspace = the one they logged into (their home).
      const { setActiveWorkspaceId } = await import('../lib/api');
      setActiveWorkspaceId(r.user.workspace_id);
      const me = await api<{ user: User; workspace: Workspace; workspaces: Workspace[]; permissions: string[] }>(
        '/api/auth/me'
      );
      setAuth(me.user, me.workspace, me.permissions, me.workspaces);
      navigate('/');
    } catch (e: any) {
      if (e.payload?.error === 'mfa_required') {
        setMfaRequired(true);
        setError('Enter your authenticator code.');
      } else {
        setError(humanizeLoginError(e.payload?.error));
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-sj-ink relative overflow-hidden">
      {/* Decorative crimson glow */}
      <div className="absolute inset-0 pointer-events-none">
        <div className="absolute -top-32 -left-32 w-[480px] h-[480px] rounded-full bg-sj-crimson/10 blur-3xl" />
        <div className="absolute -bottom-32 -right-32 w-[480px] h-[480px] rounded-full bg-sj-crimson/5 blur-3xl" />
      </div>

      <div className="relative z-10 w-full max-w-md p-8 bg-sj-panel border border-sj-border rounded-lg shadow-2xl">
        <div className="flex items-baseline gap-2 mb-1">
          <span className="font-display text-3xl font-bold tracking-tight">Syber<span className="text-sj-crimson">Chat</span></span>
        </div>
        <p className="text-sj-muted text-sm mb-8 font-mono uppercase tracking-wider">Secure enterprise messaging</p>

        <form onSubmit={submit} className="space-y-4">
          <div>
            <label className="block text-xs font-mono uppercase tracking-wider text-sj-muted mb-1">Workspace</label>
            <input value={workspace} onChange={e => setWorkspace(e.target.value)}
              className="w-full px-3 py-2 bg-sj-panel2 border border-sj-border rounded text-sj-text font-mono focus:outline-none focus:border-sj-crimson"
              autoComplete="organization" />
          </div>
          <div>
            <label className="block text-xs font-mono uppercase tracking-wider text-sj-muted mb-1">Email</label>
            <input type="email" value={email} onChange={e => setEmail(e.target.value)}
              className="w-full px-3 py-2 bg-sj-panel2 border border-sj-border rounded text-sj-text focus:outline-none focus:border-sj-crimson"
              autoComplete="email" required />
          </div>
          <div>
            <label className="block text-xs font-mono uppercase tracking-wider text-sj-muted mb-1">Password</label>
            <input type="password" value={password} onChange={e => setPassword(e.target.value)}
              className="w-full px-3 py-2 bg-sj-panel2 border border-sj-border rounded text-sj-text focus:outline-none focus:border-sj-crimson"
              autoComplete="current-password" required />
          </div>
          {mfaRequired && (
            <div>
              <label className="block text-xs font-mono uppercase tracking-wider text-sj-muted mb-1">Authenticator code</label>
              <input value={totp} onChange={e => setTotp(e.target.value)}
                className="w-full px-3 py-2 bg-sj-panel2 border border-sj-border rounded text-sj-text font-mono text-center text-lg tracking-widest focus:outline-none focus:border-sj-crimson"
                maxLength={6} pattern="\d{6}" autoComplete="one-time-code" autoFocus />
            </div>
          )}

          {error && <div className="text-sj-crimson text-sm py-2">{error}</div>}

          <button type="submit" disabled={loading}
            className="w-full py-2.5 bg-sj-crimson hover:bg-sj-crimson_d transition-colors text-white font-medium rounded disabled:opacity-50 disabled:cursor-not-allowed">
            {loading ? 'Signing in…' : 'Sign in'}
          </button>

          <div className="text-center text-xs text-sj-dim font-mono pt-2">
            SSO via SAML / OIDC available — see workspace settings
          </div>
        </form>
      </div>
    </div>
  );
}
