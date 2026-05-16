import { useState } from 'react';
import { useStore } from '../lib/store';
import { api } from '../lib/api';
import { Sparkles, Search, FileText } from 'lucide-react';

type Mode = 'summary' | 'search' | 'draft';

export function AISidebar() {
  const activeChannelId = useStore(s => s.activeChannelId);
  const channels = useStore(s => s.channels);
  const channel = channels.find(c => c.id === activeChannelId);
  const [mode, setMode] = useState<Mode>('summary');
  const [hours, setHours] = useState(24);
  const [query, setQuery] = useState('');
  const [draftPrompt, setDraftPrompt] = useState('');
  const [tone, setTone] = useState('professional');
  const [output, setOutput] = useState<string>('');
  const [sources, setSources] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);

  async function run() {
    if (loading) return;
    setLoading(true); setOutput(''); setSources([]);
    try {
      if (mode === 'summary') {
        if (!activeChannelId) return;
        const r = await api<{ summary: string }>('/api/ai/summarize', {
          method: 'POST', body: JSON.stringify({ channel_id: activeChannelId, hours })
        });
        setOutput(r.summary);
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
      <div className="flex gap-1 text-xs">
        {([
          ['summary', 'Summarize', Sparkles],
          ['search', 'Smart search', Search],
          ['draft', 'Draft', FileText]
        ] as const).map(([key, label, Icon]) => (
          <button key={key} onClick={() => setMode(key)}
            className={`flex-1 py-1.5 px-2 rounded flex items-center justify-center gap-1.5 transition-colors ${
              mode === key ? 'bg-sj-crimson text-white' : 'bg-sj-panel2 text-sj-muted hover:bg-sj-panel3'
            }`}>
            <Icon size={12} /> {label}
          </button>
        ))}
      </div>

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
        {loading ? 'Working…' : 'Run'}
      </button>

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
