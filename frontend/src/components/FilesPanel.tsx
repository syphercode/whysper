import { useEffect, useMemo, useState } from 'react';
import { useStore, Attachment } from '../lib/store';
import { api } from '../lib/api';
import { humanSize, isImage, isVideo, isAudio } from '../lib/uploads';
import { useDecryptedFile } from '../lib/useDecryptedFile';
import {
  Search, Image as ImageIcon, Film, Music, FileText, FileBox, Download, Loader2
} from 'lucide-react';
import { EmptyState } from './ui/EmptyState';

type TypeFilter = 'all' | 'image' | 'video' | 'audio' | 'document' | 'other';

const TYPES: { value: TypeFilter; label: string }[] = [
  { value: 'all',      label: 'All' },
  { value: 'image',    label: 'Images' },
  { value: 'video',    label: 'Videos' },
  { value: 'audio',    label: 'Audio' },
  { value: 'document', label: 'Docs' },
  { value: 'other',    label: 'Other' }
];

function iconFor(mime: string | null | undefined, size = 14) {
  if (isImage(mime)) return <ImageIcon size={size} />;
  if (isVideo(mime)) return <Film size={size} />;
  if (isAudio(mime)) return <Music size={size} />;
  return <FileText size={size} />;
}

type Scope = 'channel' | 'workspace';

interface FileWithChannel extends Attachment { channel_id?: string; }

