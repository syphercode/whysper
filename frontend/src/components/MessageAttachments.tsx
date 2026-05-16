import type { Attachment } from '../lib/store';
import { humanSize, isImage, isVideo, isAudio } from '../lib/uploads';
import { useDecryptedFile } from '../lib/useDecryptedFile';
import { FileText, Download, Image as ImageIcon, Film, Music, Loader2, AlertTriangle } from 'lucide-react';

function iconFor(mime: string | null | undefined, size = 14) {
  if (isImage(mime)) return <ImageIcon size={size} />;
  if (isVideo(mime)) return <Film size={size} />;
  if (isAudio(mime)) return <Music size={size} />;
  return <FileText size={size} />;
}

/** One attachment — picks the right preview based on the *decrypted* mime when
 *  the channel is E2EE, otherwise the server-provided mime. */
function AttachmentItem({ file, channelId }: { file: Attachment; channelId: string }) {
  const { url, displayName, displayMime, loading, error, download } = useDecryptedFile(file, channelId);
  const mime = displayMime ?? file.mime_type;

  if (isImage(mime)) {
    if (loading) return <PreviewSkeleton kind="image" />;
    if (error || !url) return <DownloadCard name={displayName} mime={mime} size={file.size_bytes} loading={false} error={true} onClick={download} />;
    return (
      <a href={url} target="_blank" rel="noopener noreferrer" className="inline-block">
        <img
          src={url}
          alt={displayName}
          loading="lazy"
          className="max-w-sm max-h-80 rounded-md border border-sj-border bg-sj-panel2 object-contain hover:opacity-90 transition-opacity"
        />
      </a>
    );
  }
  if (isVideo(mime)) {
    if (loading) return <PreviewSkeleton kind="video" />;
    if (error || !url) return <DownloadCard name={displayName} mime={mime} size={file.size_bytes} loading={false} error={true} onClick={download} />;
    return (
      <video
        src={url}
        controls
        preload="metadata"
        className="max-w-md max-h-80 rounded-md border border-sj-border bg-black"
      >
        Your browser doesn't support inline video.
      </video>
    );
  }
  if (isAudio(mime)) {
    return (
      <div className="inline-flex flex-col gap-1 p-2 rounded-md border border-sj-border bg-sj-panel2">
        <div className="flex items-center gap-2 text-xs text-sj-muted">
          <Music size={12} />
          <span className="truncate max-w-[280px]">{displayName}</span>
          <span className="text-sj-dim">{humanSize(file.size_bytes)}</span>
        </div>
        {loading && <div className="text-xs text-sj-muted flex items-center gap-1.5"><Loader2 size={12} className="animate-spin" /> Decrypting…</div>}
        {error && <div className="text-xs text-amber-400">Decrypt failed.</div>}
        {url && !loading && <audio src={url} controls preload="metadata" className="w-full max-w-md" />}
      </div>
    );
  }
  return <DownloadCard name={displayName} mime={mime} size={file.size_bytes} loading={loading} error={!!error} onClick={download} />;
}

function PreviewSkeleton({ kind }: { kind: 'image' | 'video' }) {
  return (
    <div className="w-72 h-44 rounded-md border border-sj-border bg-sj-panel2 flex items-center justify-center text-sj-muted text-xs">
      <Loader2 size={14} className="animate-spin mr-1.5" /> Decrypting {kind}…
    </div>
  );
}

function DownloadCard({ name, mime, size, loading, error, onClick }:
  { name: string; mime: string | null | undefined; size: number | null;
    loading: boolean; error: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      disabled={loading || error}
      className="inline-flex items-center gap-2.5 max-w-md p-2 pr-3 rounded-md border border-sj-border bg-sj-panel2 hover:bg-sj-panel3 transition-colors group text-left disabled:opacity-60"
    >
      <span className="w-8 h-8 rounded bg-sj-panel3 group-hover:bg-sj-panel border border-sj-border flex items-center justify-center text-sj-muted shrink-0">
        {iconFor(mime, 16)}
      </span>
      <span className="flex-1 min-w-0">
        <span className="block text-sm font-medium text-sj-text truncate">{name}</span>
        <span className="block text-[11px] text-sj-dim">
          {humanSize(size)}{mime ? ` · ${mime}` : ''}
          {loading && ' · decrypting…'}
          {error && ' · decrypt failed'}
        </span>
      </span>
      {loading
        ? <Loader2 size={14} className="animate-spin text-sj-muted" />
        : error
          ? <AlertTriangle size={14} className="text-amber-400" />
          : <Download size={14} className="text-sj-muted group-hover:text-sj-text shrink-0" />}
    </button>
  );
}

export function MessageAttachments({ files, channelId }: { files: Attachment[]; channelId: string }) {
  if (!files || files.length === 0) return null;
  return (
    <div className="mt-1.5 flex flex-wrap gap-2">
      {files.map(f => <AttachmentItem key={f.id} file={f} channelId={channelId} />)}
    </div>
  );
}
