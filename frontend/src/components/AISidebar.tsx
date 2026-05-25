import { useState } from 'react';
import { useStore } from '../lib/store';
import { api } from '../lib/api';
import { Sparkles, Search, FileText, Mail, CheckSquare, ChevronRight } from 'lucide-react';

type Mode = 'catchup' | 'summary' | 'actions' | 'search' | 'draft';

interface ActionItem {
  task: string;
  owner: string | null;
  deadline: string | null;
}

export function AISidebar() {
  const activeChannelId = useStore(s => s.activeChannelId);
  const channels = useStore(s => s.channels);
  const channel = channels.find(c => c.id === activeChannelId);
  const [mode, setMode] = useState<Mode>('catchup');
  const [hours, setHours] = useState(24);
  const [actionHours, setActionHours] = useState(24);
  const [query, setQuery] = useState('');
  const [draftPrompt, setDraftPrompt] = useState('');
  const [tone, setTone] = useState('professional');
  const [output, setOutput] = useState<string>('');
  const [sources, setSources] = useState<any[]>([]);
  const [items, setItems] = useState<ActionItem[]>([]);
  const [meta, setMeta] = useState<{ message_count?: number; since?: string | null }>({});
  const [loading, setLoading] = useState(false);

  async function run() {
    if (loading) return;
    setLoading(true); setOutput(''); setSources([]); setItems([]); setMeta({});
    try {
      if (mode === 'catchup') {
        if (!activeChannelId) return;
        const r = await api<{ summary: string; message_count: number; since: string | null }>(
          '/api/ai/catch-me-up',
          { method: 'POST', body: JSON.stringify({ channel_id: activeChannelId }) }
        );
        setOutput(r.summary);
        setMeta({ message_count: r.message_count, since: r.since });
      } else if (mode === 'summary') {
        if (!activeChannelId) return;
        const r = await api<{ summary: string }>('/api/ai/summarize', {
          method: 'POST', body: JSON.stringify({ channel_id: activeChannelId, hours })
        });
        setOutput(r.summary);
      } else if (mode === 'actions') {
        if (!activeChannelId) return;
        const r = await api<{ items: ActionItem[]; raw: string }>('/api/ai/action-items', {
          method: 'POST', body: JSON.stringify({ channel_id: activeChannelId, hours: actionHours })
        });
        setItems(r.items);
        if (r.items.length === 0) setOutput(r.raw && !r.raw.startsWith('[') ? r.raw : 'No action items found.');
      } else if (mode === 'search') {
        const r = await api<{ answer: string; sources: any[] }>('/api/ai/search', {
          method: 'POST', body: JSON.stringify({ q: query })
        });
        setOutput(r.answer);
        setSources(r.sources);
      } else {
        const r = await api<{ draft: string }>('/api/ai/draft', {
          method: 'POST', body: JSON.stringify({ prompt: draftPrompt, tone })
        });
        setOutput(r.draft);
      }
    } catch (e: any) {
      setOutput(`Error: ${e.payload?.error || e.message}`);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex-1 overflow-y-auto p-3 space-y-3">
      <div className="grid grid-cols-5 gap-1 text-[10px]">
        {([
          ['catchup', 'Catch up',  Mail],
          ['summary', 'Summary',   Sparkles],
          ['actions', 'Actions',   CheckSquare],
          ['search',  'Ask',       Search],
          ['draft',   'Draft',     FileText]
        ] as const).map(([key, label, Icon]) => (
          <button key={key} onClick={() => { setMode(key); setOutput(''); setItems([]); setSources([]); setMeta({}); }}
            className={`py-1.5 px-1 rounded flex flex-col items-center gap-0.5 transition-colors ${
              mode === key ? 'bg-sj-crimson text-white' : 'bg-sj-panel2 text-sj-muted hover:bg-sj-panel3'
            }`}>
            <Icon size={13} /> <span>{label}</span>
          </button>
        ))}
      </div>

      {mode === 'catchup' && (
        <div className="text-xs text-sj-muted leading-relaxed">
          Whysper will read everything you missed in <span className="text-sj-text">#{channel?.display_name ?? '…'}</span> since you last opened it and give you a brief.
        </div>
      )}
      {mode === 'summary' && (
        <div className="space-y-2">
          <label className="block text-[10px] font-mono uppercase tracking-wider text-sj-dim">
            Summarize <span className="text-sj-text">#{channel?.display_name ?? '…'}</span> over the past
          </label>
          <select value={hours} onChange={e => setHours(Number(e.target.value))}
            className="w-full px-2 py-1.5 bg-sj-panel2 border border-sj-border rounded text-sm">
            <option value={1}>1 hour</option>
            <option value={6}>6 hours</option>
            <option value={24}>24 hours</option>
            <option value={72}>3 days</option>
            <option value={168}>1 week</option>
          </select>
        </div>
      )}
      {mode === 'actions' && (
        <div className="space-y-2">
          <label className="block text-[10px] font-mono uppercase tracking-wider text-sj-dim">
            Extract action items from <span className="text-sj-text">#{channel?.display_name ?? '…'}</span> over the past
          </label>
          <select value={actionHours} onChange={e => setActionHours(Number(e.target.value))}
            className="w-full px-2 py-1.5 bg-sj-panel2 border border-sj-border rounded text-sm">
            <option value={1}>1 hour</option>
            <option value={6}>6 hours</option>
            <option value={24}>24 hours</option>
            <option value={72}>3 days</option>
            <option value={168}>1 week</option>
          </select>
        </div>
      )}
      {mode === 'search' && (
        <input value={query} onChange={e => setQuery(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') run(); }}
          placeholder="Ask a question about your messages…"
          className="w-full px-2 py-1.5 bg-sj-panel2 border border-sj-border rounded text-sm focus:outline-none focus:border-sj-crimson" />
      )}
      {mode === 'draft' && (
        <div className="space-y-2">
          <textarea value={draftPrompt} onChange={e => setDraftPrompt(e.target.value)}
            placeholder="What do you want to say?"
            rows={3}
            className="w-full px-2 py-1.5 bg-sj-panel2 border border-sj-border rounded text-sm focus:outline-none focus:border-sj-crimson resize-none" />
          <select value={tone} onChange={e => setTone(e.target.value)}
            className="w-full px-2 py-1.5 bg-sj-panel2 border border-sj-border rounded text-sm">
            <option>professional</option>
            <option>casual</option>
            <option>direct and brief</option>
            <option>diplomatic</option>
            <option>technical</option>
          </select>
        </div>
      )}

      <button onClick={run} disabled={loading}
        className="w-full py-2 bg-sj-crimson hover:bg-sj-crimson_d text-white text-sm rounded disabled:opacity-50">
        {loading ? 'Working…' : mode === 'catchup' ? 'Catch me up' : mode === 'actions' ? 'Extract action items' : 'Run'}
      </button>

      {mode === 'catchup' && meta.message_count !== undefined && (
        <div className="text-[10px] font-mono text-sj-dim">
          {meta.message_count} new message{meta.message_count === 1 ? '' : 's'}
          {meta.since ? ` since ${new Date(meta.since).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : ' (no read history — used last 24h)'}
        </div>
      )}

      {items.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[10px] font-mono uppercase tracking-wider text-sj-dim">
            Action items ({items.length})
          </div>
          {items.map((it, i) => (
            <div key={i} className="p-2 bg-sj-panel2 border border-sj-border rounded text-sm leading-snug">
              <div className="flex items-start gap-2">
                <CheckSquare size={13} className="mt-0.5 shrink-0 text-amber-400" />
                <div className="flex-1 min-w-0">
                  <div className="text-sj-text">{it.task}</div>
                  {(it.owner || it.deadline) && (
                    <div className="mt-0.5 text-[11px] text-sj-dim flex items-center gap-2 flex-wrap">
                      {it.owner    && <span><ChevronRight size={10} className="inline" /> owner: <span className="text-sj-muted">{it.owner}</span></span>}
                      {it.deadline && <span><ChevronRight size={10} className="inline" /> due:   <span className="text-sj-muted">{it.deadline}</span></span>}
                    </div>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {output && (
        <div className="mt-2 p-3 bg-sj-panel2 border border-sj-border rounded text-sm whitespace-pre-wrap leading-relaxed">
          {output}
        </div>
      )}
      {sources.length > 0 && (
        <div className="space-y-1">
          <div className="text-[10px] font-mono uppercase tracking-wider text-sj-dim">Sources</div>
          {sources.map(s => (
            <div key={s.id} className="text-xs text-sj-muted p-2 bg-sj-panel2 border border-sj-border rounded">
              <span className="font-mono text-sj-crimson">[{s.ref}]</span> {s.excerpt}…
            </div>
          ))}
        </div>
      )}

      <div className="pt-2 text-[10px] font-mono text-sj-dim">
        AI ceiling: CONFIDENTIAL. ITAR/SECRET channels are excluded.
      </div>
    </div>
  );
}
