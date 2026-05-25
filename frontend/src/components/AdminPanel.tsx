import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useStore, Workspace } from '../lib/store';
import { Check, X, AlertTriangle, Download, Lock, Users as UsersIcon, UserPlus, ShieldCheck, Power, KeyRound, Image as ImageIcon, Loader2 } from 'lucide-react';

type Tab = 'audit' | 'holds' | 'export' | 'users' | 'dlp' | 'retention' | 'roles' | 'workspace' | 'whitelabel';

export function AdminPanel() {
  const [tab, setTab] = useState<Tab>('audit');
  return (
    <div className="flex-1 overflow-hidden flex flex-col">
      <div className="flex gap-1 px-3 py-2 border-b border-sj-border text-xs shrink-0 overflow-x-auto">
        {([
          ['audit', 'Audit log'],
          ['users', 'Users'],
          ['roles', 'Roles'],
          ['holds', 'Legal holds'],
          ['export', 'eDiscovery'],
          ['dlp', 'DLP rules'],
          ['retention', 'Retention'],
          ['workspace', 'Workspace'],
          ['whitelabel', 'Whitelabel']
        ] as const).map(([key, label]) => (
          <button key={key} onClick={() => setTab(key)}
            className={`px-2 py-1 rounded shrink-0 ${tab === key ? 'bg-sj-crimson text-white' : 'text-sj-muted hover:bg-sj-panel2'}`}>
            {label}
          </button>
        ))}
      </div>
      <div className="flex-1 overflow-y-auto p-3">
        {tab === 'audit' && <AuditTab />}
        {tab === 'users' && <UsersTab />}
        {tab === 'roles' && <RolesTab />}
        {tab === 'holds' && <HoldsTab />}
        {tab === 'export' && <ExportTab />}
        {tab === 'dlp' && <DlpTab />}
        {tab === 'retention' && <RetentionTab />}
        {tab === 'workspace' && <WorkspaceTab />}
        {tab === 'whitelabel' && <WhitelabelTab />}
      </div>
    </div>
  );
}

