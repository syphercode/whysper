import { useState, useEffect, useRef } from 'react';
import { useStore, Workspace } from '../lib/store';
import { switchWorkspace } from '../lib/workspace';
import { api } from '../lib/api';
import { Building2, Check, ChevronDown, Plus, Loader2, LogOut } from 'lucide-react';

export function CompanySwitcher() {
  const workspace = useStore(s => s.workspace);
  const workspaces = useStore(s => s.workspaces);
  const user = useStore(s => s.user);
  const canCreate = useStore(s => s.permissions.has('platform.admin'));
  const [open, setOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  // The user's "home" workspace is workspace they were originally rooted in.
  // Leaving it is disallowed by the backend, so suppress the action.
  const isHome = !!user && !!workspace && user.workspace_id === workspace.id;

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  if (!workspace) return null;
  const others = workspaces.filter(w => w.id !== workspace.id);
  // Show a dropdown if there are other workspaces OR the user can create one;
  // otherwise render a static workspace badge.
  const interactive = others.length > 0 || canCreate;

  if (!interactive) {
    return (
      <div className="px-3 py-2 mx-1 flex items-center gap-2 text-sm">
        <span
          className="inline-flex items-center justify-center w-6 h-6 rounded-md text-white shrink-0"
          style={{ backgroundColor: workspace.brand_primary || '#E31F26' }}
        >
          <Building2 size={13} />
        </span>
        <span className="truncate font-medium text-sj-text">{workspace.display_name}</span>
      </div>
    );
  }

  return (
    <div ref={wrapRef} className="relative mx-1">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        className="w-full flex items-center gap-2 px-3 py-2 text-sm rounded hover:bg-sj-panel2"
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span
          className="inline-flex items-center justify-center w-6 h-6 rounded-md text-white shrink-0"
          style={{ backgroundColor: workspace.brand_primary || '#E31F26' }}
        >
          <Building2 size={13} />
        </span>
        <span className="truncate font-medium text-sj-text flex-1 text-left">
          {workspace.display_name}
        </span>
        <ChevronDown size={14} className="text-sj-muted shrink-0" />
      </button>
      {open && (
        <div
          className="absolute left-0 right-0 mt-1 z-40 bg-sj-panel border border-sj-border rounded-md shadow-lg overflow-hidden"
          role="listbox"
        >
          <div className="px-3 py-1.5 text-[10px] uppercase tracking-wide text-sj-dim border-b border-sj-border">
            Companies
          </div>
          {workspaces.map(w => {
            const active = w.id === workspace.id;
            return (
              <button
                key={w.id}
                type="button"
                onClick={() => { setOpen(false); if (!active) switchWorkspace(w.id); }}
                className={`w-full flex items-center gap-2 px-3 py-2 text-sm text-left hover:bg-sj-panel2 ${
                  active ? 'bg-sj-panel2/40' : ''
                }`}
                role="option"
                aria-selected={active}
              >
                <span
                  className="inline-flex items-center justify-center w-6 h-6 rounded-md text-white shrink-0"
                  style={{ backgroundColor: w.brand_primary || '#E31F26' }}
                >
                  <Building2 size={13} />
                </span>
                <span className="truncate flex-1">{w.display_name}</span>
                {active && <Check size={14} className="text-sj-crimson shrink-0" />}
              </button>
            );
          })}
          {canCreate && (
            <button
              type="button"
              onClick={() => { setOpen(false); setCreateOpen(true); }}
              className="w-full flex items-center gap-2 px-3 py-2 text-sm text-left text-sj-muted hover:text-sj-text hover:bg-sj-panel2 border-t border-sj-border"
            >
              <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-sj-panel2 shrink-0">
                <Plus size={13} />
              </span>
              <span>New company</span>
            </button>
          )}
          {!isHome && (
            <button
              type="button"
              onClick={() => { setOpen(false); setLeaveOpen(true); }}
              className="w-full flex items-center gap-2 px-3 py-2 text-sm text-left text-sj-muted hover:text-red-300 hover:bg-red-900/20 border-t border-sj-border"
            >
              <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-sj-panel2 shrink-0">
                <LogOut size={13} />
              </span>
              <span>Leave {workspace.display_name}</span>
            </button>
          )}
        </div>
      )}
      {createOpen && (
        <CreateCompanyModal onClose={() => setCreateOpen(false)} />
      )}
      {leaveOpen && (
        <LeaveCompanyModal
          workspace={workspace}
          fallbackWorkspaceId={others[0]?.id}
          onClose={() => setLeaveOpen(false)}
        />
      )}
    </div>
  );
}

function LeaveCompanyModal({ workspace, fallbackWorkspaceId, onClose }: {
  workspace: Workspace;
  fallbackWorkspaceId?: string;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirmLeave() {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/me/workspaces/${workspace.id}/leave`, { method: 'POST' });
      if (fallbackWorkspaceId) {
        switchWorkspace(fallbackWorkspaceId);
      } else {
        // No other workspace to fall back to — sign out so they hit the
        // login screen and re-enter through their home workspace.
        const { setToken, setActiveWorkspaceId } = await import('../lib/api');
        setToken(null);
        setActiveWorkspaceId(null);
        window.location.assign('/login');
      }
    } catch (e: any) {
      const err = e.payload?.error;
      if (err === 'sole_admin') setError('You are the only admin. Promote someone else first.');
      else if (err === 'cannot_leave_home_workspace') setError('You can\'t leave your home company. An admin can deactivate your account.');
      else if (err === 'not_a_member') setError('You\'re not a member of this company.');
      else setError(err || 'Could not leave');
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4" onClick={onClose}>
      <div onClick={e => e.stopPropagation()}
        className="w-full max-w-sm bg-sj-panel border border-sj-border rounded-lg shadow-xl p-4 space-y-3">
        <div className="text-sm font-semibold text-sj-text">Leave {workspace.display_name}?</div>
        <div className="text-xs text-sj-muted">
          You'll lose access to channels, messages, and files in this company.
          An admin will need to re-add you to rejoin.
        </div>
        {error && <div className="text-xs text-red-400">{error}</div>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} disabled={busy}
            className="px-3 py-1.5 text-xs text-sj-muted hover:text-sj-text border border-sj-border rounded">
            Cancel
          </button>
          <button type="button" onClick={confirmLeave} disabled={busy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-red-600 hover:bg-red-700 text-white rounded disabled:opacity-50">
            {busy ? <><Loader2 size={12} className="animate-spin" /> Leaving…</> : 'Leave company'}
          </button>
        </div>
      </div>
    </div>
  );
}

function CreateCompanyModal({ onClose }: { onClose: () => void }) {
  const [slug, setSlug] = useState('');
  const [name, setName] = useState('');
  const [brandPrimary, setBrandPrimary] = useState('#E31F26');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function autoSlug(v: string) {
    setName(v);
    if (!slug || slug === slugify(name)) setSlug(slugify(v));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ workspace: Workspace }>('/api/admin/workspaces', {
        method: 'POST',
        body: JSON.stringify({
          slug: slug.trim(),
          display_name: name.trim(),
          brand_primary: brandPrimary
        })
      });
      // Switch into the new company immediately.
      switchWorkspace(r.workspace.id);
    } catch (e: any) {
      setError(humanize(e.payload?.error) || 'Could not create company');
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4" onClick={onClose}>
      <form
        onClick={e => e.stopPropagation()}
        onSubmit={submit}
        className="w-full max-w-sm bg-sj-panel border border-sj-border rounded-lg shadow-xl p-4 space-y-3"
      >
        <div className="text-sm font-semibold text-sj-text">New company</div>
        <div className="space-y-1">
          <label className="text-[11px] uppercase tracking-wide text-sj-dim">Display name</label>
          <input
            value={name}
            onChange={e => autoSlug(e.target.value)}
            placeholder="Acme Aerospace"
            className="w-full px-2 py-1.5 bg-sj-ink border border-sj-border rounded text-sm"
            autoFocus
            required
          />
        </div>
        <div className="space-y-1">
          <label className="text-[11px] uppercase tracking-wide text-sj-dim">Slug</label>
          <input
            value={slug}
            onChange={e => setSlug(slugify(e.target.value))}
            placeholder="acme"
            pattern="^[a-z0-9][a-z0-9_-]{1,62}[a-z0-9]$"
            className="w-full px-2 py-1.5 bg-sj-ink border border-sj-border rounded text-sm font-mono"
            required
          />
          <div className="text-[10px] text-sj-dim">Used for SSO + URLs. Lowercase letters, numbers, "-", "_".</div>
        </div>
        <div className="space-y-1">
          <label className="text-[11px] uppercase tracking-wide text-sj-dim">Brand color</label>
          <div className="flex items-center gap-2">
            <input
              type="color"
              value={brandPrimary}
              onChange={e => setBrandPrimary(e.target.value)}
              className="w-8 h-8 bg-transparent border border-sj-border rounded cursor-pointer"
            />
            <input
              value={brandPrimary}
              onChange={e => setBrandPrimary(e.target.value)}
              pattern="^#[0-9a-fA-F]{6}$"
              className="flex-1 px-2 py-1.5 bg-sj-ink border border-sj-border rounded text-sm font-mono"
            />
          </div>
        </div>
        {error && <div className="text-xs text-red-400">{error}</div>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} disabled={busy}
            className="px-3 py-1.5 text-xs text-sj-muted hover:text-sj-text border border-sj-border rounded">
            Cancel
          </button>
          <button type="submit" disabled={busy || !slug || !name}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-sj-crimson hover:bg-sj-crimson_d text-white rounded disabled:opacity-50">
            {busy ? <><Loader2 size={12} className="animate-spin" /> Creating…</> : 'Create company'}
          </button>
        </div>
      </form>
    </div>
  );
}

function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
}

function humanize(err: string | undefined): string | null {
  if (!err) return null;
  if (err === 'invalid_slug') return 'Slug must be 3+ chars, lowercase, no spaces.';
  if (err === 'forbidden') return 'You don\'t have permission to create companies.';
  if (err === 'display_name_required') return 'Display name is required.';
  if (err === 'invalid_input') return 'Check the slug and name and try again.';
  return err;
}
