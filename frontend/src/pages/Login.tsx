import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, setToken } from '../lib/api';
import { useStore, User, Workspace } from '../lib/store';
import { InstallAppButton } from '../components/InstallAppButton';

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
  const [branding, setBranding] = useState<{
    product_name: string | null;
    product_tagline: string | null;
    logo_data_url: string | null;
    footer_text: string | null;
    support_email: string | null;
  } | null>(null);

  // If we landed here via invite acceptance, surface a welcome line.
  useEffect(() => {
    if (search.get('email')) setError('Account created — sign in to continue.');
  }, [search]);

  // Per-workspace whitelabel — fetched unauthenticated by slug, debounced.
  useEffect(() => {
    const slug = workspace.trim();
    if (!slug) { setBranding(null); return; }
    const ctrl = new AbortController();
    const t = window.setTimeout(async () => {
      try {
        const r = await fetch(`/api/public/workspaces/${encodeURIComponent(slug)}/branding`, { signal: ctrl.signal });
        if (!r.ok) { setBranding(null); return; }
        setBranding(await r.json());
      } catch { /* aborted or offline — ignore */ }
    }, 350);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [workspace]);

  const productName = branding?.product_name?.trim() || 'Whysper';
  const tagline     = branding?.product_tagline?.trim() || 'Secure Enterprise Messaging';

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
    <div className="min-h-screen flex items-center justify-center bg-black relative overflow-hidden">
      {/* Decorative dark-purple + blue glows */}
      <div className="absolute inset-0 pointer-events-none">
        <div className="absolute -top-32 -left-32 w-[520px] h-[520px] rounded-full bg-purple-900/30 blur-3xl" />
        <div className="absolute -bottom-32 -right-32 w-[520px] h-[520px] rounded-full bg-blue-900/30 blur-3xl" />
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[640px] h-[640px] rounded-full bg-indigo-950/20 blur-3xl" />
      </div>

      <div className="relative z-10 w-full max-w-md p-8 bg-zinc-950/80 backdrop-blur border border-purple-900/40 rounded-lg shadow-2xl">
        {branding?.logo_data_url && (
          <img
            src={branding.logo_data_url}
            alt={`${productName} logo`}
            className="h-12 max-w-[240px] object-contain mb-3"
          />
        )}
        <div className="mb-1">
          <span className="font-display text-4xl font-bold tracking-tight bg-gradient-to-r from-purple-400 via-indigo-400 to-blue-400 bg-clip-text text-transparent">
            {productName}
          </span>
        </div>
        <p className="text-purple-200/70 text-sm mb-8 font-mono uppercase tracking-wider">
          {tagline}
        </p>

        <form onSubmit={submit} className="space-y-4">
          <div>
            <label className="block text-xs font-mono uppercase tracking-wider text-purple-200/70 mb-1">Workspace</label>
            <input value={workspace} onChange={e => setWorkspace(e.target.value)}
              className="w-full px-3 py-2 bg-zinc-900 border border-zinc-800 rounded text-white font-mono focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40"
              autoComplete="organization" />
          </div>
          <div>
            <label className="block text-xs font-mono uppercase tracking-wider text-purple-200/70 mb-1">Email</label>
            <input type="email" value={email} onChange={e => setEmail(e.target.value)}
              className="w-full px-3 py-2 bg-zinc-900 border border-zinc-800 rounded text-white focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40"
              autoComplete="email" required />
          </div>
          <div>
            <label className="block text-xs font-mono uppercase tracking-wider text-purple-200/70 mb-1">Password</label>
            <input type="password" value={password} onChange={e => setPassword(e.target.value)}
              className="w-full px-3 py-2 bg-zinc-900 border border-zinc-800 rounded text-white focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40"
              autoComplete="current-password" required />
          </div>
          {mfaRequired && (
            <div>
              <label className="block text-xs font-mono uppercase tracking-wider text-purple-200/70 mb-1">Authenticator code</label>
              <input value={totp} onChange={e => setTotp(e.target.value)}
                className="w-full px-3 py-2 bg-zinc-900 border border-zinc-800 rounded text-white font-mono text-center text-lg tracking-widest focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500/40"
                maxLength={6} pattern="\d{6}" autoComplete="one-time-code" autoFocus />
            </div>
          )}

          {error && <div className="text-rose-300 text-sm py-2">{error}</div>}

          <button type="submit" disabled={loading}
            className="w-full py-2.5 bg-gradient-to-r from-purple-700 to-blue-600 hover:from-purple-600 hover:to-blue-500 transition-colors text-white font-medium rounded shadow-lg shadow-purple-900/30 disabled:opacity-50 disabled:cursor-not-allowed">
            {loading ? 'Signing in…' : 'Sign in'}
          </button>

          <div className="text-center text-xs text-purple-200/40 font-mono pt-2 space-y-1">
            {branding?.footer_text
              ? <div>{branding.footer_text}</div>
              : <div>SSO via SAML / OIDC available — see workspace settings</div>}
            {branding?.support_email && (
              <div>
                Need help?{' '}
                <a href={`mailto:${branding.support_email}`} className="underline hover:text-purple-200">
                  {branding.support_email}
                </a>
              </div>
            )}
          </div>
        </form>

        <div className="mt-6 pt-4 border-t border-purple-900/30 flex justify-center">
          <InstallAppButton variant="login" />
        </div>
      </div>
    </div>
  );
}