function AuditTab() {
  const [entries, setEntries] = useState<any[]>([]);
  const [verify, setVerify] = useState<{ intact: boolean; broken_at_id: number | null } | null>(null);
  const [loading, setLoading] = useState(false);

  // Filters
  const [actorId, setActorId]   = useState<string>('');
  const [actionLike, setAction] = useState<string>('');
  const [outcome, setOutcome]   = useState<'' | 'success' | 'denied' | 'error'>('');
  const [after, setAfter]       = useState<string>('');
  const [until, setUntil]       = useState<string>('');

  async function load() {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      params.set('limit', '100');
      if (actorId)    params.set('actor_id', actorId);
      if (actionLike) params.set('action', actionLike);
      if (outcome)    params.set('outcome', outcome);
      if (after)      params.set('after',  new Date(after + 'T00:00:00').toISOString());
      if (until)      params.set('until',  new Date(until + 'T00:00:00').toISOString());
      const r = await api<{ entries: any[] }>('/api/admin/audit?' + params.toString());
      setEntries(r.entries);
    } finally { setLoading(false); }
  }
  // Reload on any filter change (debounced for the typed action field).
  useEffect(() => {
    const t = setTimeout(load, 220);
    return () => clearTimeout(t);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actorId, actionLike, outcome, after, until]);

  async function doVerify() {
    setVerify(null);
    setVerify(await api('/api/admin/audit/verify'));
  }

  return (
    <div className="space-y-3">
      <button onClick={doVerify}
        className="w-full py-2 bg-sj-panel2 hover:bg-sj-panel3 border border-sj-border rounded text-sm flex items-center justify-center gap-2">
        <Lock size={13} /> Verify audit chain integrity
      </button>
      {verify && (
        <div className={`p-2 rounded text-xs flex items-center gap-2 ${verify.intact ? 'bg-green-900/30 border border-green-700/50 text-green-300' : 'bg-red-900/30 border border-red-700/50 text-red-300'}`}>
          {verify.intact
            ? <><Check size={14} /> Chain intact — no tampering detected.</>
            : <><AlertTriangle size={14} /> Chain broken at audit row #{verify.broken_at_id}!</>}
        </div>
      )}

      <div className="space-y-1.5 p-2 bg-sj-panel2 border border-sj-border rounded">
        <div className="grid grid-cols-2 gap-1.5">
          <Mini label="Action contains" value={actionLike} onChange={setAction} />
          <Mini label="Actor user-id (UUID)" value={actorId} onChange={setActorId} />
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          <div>
            <label className="block text-[10px] uppercase tracking-wider text-sj-dim font-mono">Outcome</label>
            <select value={outcome} onChange={e => setOutcome(e.target.value as any)}
              className="mt-0.5 w-full px-2 py-1 bg-sj-ink border border-sj-border rounded text-sm">
              <option value="">All</option>
              <option value="success">success</option>
              <option value="denied">denied</option>
              <option value="error">error</option>
            </select>
          </div>
          <div>
            <label className="block text-[10px] uppercase tracking-wider text-sj-dim font-mono">From</label>
            <input type="date" value={after} onChange={e => setAfter(e.target.value)}
              className="mt-0.5 w-full px-2 py-1 bg-sj-ink border border-sj-border rounded text-sm" />
          </div>
          <div>
            <label className="block text-[10px] uppercase tracking-wider text-sj-dim font-mono">To</label>
            <input type="date" value={until} onChange={e => setUntil(e.target.value)}
              className="mt-0.5 w-full px-2 py-1 bg-sj-ink border border-sj-border rounded text-sm" />
          </div>
        </div>
        {(actorId || actionLike || outcome || after || until) && (
          <button onClick={() => { setActorId(''); setAction(''); setOutcome(''); setAfter(''); setUntil(''); }}
            className="text-[11px] text-sj-muted hover:text-sj-text">Clear filters</button>
        )}
      </div>

      <div className="space-y-1">
        {loading && <div className="text-xs text-sj-muted">Loading…</div>}
        {!loading && entries.length === 0 && (
          <div className="text-xs text-sj-dim italic">No matching audit entries.</div>
        )}
        {entries.map(e => (
          <div key={e.id} className="text-xs p-2 bg-sj-panel2 border border-sj-border rounded font-mono">
            <div className="flex items-baseline gap-2">
              <span className={`px-1 rounded text-[10px] uppercase ${
                e.outcome === 'success' ? 'bg-green-900/50 text-green-300' :
                e.outcome === 'denied' ? 'bg-red-900/50 text-red-300' :
                'bg-amber-900/50 text-amber-300'
              }`}>{e.outcome}</span>
              <span className="text-sj-text">{e.action}</span>
              <span className="ml-auto text-sj-dim">{new Date(e.created_at).toLocaleString()}</span>
            </div>
            <div className="text-sj-muted mt-1">
              {e.actor_email ?? 'system'}{e.ip && ` · ${e.ip}`}
              {e.target_type && ` · ${e.target_type}=${e.target_id?.slice(0, 8)}`}
            </div>
            {e.details && (
              <pre className="text-sj-dim mt-1 text-[10px] overflow-x-auto">{JSON.stringify(e.details)}</pre>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

interface HoldRow {
  id: string;
  case_name: string;
  description: string | null;
  active: boolean;
  created_at: string;
  held_message_count: number;
  custodian_user_ids: string[];
  channel_ids: string[];
  date_from: string | null;
  date_to: string | null;
}

function HoldsTab() {
  const [holds, setHolds] = useState<HoldRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [caseName, setCaseName] = useState('');
  const [desc, setDesc] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      const r = await api<{ holds: HoldRow[] }>('/api/admin/legal-holds');
      setHolds(r.holds);
    } finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []);

  async function create() {
    if (!caseName) return;
    setBusy(true); setMsg(null);
    try {
      await api<{ id: string }>('/api/admin/legal-holds', {
        method: 'POST',
        body: JSON.stringify({ case_name: caseName, description: desc })
      });
      setCaseName(''); setDesc('');
      setShowForm(false);
      await load();
    } catch (e: any) {
      setMsg(`Error: ${e.payload?.error || e.message}`);
    } finally { setBusy(false); }
  }

  async function release(id: string) {
    if (!window.confirm('Release this legal hold? Messages no longer covered by an active hold can be deleted again.')) return;
    try {
      await api(`/api/admin/legal-holds/${id}/release`, { method: 'POST' });
      await load();
    } catch (e: any) {
      setMsg(`Error: ${e.payload?.error || e.message}`);
    }
  }

  const active = holds.filter(h => h.active);
  const released = holds.filter(h => !h.active);

  return (
    <div className="space-y-3">
      {!showForm ? (
        <button onClick={() => { setShowForm(true); setMsg(null); }}
          className="w-full py-2 bg-sj-panel2 hover:bg-sj-panel3 border border-sj-border rounded text-sm">
          + Place new hold
        </button>
      ) : (
        <div className="space-y-2 border border-sj-border rounded p-3 bg-sj-panel2">
          <label className="block text-[10px] font-mono uppercase tracking-wider text-sj-dim">Case name</label>
          <input value={caseName} onChange={e => setCaseName(e.target.value)}
            placeholder="e.g. EAR-2026-014 / Smith v. SyberJet"
            className="w-full px-2 py-1.5 bg-sj-panel border border-sj-border rounded text-sm focus:outline-none focus:border-sj-crimson" />
          <label className="block text-[10px] font-mono uppercase tracking-wider text-sj-dim">Description</label>
          <textarea value={desc} onChange={e => setDesc(e.target.value)}
            rows={3}
            className="w-full px-2 py-1.5 bg-sj-panel border border-sj-border rounded text-sm focus:outline-none focus:border-sj-crimson resize-none" />
          <div className="flex gap-2">
            <button onClick={() => { setShowForm(false); setCaseName(''); setDesc(''); setMsg(null); }}
              className="px-3 py-1.5 text-xs text-sj-muted hover:text-sj-text">Cancel</button>
            <button onClick={create} disabled={busy || !caseName}
              className="flex-1 py-1.5 bg-sj-crimson hover:bg-sj-crimson_d text-white text-sm rounded disabled:opacity-50">
              {busy ? 'Placing…' : 'Place hold'}
            </button>
          </div>
          {msg && <div className="text-xs text-sj-crimson">{msg}</div>}
        </div>
      )}

      {loading && <div className="text-xs text-sj-muted">Loading…</div>}

      {!loading && active.length > 0 && (
        <section>
          <div className="section-heading mb-1.5">Active holds ({active.length})</div>
          <div className="space-y-1.5">
            {active.map(h => <HoldRow key={h.id} hold={h} onRelease={() => release(h.id)} />)}
          </div>
        </section>
      )}

      {!loading && released.length > 0 && (
        <section>
          <div className="section-heading mb-1.5">Released ({released.length})</div>
          <div className="space-y-1.5">
            {released.map(h => <HoldRow key={h.id} hold={h} />)}
          </div>
        </section>
      )}

      {!loading && holds.length === 0 && (
        <p className="text-xs text-sj-dim italic">No legal holds yet.</p>
      )}

      <p className="text-[10px] text-sj-dim leading-relaxed pt-3 border-t border-sj-border">
        Held messages cannot be deleted by users or retention policies. Releasing a hold re-checks
        every message against remaining active holds — if none cover it, deletion becomes possible again.
      </p>
    </div>
  );
}

function HoldRow({ hold, onRelease }: { hold: HoldRow; onRelease?: () => void }) {
  return (
    <div className="p-2 bg-sj-panel2 border border-sj-border rounded text-xs">
      <div className="flex items-start gap-2">
        <div className="flex-1 min-w-0">
          <div className="flex items-baseline gap-2">
            <span className="text-sm text-sj-text font-semibold truncate">{hold.case_name}</span>
            <span className={`text-[10px] px-1 rounded uppercase ${
              hold.active ? 'bg-amber-900/40 text-amber-300' : 'bg-sj-panel3 text-sj-muted'
            }`}>{hold.active ? 'Active' : 'Released'}</span>
          </div>
          {hold.description && <div className="text-sj-muted mt-0.5 truncate">{hold.description}</div>}
          <div className="text-sj-dim font-mono mt-1">
            {hold.held_message_count} held · placed {new Date(hold.created_at).toLocaleString()}
          </div>
        </div>
        {onRelease && (
          <button onClick={onRelease}
            className="px-2 py-1 text-xs text-sj-muted hover:text-sj-crimson border border-sj-border rounded">
            Release
          </button>
        )}
      </div>
    </div>
  );
}

interface ExportRow {
  id: string;
  query: any;
  format: 'json' | 'edrm_xml' | 'mbox';
  status: string;
  message_count: number | null;
  output_path: string | null;
  created_at: string;
  completed_at: string | null;
  requested_by_name: string | null;
}

interface PreviewResult {
  message_count: number;
  sample: Array<{
    id: string; created_at: string; body: string;
    author_name: string; channel_name: string; classification: string | null;
  }>;
}

function ExportTab() {
  const [keywords, setKeywords] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [format, setFormat] = useState<'json' | 'edrm_xml' | 'mbox'>('json');
  const [busy, setBusy] = useState<'idle' | 'preview' | 'run'>('idle');
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [runResult, setRunResult] = useState<any>(null);
  const [history, setHistory] = useState<ExportRow[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(true);

  async function loadHistory() {
    setLoadingHistory(true);
    try {
      const r = await api<{ exports: ExportRow[] }>('/api/admin/ediscovery');
      setHistory(r.exports);
    } finally { setLoadingHistory(false); }
  }
  useEffect(() => { loadHistory(); }, []);

  function currentQuery() {
    return {
      keywords: keywords || undefined,
      date_from: dateFrom || undefined,
      date_to: dateTo || undefined
    };
  }

  async function runPreview() {
    setBusy('preview'); setPreview(null); setRunResult(null);
    try {
      const r = await api<PreviewResult>('/api/admin/ediscovery/preview', {
        method: 'POST', body: JSON.stringify({ query: currentQuery() })
      });
      setPreview(r);
    } catch (e: any) {
      setRunResult({ error: e.payload?.error || e.message });
    } finally { setBusy('idle'); }
  }

  async function run() {
    setBusy('run'); setRunResult(null);
    try {
      const r = await api<any>('/api/admin/ediscovery', {
        method: 'POST',
        body: JSON.stringify({ query: currentQuery(), format })
      });
      setRunResult(r);
      setPreview(null);
      loadHistory();
    } catch (e: any) {
      setRunResult({ error: e.payload?.error || e.message });
    } finally { setBusy('idle'); }
  }

  return (
    <div className="space-y-3">
      <section className="space-y-2">
        <label className="block text-[10px] font-mono uppercase tracking-wider text-sj-dim">Keywords</label>
        <input value={keywords} onChange={e => { setKeywords(e.target.value); setPreview(null); }}
          className="w-full px-2 py-1.5 bg-sj-panel2 border border-sj-border rounded text-sm focus:outline-none focus:border-sj-crimson" />
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-[10px] font-mono uppercase tracking-wider text-sj-dim">From</label>
            <input type="date" value={dateFrom} onChange={e => { setDateFrom(e.target.value); setPreview(null); }}
              className="w-full px-2 py-1.5 bg-sj-panel2 border border-sj-border rounded text-sm" />
          </div>
          <div>
            <label className="block text-[10px] font-mono uppercase tracking-wider text-sj-dim">To</label>
            <input type="date" value={dateTo} onChange={e => { setDateTo(e.target.value); setPreview(null); }}
              className="w-full px-2 py-1.5 bg-sj-panel2 border border-sj-border rounded text-sm" />
          </div>
        </div>
        <label className="block text-[10px] font-mono uppercase tracking-wider text-sj-dim">Format</label>
        <select value={format} onChange={e => setFormat(e.target.value as any)}
          className="w-full px-2 py-1.5 bg-sj-panel2 border border-sj-border rounded text-sm">
          <option value="json">JSON</option>
          <option value="edrm_xml">EDRM XML (Relativity)</option>
          <option value="mbox">mbox</option>
        </select>

        <div className="flex gap-2">
          <button onClick={runPreview} disabled={busy !== 'idle'}
            className="flex-1 py-2 bg-sj-panel2 hover:bg-sj-panel3 border border-sj-border rounded text-sm disabled:opacity-50">
            {busy === 'preview' ? 'Previewing…' : 'Preview'}
          </button>
          <button onClick={run} disabled={busy !== 'idle' || !preview}
            className="flex-1 py-2 bg-sj-crimson hover:bg-sj-crimson_d text-white text-sm rounded disabled:opacity-50 flex items-center justify-center gap-2">
            <Download size={13} /> {busy === 'run' ? 'Running…' : 'Run export'}
          </button>
        </div>
        {!preview && busy === 'idle' && (
          <p className="text-[11px] text-sj-dim">Preview first to see how many messages will be exported.</p>
        )}
      </section>

      {preview && (
        <section className="space-y-2 border border-sj-border rounded p-2 bg-sj-panel2">
          <div className="text-sm text-sj-text">
            <span className="font-semibold">{preview.message_count}</span> matching message{preview.message_count === 1 ? '' : 's'}
            {preview.message_count > 0 && <span className="text-sj-dim ml-1">· showing first {preview.sample.length}</span>}
          </div>
          <div className="space-y-1 max-h-72 overflow-y-auto">
            {preview.sample.map(m => (
              <div key={m.id} className="text-xs p-2 bg-sj-panel border border-sj-border rounded">
                <div className="text-sj-muted flex items-baseline gap-2">
                  <span className="text-sj-text font-medium">{m.author_name}</span>
                  <span>#{m.channel_name}</span>
                  <span className="ml-auto text-sj-dim font-mono">{new Date(m.created_at).toLocaleString()}</span>
                </div>
                <div className="text-sj-text mt-0.5 line-clamp-3">{m.body}</div>
              </div>
            ))}
            {preview.sample.length === 0 && <p className="text-xs text-sj-dim italic">No matches.</p>}
          </div>
        </section>
      )}

      {runResult && (
        <div className="text-xs p-2 bg-sj-panel2 border border-sj-border rounded font-mono">
          {runResult.error ? (
            <span className="text-sj-crimson">{runResult.error}</span>
          ) : (
            <>
              <div>Export ID: {runResult.id}</div>
              <div>Messages: {runResult.message_count}</div>
              <div className="text-sj-dim break-all mt-1">{runResult.path}</div>
            </>
          )}
        </div>
      )}

      <section>
        <div className="section-heading mb-1.5">Recent exports</div>
        {loadingHistory && <div className="text-xs text-sj-muted">Loading…</div>}
        {!loadingHistory && history.length === 0 && (
          <p className="text-xs text-sj-dim italic">No past exports.</p>
        )}
        <div className="space-y-1">
          {history.map(e => (
            <div key={e.id} className="p-2 bg-sj-panel2 border border-sj-border rounded text-xs">
              <div className="flex items-baseline gap-2">
                <span className={`px-1 rounded text-[10px] uppercase ${
                  e.status === 'complete' ? 'bg-green-900/50 text-green-300' :
                  e.status === 'failed' ? 'bg-red-900/50 text-red-300' :
                  'bg-amber-900/50 text-amber-300'
                }`}>{e.status}</span>
                <span className="text-sj-text">{e.format}</span>
                {e.message_count != null && <span className="text-sj-dim">{e.message_count} msgs</span>}
                <span className="ml-auto text-sj-dim font-mono">{new Date(e.created_at).toLocaleString()}</span>
              </div>
              {e.requested_by_name && (
                <div className="text-sj-muted mt-0.5">by {e.requested_by_name}</div>
              )}
              {e.output_path && (
                <div className="text-sj-dim break-all mt-0.5 font-mono text-[10px]">{e.output_path}</div>
              )}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

// ---------- DLP rules tab --------------------------------------------
interface DlpRule {
  id: string;
  name: string;
  pattern: string;
  flags: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  classification: string | null;
  active: boolean;
  created_at: string;
}

const SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;
const CLASSIFICATIONS = ['', 'PUBLIC', 'INTERNAL', 'CONFIDENTIAL', 'CUI', 'EAR', 'ITAR', 'SECRET'];

function DlpTab() {
  const [rules, setRules] = useState<DlpRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<DlpRule | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      const r = await api<{ rules: DlpRule[] }>('/api/admin/dlp/rules');
      setRules(r.rules);
    } catch (e: any) { setErr(e.payload?.error || e.message); }
    finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []);

  async function toggleActive(rule: DlpRule) {
    try {
      await api(`/api/admin/dlp/rules/${rule.id}`, {
        method: 'PATCH', body: JSON.stringify({ active: !rule.active })
      });
      load();
    } catch (e: any) { setErr(e.payload?.error || e.message); }
  }
  async function remove(rule: DlpRule) {
    if (!window.confirm(`Delete DLP rule "${rule.name}"?`)) return;
    try {
      await api(`/api/admin/dlp/rules/${rule.id}`, { method: 'DELETE' });
      load();
    } catch (e: any) { setErr(e.payload?.error || e.message); }
  }

  return (
    <div className="space-y-3">
      {!showForm && !editing && (
        <button onClick={() => { setShowForm(true); setErr(null); }}
          className="w-full py-2 bg-sj-panel2 hover:bg-sj-panel3 border border-sj-border rounded text-sm">
          + New DLP rule
        </button>
      )}

      {(showForm || editing) && (
        <DlpForm
          initial={editing}
          onCancel={() => { setShowForm(false); setEditing(null); setErr(null); }}
          onSaved={() => { setShowForm(false); setEditing(null); load(); }}
        />
      )}

      {err && <div className="text-xs text-sj-crimson">{err}</div>}
      {loading && <div className="text-xs text-sj-muted">Loading…</div>}

      <p className="text-[11px] text-sj-dim">
        Built-in rules (SSN, credit-card, AWS keys, ITAR/EAR/CUI keywords) always apply. Workspace
        rules below are added on top and reload within ~30s of changes.
      </p>

      <div className="space-y-1">
        {rules.map(r => (
          <div key={r.id} className="p-2 bg-sj-panel2 border border-sj-border rounded text-xs">
            <div className="flex items-baseline gap-2">
              <span className="text-sm text-sj-text font-semibold truncate">{r.name}</span>
              <span className={`text-[10px] px-1 rounded uppercase ${
                r.severity === 'critical' ? 'bg-red-900/40 text-red-300' :
                r.severity === 'high'     ? 'bg-amber-900/40 text-amber-300' :
                r.severity === 'medium'   ? 'bg-amber-900/30 text-amber-200' :
                                            'bg-sj-panel3 text-sj-muted'
              }`}>{r.severity}</span>
              {r.classification && (
                <span className="text-[10px] px-1 rounded bg-sj-panel3 text-sj-muted uppercase">{r.classification}</span>
              )}
              <span className={`ml-auto text-[10px] px-1 rounded ${
                r.active ? 'bg-emerald-900/40 text-emerald-300' : 'bg-sj-panel3 text-sj-dim'
              }`}>{r.active ? 'active' : 'paused'}</span>
            </div>
            <div className="font-mono text-[11px] text-sj-muted mt-1 truncate" title={`/${r.pattern}/${r.flags}`}>
              /{r.pattern}/{r.flags}
            </div>
            <div className="flex gap-2 mt-1">
              <button onClick={() => toggleActive(r)} className="text-[11px] text-sj-muted hover:text-sj-text">
                {r.active ? 'Pause' : 'Activate'}
              </button>
              <button onClick={() => { setEditing(r); setShowForm(false); }}
                className="text-[11px] text-sj-muted hover:text-sj-text">Edit</button>
              <button onClick={() => remove(r)} className="text-[11px] text-sj-muted hover:text-sj-crimson">Delete</button>
            </div>
          </div>
        ))}
        {!loading && rules.length === 0 && (
          <p className="text-xs text-sj-dim italic">No workspace DLP rules yet.</p>
        )}
      </div>
    </div>
  );
}

function DlpForm({ initial, onCancel, onSaved }:
  { initial: DlpRule | null; onCancel: () => void; onSaved: () => void }) {
  const [name, setName]                   = useState(initial?.name ?? '');
  const [pattern, setPattern]             = useState(initial?.pattern ?? '');
  const [flags, setFlags]                 = useState(initial?.flags ?? 'g');
  const [severity, setSeverity]           = useState<typeof SEVERITIES[number]>(initial?.severity ?? 'high');
  const [classification, setClassification] = useState<string>(initial?.classification ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  let regexErr: string | null = null;
  try { if (pattern) new RegExp(pattern, flags); }
  catch (e: any) { regexErr = e.message; }

  async function save() {
    if (regexErr) return;
    setBusy(true); setErr(null);
    try {
      const body = {
        name, pattern, flags,
        severity,
        classification: classification || null
      };
      if (initial) {
        await api(`/api/admin/dlp/rules/${initial.id}`, { method: 'PATCH', body: JSON.stringify(body) });
      } else {
        await api('/api/admin/dlp/rules', { method: 'POST', body: JSON.stringify(body) });
      }
      onSaved();
    } catch (e: any) { setErr(e.payload?.error || e.message); }
    finally { setBusy(false); }
  }

  return (
    <div className="space-y-2 border border-sj-border rounded p-3 bg-sj-panel2">
      <Mini label="Name" value={name} onChange={setName} />
      <div>
        <label className="block text-[10px] font-mono uppercase tracking-wider text-sj-dim">Regex pattern (no slashes)</label>
        <input value={pattern} onChange={e => setPattern(e.target.value)}
          placeholder="e.g. \\bAKIA[0-9A-Z]{16}\\b"
          className="mt-0.5 w-full px-2 py-1 bg-sj-ink border border-sj-border rounded text-sm font-mono" />
        {regexErr && <div className="text-[11px] text-sj-crimson mt-1 font-mono">{regexErr}</div>}
      </div>
      <Mini label="Flags" value={flags} onChange={setFlags} />
      <div>
        <label className="block text-[10px] font-mono uppercase tracking-wider text-sj-dim">Severity</label>
        <select value={severity} onChange={e => setSeverity(e.target.value as any)}
          className="mt-0.5 w-full px-2 py-1 bg-sj-ink border border-sj-border rounded text-sm">
          {SEVERITIES.map(s => <option key={s} value={s}>{s}</option>)}
        </select>
      </div>
      <div>
        <label className="block text-[10px] font-mono uppercase tracking-wider text-sj-dim">Bumps classification to</label>
        <select value={classification} onChange={e => setClassification(e.target.value)}
          className="mt-0.5 w-full px-2 py-1 bg-sj-ink border border-sj-border rounded text-sm">
          {CLASSIFICATIONS.map(c => <option key={c} value={c}>{c || 'none'}</option>)}
        </select>
      </div>
      {err && <div className="text-xs text-sj-crimson">{err}</div>}
      <div className="flex gap-2 justify-end">
        <button onClick={onCancel} className="px-2 py-1 text-xs text-sj-muted hover:text-sj-text">Cancel</button>
        <button onClick={save} disabled={busy || !name || !pattern || !!regexErr}
          className="px-3 py-1 text-xs bg-sj-crimson hover:bg-sj-crimson_d disabled:opacity-50 text-white rounded">
          {busy ? 'Saving…' : initial ? 'Save changes' : 'Create rule'}
        </button>
      </div>
    </div>
  );
}

// ---------- Retention policies tab -----------------------------------
interface Policy {
  id: string;
  name: string;
  scope_type: 'workspace' | 'channel' | 'classification';
  scope_value: string | null;
  retain_days: number;
  action: 'delete' | 'archive';
  active: boolean;
}

function RetentionTab() {
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Policy | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      const r = await api<{ policies: Policy[] }>('/api/admin/retention');
      setPolicies(r.policies);
    } catch (e: any) { setErr(e.payload?.error || e.message); }
    finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []);

  async function remove(p: Policy) {
    if (!window.confirm(`Delete retention policy "${p.name}"?`)) return;
    try {
      await api(`/api/admin/retention/${p.id}`, { method: 'DELETE' });
      load();
    } catch (e: any) { setErr(e.payload?.error || e.message); }
  }

  return (
    <div className="space-y-3">
      {!showForm && !editing && (
        <button onClick={() => { setShowForm(true); setErr(null); }}
          className="w-full py-2 bg-sj-panel2 hover:bg-sj-panel3 border border-sj-border rounded text-sm">
          + New retention policy
        </button>
      )}

      {(showForm || editing) && (
        <PolicyForm
          initial={editing}
          onCancel={() => { setShowForm(false); setEditing(null); setErr(null); }}
          onSaved={() => { setShowForm(false); setEditing(null); load(); }}
        />
      )}

      {err && <div className="text-xs text-sj-crimson">{err}</div>}
      {loading && <div className="text-xs text-sj-muted">Loading…</div>}

      <p className="text-[11px] text-sj-dim">
        Messages older than the policy duration are purged by the retention worker. Legal-hold
        messages are exempt regardless of policy.
      </p>

      <div className="space-y-1">
        {policies.map(p => (
          <div key={p.id} className="p-2 bg-sj-panel2 border border-sj-border rounded text-xs">
            <div className="flex items-baseline gap-2">
              <span className="text-sm text-sj-text font-semibold truncate">{p.name}</span>
              <span className="text-[10px] uppercase text-sj-muted">{p.scope_type}</span>
              {p.scope_value && <span className="text-[10px] font-mono text-sj-dim truncate">{p.scope_value}</span>}
              <span className="ml-auto text-[10px] uppercase">{p.action} after {p.retain_days}d</span>
              <span className={`text-[10px] px-1 rounded ${
                p.active ? 'bg-emerald-900/40 text-emerald-300' : 'bg-sj-panel3 text-sj-dim'
              }`}>{p.active ? 'active' : 'paused'}</span>
            </div>
            <div className="flex gap-2 mt-1">
              <button onClick={() => setEditing(p)} className="text-[11px] text-sj-muted hover:text-sj-text">Edit</button>
              <button onClick={() => remove(p)} className="text-[11px] text-sj-muted hover:text-sj-crimson">Delete</button>
            </div>
          </div>
        ))}
        {!loading && policies.length === 0 && (
          <p className="text-xs text-sj-dim italic">No policies yet.</p>
        )}
      </div>
    </div>
  );
}

function PolicyForm({ initial, onCancel, onSaved }:
  { initial: Policy | null; onCancel: () => void; onSaved: () => void }) {
  const [name, setName] = useState(initial?.name ?? '');
  const [scopeType, setScopeType] = useState<Policy['scope_type']>(initial?.scope_type ?? 'workspace');
  const [scopeValue, setScopeValue] = useState(initial?.scope_value ?? '');
  const [days, setDays] = useState<string>(String(initial?.retain_days ?? 365));
  const [action, setAction] = useState<Policy['action']>(initial?.action ?? 'delete');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function save() {
    setBusy(true); setErr(null);
    try {
      const body = {
        name,
        scope_type: scopeType,
        scope_value: scopeType === 'workspace' ? null : scopeValue || null,
        retain_days: Number(days),
        action
      };
      if (initial) {
        await api(`/api/admin/retention/${initial.id}`, { method: 'PATCH', body: JSON.stringify(body) });
      } else {
        await api('/api/admin/retention', { method: 'POST', body: JSON.stringify(body) });
      }
      onSaved();
    } catch (e: any) { setErr(e.payload?.error || e.message); }
    finally { setBusy(false); }
  }

  return (
    <div className="space-y-2 border border-sj-border rounded p-3 bg-sj-panel2">
      <Mini label="Name" value={name} onChange={setName} />
      <div>
        <label className="block text-[10px] font-mono uppercase tracking-wider text-sj-dim">Scope</label>
        <select value={scopeType} onChange={e => setScopeType(e.target.value as any)}
          className="mt-0.5 w-full px-2 py-1 bg-sj-ink border border-sj-border rounded text-sm">
          <option value="workspace">Workspace</option>
          <option value="channel">Specific channel</option>
          <option value="classification">Classification</option>
        </select>
      </div>
      {scopeType !== 'workspace' && (
        <Mini
          label={scopeType === 'channel' ? 'Channel ID' : 'Classification (e.g. ITAR)'}
          value={scopeValue} onChange={setScopeValue}
        />
      )}
      <Mini label="Retain (days)" value={days} onChange={setDays} type="number" />
      <div>
        <label className="block text-[10px] font-mono uppercase tracking-wider text-sj-dim">Action</label>
        <select value={action} onChange={e => setAction(e.target.value as any)}
          className="mt-0.5 w-full px-2 py-1 bg-sj-ink border border-sj-border rounded text-sm">
          <option value="delete">Delete</option>
          <option value="archive">Archive</option>
        </select>
      </div>
      {err && <div className="text-xs text-sj-crimson">{err}</div>}
      <div className="flex gap-2 justify-end">
        <button onClick={onCancel} className="px-2 py-1 text-xs text-sj-muted hover:text-sj-text">Cancel</button>
        <button onClick={save} disabled={busy || !name || !days || Number(days) <= 0}
          className="px-3 py-1 text-xs bg-sj-crimson hover:bg-sj-crimson_d disabled:opacity-50 text-white rounded">
          {busy ? 'Saving…' : initial ? 'Save changes' : 'Create policy'}
        </button>
      </div>
    </div>
  );
}

// ---------- Users tab -------------------------------------------------
interface AdminUser {
  id: string; email: string; display_name: string; status: string;
  totp_enrolled: boolean; created_at: string; last_login_at: string | null;
  roles: string[];
}

function UsersTab() {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [roles, setRoles] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      const [u, r] = await Promise.all([
        api<{ users: AdminUser[] }>('/api/admin/users'),
        api<{ roles: { id: string; name: string }[] }>('/api/admin/roles')
      ]);
      setUsers(u.users);
      setRoles(r.roles);
    } finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []);

  return (
    <div className="space-y-3">
      <InviteSection roles={roles} />
      <AddExistingUserSection onAdded={load} />
      <button onClick={() => setShowCreate(s => !s)}
        className="w-full py-2 bg-sj-panel2 hover:bg-sj-panel3 border border-sj-border rounded text-sm flex items-center justify-center gap-2">
        <UserPlus size={13} /> {showCreate ? 'Cancel new user' : 'Create user with password'}
      </button>
      {showCreate && (
        <CreateUserForm roles={roles} onCreated={() => { setShowCreate(false); load(); }} />
      )}
      {loading && <div className="text-xs text-sj-muted">Loading…</div>}
      <div className="space-y-1">
        {users.map(u => (
          <UserRow key={u.id} user={u} roles={roles}
            expanded={expandedId === u.id}
            onToggle={() => setExpandedId(expandedId === u.id ? null : u.id)}
            onChanged={load} />
        ))}
      </div>
    </div>
  );
}

interface InvitationRow {
  id: string;
  email: string;
  role: string;
  invited_by: string | null;
  expires_at: string;
  accepted_at: string | null;
  created_at: string;
}

function InviteSection({ roles }: { roles: { id: string; name: string }[] }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [role, setRole]   = useState('member');
  const [days, setDays]   = useState('7');
  const [busy, setBusy]   = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [invites, setInvites] = useState<InvitationRow[]>([]);
  const [err, setErr] = useState<string | null>(null);

  async function load() {
    try {
      const r = await api<{ invitations: InvitationRow[] }>('/api/admin/invitations');
      setInvites(r.invitations);
    } catch { /* ignore */ }
  }
  useEffect(() => { load(); }, []);

  async function send() {
    setBusy(true); setErr(null); setToken(null);
    try {
      const r = await api<{ token: string; invitation: InvitationRow }>('/api/admin/invitations', {
        method: 'POST',
        body: JSON.stringify({ email, role, expires_in_days: Number(days) || 7 })
      });
      setToken(r.token);
      setEmail('');
      await load();
    } catch (e: any) { setErr(e.payload?.error || e.message); }
    finally { setBusy(false); }
  }

  async function revoke(id: string) {
    if (!window.confirm('Revoke this invitation? The link will no longer work.')) return;
    try {
      await api(`/api/admin/invitations/${id}`, { method: 'DELETE' });
      await load();
    } catch (e: any) { setErr(e.payload?.error || e.message); }
  }

  const pending = invites.filter(i => !i.accepted_at);

  return (
    <div className="border border-sj-border rounded">
      <button
        onClick={() => setOpen(o => !o)}
        className="w-full px-3 py-2 flex items-center justify-between text-sm bg-sj-panel2 hover:bg-sj-panel3"
      >
        <span className="inline-flex items-center gap-2"><UserPlus size={13} /> Invite by email link</span>
        <span className="text-[11px] text-sj-dim">{pending.length} pending</span>
      </button>

      {open && (
        <div className="p-3 space-y-2 border-t border-sj-border bg-sj-panel">
          <Mini label="Email" value={email} onChange={setEmail} type="email" />
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="text-[10px] uppercase tracking-wider text-sj-dim font-mono">Role</span>
              <select value={role} onChange={e => setRole(e.target.value)}
                className="mt-0.5 w-full px-2 py-1 bg-sj-ink border border-sj-border rounded text-sm">
                {roles.map(r => <option key={r.id} value={r.name}>{r.name}</option>)}
              </select>
            </label>
            <Mini label="Expires (days)" value={days} onChange={setDays} type="number" />
          </div>
          {err && <div className="text-xs text-sj-crimson">{err}</div>}
          <button onClick={send} disabled={busy || !email}
            className="w-full py-1.5 text-xs bg-sj-crimson hover:bg-sj-crimson_d disabled:opacity-50 text-white rounded">
            {busy ? 'Creating…' : 'Create invitation'}
          </button>

          {token && (
            <div className="mt-2 p-2 rounded border border-cyan-700/40 bg-cyan-950/30 space-y-1">
              <div className="text-[11px] text-cyan-200">Share this link with the invitee. We don&apos;t store the raw token after this.</div>
              <div className="flex gap-1">
                <input readOnly value={inviteUrl(token)}
                  onFocus={(e) => e.currentTarget.select()}
                  className="flex-1 px-2 py-1 bg-sj-ink border border-sj-border rounded font-mono text-[11px] truncate" />
                <button
                  onClick={() => { navigator.clipboard.writeText(inviteUrl(token)).catch(() => {}); }}
                  className="px-2 py-1 text-[11px] bg-cyan-600 hover:bg-cyan-500 text-white rounded"
                >Copy</button>
              </div>
            </div>
          )}

          {pending.length > 0 && (
            <div className="pt-2 border-t border-sj-border">
              <div className="section-heading mb-1">Pending invitations</div>
              <div className="space-y-1">
                {pending.map(i => (
                  <div key={i.id} className="flex items-baseline gap-2 text-xs p-1.5 bg-sj-panel2 rounded">
                    <span className="font-mono text-sj-text truncate">{i.email}</span>
                    <span className="text-sj-muted">{i.role}</span>
                    <span className="text-sj-dim ml-auto">expires {new Date(i.expires_at).toLocaleDateString()}</span>
                    <button onClick={() => revoke(i.id)} className="text-sj-muted hover:text-sj-crimson">Revoke</button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function inviteUrl(token: string): string {
  return `${window.location.origin}/accept-invite/${token}`;
}

function CreateUserForm({ roles, onCreated }: { roles: { id: string; name: string }[]; onCreated: () => void }) {
  const [email, setEmail] = useState('');
  const [name, setName]   = useState('');
  const [pw, setPw]       = useState('');
  const [role, setRole]   = useState('member');
  const [err, setErr]     = useState<string | null>(null);
  const [busy, setBusy]   = useState(false);

  async function submit() {
    setBusy(true); setErr(null);
    try {
      await api('/api/admin/users', { method: 'POST',
        body: JSON.stringify({ email, display_name: name, password: pw, role }) });
      setEmail(''); setName(''); setPw('');
      onCreated();
    } catch (e: any) { setErr(e.payload?.error || e.message); }
    finally { setBusy(false); }
  }

  return (
    <div className="border border-sj-border rounded p-3 bg-sj-panel2 space-y-2">
      <Mini label="Email"        value={email} onChange={setEmail} type="email" />
      <Mini label="Display name" value={name}  onChange={setName} />
      <Mini label="Initial password (≥12 chars)" value={pw}    onChange={setPw}    type="password" />
      <label className="block">
        <span className="text-[10px] uppercase tracking-wider text-sj-dim font-mono">Role</span>
        <select value={role} onChange={e => setRole(e.target.value)}
          className="mt-0.5 w-full px-2 py-1 bg-sj-ink border border-sj-border rounded text-sm">
          {roles.map(r => <option key={r.id} value={r.name}>{r.name}</option>)}
        </select>
      </label>
      {err && <div className="text-xs text-red-400">{err}</div>}
      <button onClick={submit} disabled={busy || !email || !name || pw.length < 12}
        className="w-full py-1.5 bg-sj-crimson hover:bg-sj-crimson/90 disabled:bg-sj-panel3 text-white text-sm rounded">
        {busy ? 'Creating…' : 'Create user'}
      </button>
    </div>
  );
}

function UserRow({ user, roles, expanded, onToggle, onChanged }: {
  user: AdminUser; roles: { id: string; name: string }[];
  expanded: boolean; onToggle: () => void; onChanged: () => void;
}) {
  return (
    <div className="border border-sj-border rounded bg-sj-panel2 text-xs">
      <button onClick={onToggle} className="w-full p-2 text-left flex items-center gap-2 hover:bg-sj-panel3 rounded">
        <div className={`w-1.5 h-1.5 rounded-full ${user.status === 'active' ? 'bg-emerald-500' : 'bg-amber-500'}`} />
        <div className="flex-1 min-w-0">
          <div className="text-sj-text truncate">{user.display_name}</div>
          <div className="text-sj-dim truncate font-mono">{user.email}</div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {user.totp_enrolled && <ShieldCheck size={12} className="text-emerald-400" />}
          {user.roles.map(r => (
            <span key={r} className="px-1 py-0.5 text-[9px] uppercase bg-sj-panel3 rounded font-mono">{r}</span>
          ))}
        </div>
      </button>
      {expanded && <UserActions user={user} roles={roles} onChanged={onChanged} />}
    </div>
  );
}

function UserActions({ user, roles, onChanged }: {
  user: AdminUser; roles: { id: string; name: string }[]; onChanged: () => void;
}) {
  const [pw, setPw]       = useState('');
  const [msg, setMsg]     = useState<string | null>(null);
  const [busy, setBusy]   = useState(false);

  const availableRoles = roles.filter(r => !user.roles.includes(r.name));

  async function setStatus(status: 'active' | 'suspended') {
    setBusy(true); setMsg(null);
    try {
      await api(`/api/admin/users/${user.id}/status`, {
        method: 'PATCH', body: JSON.stringify({ status })
      });
      setMsg(status === 'active' ? 'Activated.' : 'Suspended.');
      onChanged();
    } catch (e: any) { setMsg(e.payload?.error || e.message); }
    finally { setBusy(false); }
  }

  async function grantRole(role: string) {
    setBusy(true); setMsg(null);
    try {
      await api(`/api/admin/users/${user.id}/roles`, {
        method: 'POST', body: JSON.stringify({ role })
      });
      setMsg(`Granted: ${role}`);
      onChanged();
    } catch (e: any) { setMsg(e.payload?.error || e.message); }
    finally { setBusy(false); }
  }

  async function revokeRole(role: string) {
    setBusy(true); setMsg(null);
    try {
      await api(`/api/admin/users/${user.id}/roles/${role}`, { method: 'DELETE' });
      setMsg(`Revoked: ${role}`);
      onChanged();
    } catch (e: any) { setMsg(e.payload?.error || e.message); }
    finally { setBusy(false); }
  }

  async function resetPassword() {
    if (pw.length < 12) return;
    setBusy(true); setMsg(null);
    try {
      await api(`/api/admin/users/${user.id}/reset-password`, {
        method: 'POST', body: JSON.stringify({ new_password: pw })
      });
      setMsg('Password reset; user signed out everywhere.');
      setPw('');
    } catch (e: any) { setMsg(e.payload?.error || e.message); }
    finally { setBusy(false); }
  }

  return (
    <div className="px-2 pb-2 pt-1 space-y-2 border-t border-sj-border text-[11px]">
      <div className="flex gap-1 flex-wrap">
        {user.status === 'active'
          ? <Action onClick={() => setStatus('suspended')} icon={<Power size={11} />} label="Suspend"  variant="danger" busy={busy} />
          : <Action onClick={() => setStatus('active')}    icon={<Power size={11} />} label="Activate"               busy={busy} />}
      </div>

      <div>
        <div className="text-[10px] uppercase text-sj-dim font-mono mb-1">Roles</div>
        <div className="flex gap-1 flex-wrap">
          {user.roles.map(r => (
            <button key={r} onClick={() => revokeRole(r)} disabled={busy}
              className="px-1.5 py-0.5 text-[10px] bg-sj-panel3 hover:bg-red-900/40 hover:text-red-300 rounded font-mono">
              {r} <X size={9} className="inline -mt-0.5" />
            </button>
          ))}
          {availableRoles.map(r => (
            <button key={r.id} onClick={() => grantRole(r.name)} disabled={busy}
              className="px-1.5 py-0.5 text-[10px] bg-sj-ink border border-dashed border-sj-border hover:bg-sj-panel3 rounded font-mono text-sj-muted">
              + {r.name}
            </button>
          ))}
        </div>
      </div>

      <div>
        <div className="text-[10px] uppercase text-sj-dim font-mono mb-1 flex items-center gap-1"><KeyRound size={10}/>Reset password</div>
        <div className="flex gap-1">
          <input value={pw} onChange={e => setPw(e.target.value)} type="password" placeholder="≥12 chars"
            className="flex-1 px-2 py-1 bg-sj-ink border border-sj-border rounded font-mono text-[11px]" />
          <button onClick={resetPassword} disabled={busy || pw.length < 12}
            className="px-2 py-1 bg-sj-crimson hover:bg-sj-crimson/90 disabled:bg-sj-panel3 text-white rounded text-[11px]">
            Set
          </button>
        </div>
      </div>

      <UserCompanies userId={user.id} onChanged={onChanged} />

      {msg && <div className="text-sj-muted">{msg}</div>}
    </div>
  );
}

function AddExistingUserSection({ onAdded }: { onAdded: () => void }) {
  const [email, setEmail] = useState('');
  const [busy, setBusy]   = useState(false);
  const [msg, setMsg]     = useState<string | null>(null);
  async function add() {
    if (!email) return;
    setBusy(true); setMsg(null);
    try {
      await api('/api/admin/users/membership', {
        method: 'POST', body: JSON.stringify({ email })
      });
      setMsg(`Added ${email} to this company.`);
      setEmail('');
      onAdded();
    } catch (e: any) {
      const err = e.payload?.error;
      if (err === 'email_ambiguous') {
        setMsg('Multiple users share that email — ask them for their user id and retry.');
      } else if (err === 'user_not_found') {
        setMsg('No user with that email exists. Use "Create user with password" instead.');
      } else {
        setMsg(err || e.message);
      }
    }
    finally { setBusy(false); }
  }
  return (
    <div className="border border-sj-border rounded p-2 bg-sj-panel2 text-xs space-y-1">
      <div className="text-[10px] uppercase tracking-wide text-sj-dim font-mono">
        Add existing user to this company
      </div>
      <div className="flex gap-1">
        <input value={email} onChange={e => setEmail(e.target.value)}
          placeholder="user@example.com"
          className="flex-1 px-2 py-1 bg-sj-ink border border-sj-border rounded font-mono text-[11px]" />
        <button onClick={add} disabled={busy || !email}
          className="px-2 py-1 bg-sj-panel3 hover:bg-sj-panel border border-sj-border rounded text-[11px] disabled:opacity-50">
          Add
        </button>
      </div>
      {msg && <div className="text-sj-muted text-[11px]">{msg}</div>}
    </div>
  );
}

function UserCompanies({ userId, onChanged }: { userId: string; onChanged: () => void }) {
  const activeWorkspaceId = useStore(s => s.workspace?.id);
  const [list, setList] = useState<Array<{ id: string; display_name: string; is_home: boolean }>>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg]   = useState<string | null>(null);

  async function load() {
    try {
      const r = await api<{ workspaces: typeof list }>(`/api/admin/users/${userId}/workspaces`);
      setList(r.workspaces);
    } catch { /* non-fatal */ }
  }
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [userId]);

  async function remove() {
    setBusy(true); setMsg(null);
    try {
      await api(`/api/admin/users/${userId}/membership`, { method: 'DELETE' });
      setMsg('Removed from this company.');
      await load();
      onChanged();
    } catch (e: any) { setMsg(e.payload?.error || e.message); }
    finally { setBusy(false); }
  }

  const inCurrent = list.find(w => w.id === activeWorkspaceId);
  const isHome = !!inCurrent?.is_home;

  return (
    <div>
      <div className="text-[10px] uppercase text-sj-dim font-mono mb-1">Companies</div>
      <div className="flex gap-1 flex-wrap">
        {list.map(w => (
          <span key={w.id}
            className={`px-1.5 py-0.5 text-[10px] rounded font-mono ${
              w.id === activeWorkspaceId
                ? 'bg-sj-crimson/15 text-sj-crimson'
                : 'bg-sj-panel3 text-sj-muted'
            }`}>
            {w.display_name}{w.is_home ? ' · home' : ''}
          </span>
        ))}
      </div>
      {inCurrent && !isHome && (
        <button onClick={remove} disabled={busy}
          className="mt-1 px-2 py-0.5 text-[10px] border border-red-700/50 text-red-300 hover:bg-red-900/30 rounded">
          Remove from this company
        </button>
      )}
      {msg && <div className="text-sj-muted text-[11px] mt-1">{msg}</div>}
    </div>
  );
}

function Action({ onClick, icon, label, variant, busy }: {
  onClick: () => void; icon: React.ReactNode; label: string;
  variant?: 'danger'; busy: boolean;
}) {
  const cls = variant === 'danger'
    ? 'border-red-700/50 text-red-300 hover:bg-red-900/30'
    : 'border-sj-border text-sj-text hover:bg-sj-panel3';
  return (
    <button onClick={onClick} disabled={busy}
      className={`px-2 py-1 rounded border ${cls} text-[11px] flex items-center gap-1 disabled:opacity-50`}>
      {icon}{label}
    </button>
  );
}

function Mini({ label, value, onChange, type = 'text' }:
              { label: string; value: string; onChange: (v: string) => void; type?: string }) {
  return (
    <label className="block">
      <span className="text-[10px] uppercase tracking-wider text-sj-dim font-mono">{label}</span>
      <input value={value} onChange={e => onChange(e.target.value)} type={type}
        className="mt-0.5 w-full px-2 py-1 bg-sj-ink border border-sj-border rounded text-sm font-mono" />
    </label>
  );
}

// ---------- Roles tab ------------------------------------------------
interface Role {
  id: string;
  name: string;
  description: string | null;
  system: boolean;
  permissions: string[];
}

function RolesTab() {
  const [roles, setRoles] = useState<Role[]>([]);
  const [knownPerms, setKnownPerms] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Role | null>(null);
  const [creating, setCreating] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    try {
      const [r, p] = await Promise.all([
        api<{ roles: Role[] }>('/api/admin/roles'),
        api<{ permissions: string[] }>('/api/admin/permissions')
      ]);
      setRoles(r.roles);
      setKnownPerms(p.permissions.slice().sort());
    } catch (e: any) { setErr(e.payload?.error || e.message); }
    finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []);

  async function remove(r: Role) {
    if (!window.confirm(`Delete role "${r.name}"? Users with only this role will lose its permissions.`)) return;
    try {
      await api(`/api/admin/roles/${r.id}`, { method: 'DELETE' });
      load();
    } catch (e: any) { setErr(e.payload?.error || e.message); }
  }

  return (
    <div className="space-y-3">
      {!creating && !editing && (
        <button onClick={() => { setCreating(true); setErr(null); }}
          className="w-full py-2 bg-sj-panel2 hover:bg-sj-panel3 border border-sj-border rounded text-sm">
          + New role
        </button>
      )}

      {(creating || editing) && (
        <RoleForm
          knownPerms={knownPerms}
          initial={editing}
          onCancel={() => { setCreating(false); setEditing(null); setErr(null); }}
          onSaved={() => { setCreating(false); setEditing(null); load(); }}
        />
      )}

      {err && <div className="text-xs text-sj-crimson">{err}</div>}
      {loading && <div className="text-xs text-sj-muted">Loading…</div>}

      <div className="space-y-1.5">
        {roles.map(r => (
          <div key={r.id} className="p-2 bg-sj-panel2 border border-sj-border rounded text-xs">
            <div className="flex items-baseline gap-2">
              <span className="text-sm text-sj-text font-semibold">{r.name}</span>
              {r.system && <span className="text-[10px] px-1 rounded bg-sj-panel3 text-sj-muted uppercase">system</span>}
              <span className="ml-auto text-sj-dim">{r.permissions.length} permissions</span>
            </div>
            {r.description && <div className="text-sj-muted mt-0.5">{r.description}</div>}
            <div className="flex flex-wrap gap-1 mt-1.5">
              {r.permissions.slice(0, 8).map(p => (
                <span key={p} className="px-1 py-0.5 rounded bg-sj-panel3 text-[10px] font-mono text-sj-muted">{p}</span>
              ))}
              {r.permissions.length > 8 && (
                <span className="px-1 py-0.5 text-[10px] text-sj-dim">+{r.permissions.length - 8} more</span>
              )}
            </div>
            <div className="flex gap-2 mt-1.5">
              <button onClick={() => setEditing(r)} className="text-[11px] text-sj-muted hover:text-sj-text">Edit</button>
              {!r.system && (
                <button onClick={() => remove(r)} className="text-[11px] text-sj-muted hover:text-sj-crimson">Delete</button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function RoleForm({ knownPerms, initial, onCancel, onSaved }:
  { knownPerms: string[]; initial: Role | null; onCancel: () => void; onSaved: () => void }) {
  const [name, setName] = useState(initial?.name ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [selected, setSelected] = useState<Set<string>>(new Set(initial?.permissions ?? []));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  function toggle(p: string) {
    setSelected(prev => {
      const n = new Set(prev);
      if (n.has(p)) n.delete(p); else n.add(p);
      return n;
    });
  }

  async function save() {
    setBusy(true); setErr(null);
    try {
      const body = {
        name,
        description: description || null,
        permissions: Array.from(selected)
      };
      if (initial) {
        await api(`/api/admin/roles/${initial.id}`, { method: 'PATCH', body: JSON.stringify(body) });
      } else {
        await api('/api/admin/roles', { method: 'POST', body: JSON.stringify(body) });
      }
      onSaved();
    } catch (e: any) { setErr(e.payload?.error || e.message); }
    finally { setBusy(false); }
  }

  return (
    <div className="space-y-2 border border-sj-border rounded p-3 bg-sj-panel2">
      <Mini label="Role name" value={name} onChange={setName} />
      <Mini label="Description" value={description} onChange={setDescription} />
      <div>
        <label className="block text-[10px] font-mono uppercase tracking-wider text-sj-dim mb-1">Permissions</label>
        <div className="max-h-64 overflow-y-auto border border-sj-border rounded p-2 space-y-0.5">
          {knownPerms.map(p => (
            <label key={p} className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={selected.has(p)} onChange={() => toggle(p)}
                className="accent-sj-crimson" />
              <span className="font-mono text-sj-text">{p}</span>
            </label>
          ))}
        </div>
        <p className="text-[10px] text-sj-dim mt-1">{selected.size} selected of {knownPerms.length}</p>
      </div>
      {err && <div className="text-xs text-sj-crimson">{err}</div>}
      <div className="flex justify-end gap-2">
        <button onClick={onCancel} className="px-2 py-1 text-xs text-sj-muted hover:text-sj-text">Cancel</button>
        <button onClick={save} disabled={busy || !name}
          className="px-3 py-1 text-xs bg-sj-crimson hover:bg-sj-crimson_d disabled:opacity-50 text-white rounded">
          {busy ? 'Saving…' : initial ? 'Save changes' : 'Create role'}
        </button>
      </div>
    </div>
  );
}

// ---------- Workspace tab --------------------------------------------
function WorkspaceTab() {
  const patchWorkspace = useStore(s => s.patchWorkspace);
  const [name, setName] = useState('');
  const [primary, setPrimary] = useState('#E31F26');
  const [secondary, setSecondary] = useState('#1a1a1a');
  const [accent, setAccent] = useState('#8a8a8a');
  const [classDefault, setClassDefault] = useState('INTERNAL');
  const [retention, setRetention] = useState('2555');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  // Hydrate from the current /api/auth/me workspace data
  useEffect(() => {
    api<{ workspace: any }>('/api/auth/me').then(r => {
      const w = r.workspace;
      setName(w.display_name ?? '');
      setPrimary(w.brand_primary ?? '#E31F26');
      setSecondary(w.brand_secondary ?? '#1a1a1a');
      setAccent(w.brand_accent ?? '#8a8a8a');
      setClassDefault(w.classification_default ?? 'INTERNAL');
      setRetention(String(w.retention_default_days ?? 2555));
    }).catch(() => {});
  }, []);

  async function save() {
    setBusy(true); setMsg(null);
    try {
      const patch = {
        display_name: name,
        brand_primary: primary,
        brand_secondary: secondary,
        brand_accent: accent,
        classification_default: classDefault,
        retention_default_days: Number(retention)
      };
      await api('/api/admin/workspace', { method: 'PATCH', body: JSON.stringify(patch) });
      // Immediately reflect locally — AppShell watches workspace.brand_primary and re-applies CSS vars.
      patchWorkspace(patch as any);
      setMsg('Saved. Brand colors should update right away.');
    } catch (e: any) { setMsg(e.payload?.error || e.message); }
    finally { setBusy(false); }
  }

  return (
    <div className="space-y-3">
      <Mini label="Workspace display name" value={name} onChange={setName} />
      <div>
        <label className="block text-[10px] font-mono uppercase tracking-wider text-sj-dim mb-1">Brand colors</label>
        <div className="grid grid-cols-3 gap-2">
          <BrandColor label="Primary" value={primary} onChange={setPrimary} />
          <BrandColor label="Secondary" value={secondary} onChange={setSecondary} />
          <BrandColor label="Accent" value={accent} onChange={setAccent} />
        </div>
      </div>
      <div>
        <label className="block text-[10px] font-mono uppercase tracking-wider text-sj-dim">Default classification for new channels</label>
        <select value={classDefault} onChange={e => setClassDefault(e.target.value)}
          className="mt-0.5 w-full px-2 py-1 bg-sj-ink border border-sj-border rounded text-sm">
          {['PUBLIC','INTERNAL','CONFIDENTIAL','CUI','EAR','ITAR','SECRET'].map(c => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
      </div>
      <Mini label="Retention default (days)" value={retention} onChange={setRetention} type="number" />
      {msg && <div className="text-xs text-sj-muted">{msg}</div>}
      <button onClick={save} disabled={busy || !name}
        className="w-full py-2 bg-sj-crimson hover:bg-sj-crimson_d disabled:opacity-50 text-white text-sm rounded">
        {busy ? 'Saving…' : 'Save workspace settings'}
      </button>
    </div>
  );
}

function BrandColor({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="block">
      <span className="text-[10px] uppercase tracking-wider text-sj-dim font-mono">{label}</span>
      <div className="mt-0.5 flex items-center gap-1.5">
        <input type="color" value={value} onChange={e => onChange(e.target.value)}
          className="w-8 h-8 bg-sj-ink border border-sj-border rounded shrink-0" />
        <input type="text" value={value} onChange={e => onChange(e.target.value)}
          className="flex-1 px-2 py-1 bg-sj-ink border border-sj-border rounded text-xs font-mono" />
      </div>
    </label>
  );
}

// ---------- Whitelabel tab --------------------------------------------
const LOGO_MAX_BYTES    = 250_000; // raw bytes before base64
const FAVICON_MAX_BYTES =  50_000;
// Server rejects SVG (external-resource fingerprinting risk on the public
// login page) so we reject client-side too for a cleaner error message.
const LOGO_MIME_RE    = /^image\/(png|jpeg|gif|webp)$/;
const FAVICON_MIME_RE = /^image\/(png|jpeg|gif|webp|x-icon|vnd\.microsoft\.icon)$/;

function WhitelabelTab() {
  const [productName, setProductName]     = useState('');
  const [tagline, setTagline]             = useState('');
  const [logo, setLogo]                   = useState<string | null>(null);
  const [favicon, setFavicon]             = useState<string | null>(null);
  const [supportEmail, setSupportEmail]   = useState('');
  const [footerText, setFooterText]       = useState('');
  const [busy, setBusy]                   = useState(false);
  const [msg, setMsg]                     = useState<string | null>(null);

  useEffect(() => {
    api<{ workspace: Workspace }>('/api/auth/me').then(r => {
      const w = r.workspace;
      setProductName(w.product_name ?? '');
      setTagline(w.product_tagline ?? '');
      setLogo(w.logo_data_url ?? null);
      setFavicon(w.favicon_data_url ?? null);
      setSupportEmail(w.support_email ?? '');
      setFooterText(w.footer_text ?? '');
    }).catch(() => {});
  }, []);

  async function readAsDataUrl(file: File, maxBytes: number, mime: RegExp, label: string): Promise<string> {
    if (file.size > maxBytes) {
      throw new Error(`Image too large (${(file.size / 1024).toFixed(0)}KB). Limit is ${maxBytes / 1024}KB.`);
    }
    if (!mime.test(file.type)) throw new Error(label);
    return await new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onerror = () => reject(new Error('Could not read file.'));
      r.onload = () => resolve(String(r.result));
      r.readAsDataURL(file);
    });
  }

  async function onLogoPick(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]; if (!f) return;
    setMsg(null);
    try { setLogo(await readAsDataUrl(f, LOGO_MAX_BYTES, LOGO_MIME_RE, 'Logo must be PNG, JPEG, GIF, or WebP.')); }
    catch (err: any) { setMsg(err.message); }
    finally { e.target.value = ''; }
  }
  async function onFaviconPick(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]; if (!f) return;
    setMsg(null);
    try { setFavicon(await readAsDataUrl(f, FAVICON_MAX_BYTES, FAVICON_MIME_RE, 'Favicon must be PNG, JPEG, GIF, WebP, or ICO.')); }
    catch (err: any) { setMsg(err.message); }
    finally { e.target.value = ''; }
  }

  async function save() {
    setBusy(true); setMsg(null);
    try {
      await api('/api/admin/workspace', {
        method: 'PATCH',
        body: JSON.stringify({
          product_name:     productName.trim() || null,
          product_tagline:  tagline.trim()     || null,
          logo_data_url:    logo,
          favicon_data_url: favicon,
          support_email:    supportEmail.trim() || null,
          footer_text:      footerText.trim()   || null
        })
      });
      setMsg('Saved. Login page will pick up the new branding on next load.');
    } catch (e: any) {
      const err = e.payload?.error;
      if (err === 'invalid_input') {
        const issue = e.payload?.issues?.[0];
        setMsg(issue?.message ?? 'Invalid input.');
      } else setMsg(err || e.message);
    } finally { setBusy(false); }
  }

  return (
    <div className="space-y-4">
      <div className="text-[11px] text-sj-dim">
        Customize what users see on the login page for this company and inside
        the app header. Logos render at the size you upload — square ~256px or
        wide ~512×128 works well.
      </div>

      <AssetPicker
        label="Logo"
        hint={`PNG, JPEG, GIF, or WebP. Max ${LOGO_MAX_BYTES / 1024}KB.`}
        dataUrl={logo}
        onPick={onLogoPick}
        onClear={() => setLogo(null)}
        previewClass="h-12 max-w-[200px] object-contain"
      />

      <AssetPicker
        label="Favicon"
        hint={`PNG, JPEG, WebP, or ICO. Max ${FAVICON_MAX_BYTES / 1024}KB. 32×32 recommended.`}
        dataUrl={favicon}
        onPick={onFaviconPick}
        onClear={() => setFavicon(null)}
        previewClass="w-8 h-8 object-contain"
      />

      <Mini label="Product name (shown on login page)"   value={productName}  onChange={setProductName} />
      <Mini label="Tagline (shown under product name)"   value={tagline}      onChange={setTagline} />
      <Mini label="Support email"                        value={supportEmail} onChange={setSupportEmail} type="email" />
      <div>
        <label className="block text-[10px] font-mono uppercase tracking-wider text-sj-dim mb-1">
          Footer text
        </label>
        <textarea value={footerText} onChange={e => setFooterText(e.target.value)} rows={2}
          placeholder="© 2026 Acme Corp. Internal use only."
          className="w-full px-2 py-1 bg-sj-ink border border-sj-border rounded text-sm" />
      </div>

      {msg && <div className="text-xs text-sj-muted">{msg}</div>}
      <button onClick={save} disabled={busy}
        className="w-full py-2 bg-sj-crimson hover:bg-sj-crimson_d disabled:opacity-50 text-white text-sm rounded inline-flex items-center justify-center gap-1.5">
        {busy ? <><Loader2 size={12} className="animate-spin" /> Saving…</> : 'Save whitelabel settings'}
      </button>
    </div>
  );
}

function AssetPicker({ label, hint, dataUrl, onPick, onClear, previewClass }: {
  label: string;
  hint: string;
  dataUrl: string | null;
  onPick: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onClear: () => void;
  previewClass: string;
}) {
  return (
    <div>
      <label className="block text-[10px] font-mono uppercase tracking-wider text-sj-dim mb-1">
        {label}
      </label>
      <div className="flex items-center gap-3 px-3 py-2 bg-sj-panel2 border border-sj-border rounded">
        <div className="shrink-0 bg-sj-ink/50 border border-sj-border rounded p-1 flex items-center justify-center">
          {dataUrl
            ? <img src={dataUrl} alt={label} className={previewClass} />
            : <ImageIcon size={20} className="text-sj-dim" />}
        </div>
        <div className="flex-1 text-[11px] text-sj-dim">{hint}</div>
        <label className="px-2 py-1 text-[11px] bg-sj-panel3 hover:bg-sj-panel border border-sj-border rounded cursor-pointer">
          {dataUrl ? 'Replace' : 'Upload'}
          <input type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/x-icon,image/vnd.microsoft.icon" className="hidden" onChange={onPick} />
        </label>
        {dataUrl && (
          <button type="button" onClick={onClear}
            className="px-2 py-1 text-[11px] text-sj-muted hover:text-red-300 border border-sj-border rounded">
            Remove
          </button>
        )}
      </div>
    </div>
  );
}