export function FilesPanel() {
  const activeChannelId = useStore(s => s.activeChannelId);
  const usersById = useStore(s => s.usersById);
  const channels = useStore(s => s.channels);
  const toast = useStore(s => s.toast);

  const [scope, setScope] = useState<Scope>('channel');
  const [q, setQ] = useState('');
  const [type, setType] = useState<TypeFilter>('all');
  const [items, setItems] = useState<FileWithChannel[]>([]);
  const [loading, setLoading] = useState(false);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  function endpoint(extra?: Record<string, string>): string {
    const params = new URLSearchParams();
    if (q.trim()) params.set('q', q.trim());
    if (type !== 'all') params.set('type', type);
    params.set('limit', '50');
    if (extra) for (const [k, v] of Object.entries(extra)) params.set(k, v);
    if (scope === 'workspace') return `/api/files?${params.toString()}`;
    return `/api/channels/${activeChannelId}/files?${params.toString()}`;
  }

  // Reset + refetch on scope / filter / channel changes.
  useEffect(() => {
    if (scope === 'channel' && !activeChannelId) { setItems([]); return; }
    const ctrl = new AbortController();
    const id = setTimeout(async () => {
      setLoading(true);
      try {
        const r = await api<{ files: FileWithChannel[]; next_before: string | null }>(
          endpoint(),
          { signal: ctrl.signal } as any
        );
        if (!ctrl.signal.aborted) {
          setItems(r.files);
          setNextBefore(r.next_before);
        }
      } catch (e: any) {
        if (!ctrl.signal.aborted) toast('error', e.payload?.error || 'Could not load files');
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    }, 220);
    return () => { clearTimeout(id); ctrl.abort(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, activeChannelId, q, type]);

  async function loadMore() {
    if (!nextBefore || loadingMore) return;
    if (scope === 'channel' && !activeChannelId) return;
    setLoadingMore(true);
    try {
      const r = await api<{ files: FileWithChannel[]; next_before: string | null }>(
        endpoint({ before: nextBefore })
      );
      setItems(prev => [...prev, ...r.files]);
      setNextBefore(r.next_before);
    } catch (e: any) {
      toast('error', e.payload?.error || 'Could not load more');
    } finally {
      setLoadingMore(false);
    }
  }

  const grouped = useMemo(() => groupByDay(items), [items]);

  if (scope === 'channel' && !activeChannelId) {
    return <EmptyState icon={<FileBox size={18} />} title="No channel selected" />;
  }

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <div className="px-3 py-2 border-b border-sj-border space-y-2">
        <div className="flex gap-1 text-[11px]">
          <button
            onClick={() => setScope('channel')}
            disabled={!activeChannelId}
            className={`flex-1 px-2 py-1 rounded ${
              scope === 'channel'
                ? 'bg-sj-crimson text-white'
                : 'bg-sj-panel2 text-sj-muted hover:text-sj-text border border-sj-border disabled:opacity-50'
            }`}
          >
            This channel
          </button>
          <button
            onClick={() => setScope('workspace')}
            className={`flex-1 px-2 py-1 rounded ${
              scope === 'workspace'
                ? 'bg-sj-crimson text-white'
                : 'bg-sj-panel2 text-sj-muted hover:text-sj-text border border-sj-border'
            }`}
          >
            Workspace
          </button>
        </div>
        <div className="flex items-center gap-2 px-2 py-1.5 bg-sj-panel2 border border-sj-border rounded">
          <Search size={14} className="text-sj-muted" />
          <input
            value={q}
            onChange={e => setQ(e.target.value)}
            placeholder="Search filenames…"
            className="flex-1 bg-transparent text-sm focus:outline-none placeholder-sj-dim"
          />
        </div>
        <div className="flex flex-wrap gap-1">
          {TYPES.map(t => (
            <button
              key={t.value}
              onClick={() => setType(t.value)}
              className={`px-2 py-0.5 text-[11px] rounded-full border ${
                type === t.value
                  ? 'bg-sj-crimson text-white border-sj-crimson'
                  : 'bg-sj-panel2 text-sj-muted border-sj-border hover:text-sj-text'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-4">
        {loading && (
          <div className="flex items-center justify-center py-6 text-sj-muted text-xs">
            <Loader2 size={14} className="animate-spin mr-2" /> Loading…
          </div>
        )}
        {!loading && items.length === 0 && (
          <EmptyState
            icon={<FileBox size={18} />}
            title={q.trim() ? 'No matches' : 'No files yet'}
            description={q.trim() ? 'Try a different search or filter.' : 'Drop a file into the composer to share it here.'}
          />
        )}
        {grouped.map(g => (
          <section key={g.label}>
            <div className="section-heading mb-2 px-0.5">{g.label}</div>
            <ul className="space-y-1.5">
              {g.items.map(f => {
                const ch = scope === 'workspace' && f.channel_id
                  ? channels.find(c => c.id === f.channel_id)
                  : undefined;
                return (
                  <li key={f.id}>
                    <FileListItem
                      file={f}
                      uploaderName={usersById[f.uploader_id]?.display_name}
                      channelName={ch?.display_name}
                    />
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        {nextBefore && !loading && (
          <div className="flex justify-center pt-2">
            <button
              onClick={loadMore}
              disabled={loadingMore}
              className="px-3 py-1.5 text-xs bg-sj-panel2 hover:bg-sj-panel3 border border-sj-border rounded disabled:opacity-50"
            >
              {loadingMore ? 'Loading…' : 'Load more'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// A single row in the files list. Uses useDecryptedFile to fetch + decrypt the
// blob on demand for E2EE channels, plaintext URL otherwise.
function FileListItem({ file, uploaderName, channelName }:
  { file: FileWithChannel; uploaderName?: string; channelName?: string }) {
  const activeChannelId = useStore(s => s.activeChannelId) ?? '';
  // Workspace scope provides the file's true channel_id; channel scope uses the active one.
  const channelId = file.channel_id ?? activeChannelId;
  const { url, displayName, displayMime, loading, error, download } = useDecryptedFile(file, channelId);
  const mime = displayMime ?? file.mime_type;
  return (
    <button
      onClick={download}
      disabled={loading || !!error}
      className="w-full flex items-center gap-3 p-2 rounded border border-sj-border hover:bg-sj-panel2 group text-left disabled:opacity-60"
    >
      {isImage(mime) && url ? (
        <img
          src={url}
          alt=""
          loading="lazy"
          className="w-10 h-10 rounded object-cover bg-sj-panel3 shrink-0"
        />
      ) : (
        <span className="w-10 h-10 rounded bg-sj-panel3 border border-sj-border flex items-center justify-center text-sj-muted shrink-0">
          {loading ? <Loader2 size={14} className="animate-spin" /> : iconFor(mime, 16)}
        </span>
      )}
      <div className="flex-1 min-w-0">
        <div className="text-sm text-sj-text truncate">{displayName}</div>
        <div className="text-[11px] text-sj-dim truncate">
          {humanSize(file.size_bytes)}
          {channelName && <> · #{channelName}</>}
          {uploaderName && <> · {uploaderName}</>}
          {file.classification && <> · <span className="uppercase">{file.classification}</span></>}
          {loading && ' · decrypting…'}
          {error && ' · decrypt failed'}
        </div>
      </div>
      <Download size={14} className="text-sj-muted group-hover:text-sj-text shrink-0" />
    </button>
  );
}

function groupByDay<T extends { created_at: string }>(items: T[]): { label: string; items: T[] }[] {
  if (items.length === 0) return [];
  const out: { label: string; items: T[] }[] = [];
  const fmtKey = (d: Date) => d.toDateString();
  const today = new Date(); today.setHours(0,0,0,0);
  const yesterday = new Date(today); yesterday.setDate(today.getDate() - 1);

  function label(d: Date): string {
    if (fmtKey(d) === fmtKey(today)) return 'Today';
    if (fmtKey(d) === fmtKey(yesterday)) return 'Yesterday';
    return d.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
  }

  let currentKey = '';
  for (const it of items) {
    const d = new Date(it.created_at);
    d.setHours(0,0,0,0);
    const key = fmtKey(d);
    if (key !== currentKey) {
      out.push({ label: label(d), items: [] });
      currentKey = key;
    }
    out[out.length - 1].items.push(it);
  }
  return out;
}
