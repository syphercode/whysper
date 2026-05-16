import { useEffect, useRef, useState } from 'react';
import { useStore, Message, Attachment } from '../lib/store';
import { api } from '../lib/api';
import { getSocket } from '../lib/socket';
import { uploadFile, humanSize, isImage, isVideo } from '../lib/uploads';
import {
  Send, Sparkles, AlertCircle, X, Loader2, Paperclip, Smile, Mic, Square,
  Image as ImageIcon, FileText, Film, Music
} from 'lucide-react';
import { Kbd } from './ui/Kbd';
import { RichEditor, RichEditorHandle } from './composer/RichEditor';
import { EmojiPicker } from './composer/EmojiPicker';
import { encryptForChannel, decryptFromChannel, encryptFileForChannel, encryptFileMetadata } from '../lib/e2ee';
import { tryRunSlashCommand } from '../lib/slashCommands';

const TYPING_THROTTLE_MS = 2000;

function tempId() {
  return `tmp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

interface Pending {
  key: string;
  file: File;
  progress: number;
  status: 'uploading' | 'done' | 'error';
  attachment?: Attachment;
  error?: string;
  controller: AbortController;
}

function attachmentIcon(mime: string | null | undefined, size = 14) {
  if (isImage(mime)) return <ImageIcon size={size} />;
  if (isVideo(mime)) return <Film size={size} />;
  if (mime?.startsWith('audio/')) return <Music size={size} />;
  return <FileText size={size} />;
}

export function MessageComposer({ channelId, parentId }: { channelId: string; parentId?: string }) {
  const me = useStore(s => s.user);
  const usersById = useStore(s => s.usersById);
  const messages = useStore(s => s.messagesByChannel[channelId] ?? []);
  const channel = useStore(s => s.channels.find(c => c.id === channelId));
  const appendMessage = useStore(s => s.appendMessage);
  const replaceMessage = useStore(s => s.replaceMessage);
  const removeMessage = useStore(s => s.removeMessage);
  const setEditingMessage = useStore(s => s.setEditingMessage);
  const toast = useStore(s => s.toast);

  const isE2EE = !!channel?.e2ee_enabled;

  const editorRef = useRef<RichEditorHandle>(null);

  const [empty, setEmpty] = useState(true);
  const [sending, setSending] = useState(false);
  const [dlpWarning, setDlpWarning] = useState<{ findings: any[]; suggested_classification?: string } | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [recording, setRecording] = useState<{ at: number; elapsed: number } | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunks = useRef<Blob[]>([]);
  const recordingStream = useRef<MediaStream | null>(null);
  const recordingTimerRef = useRef<number | null>(null);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [pending, setPending] = useState<Pending[]>([]);
  const [dragOver, setDragOver] = useState(false);

  const lastTypingAt = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragCounter = useRef(0);

  useEffect(() => {
    editorRef.current?.clear();
    setDlpWarning(null);
    setAiOpen(false);
    setAiPrompt('');
    setEmojiOpen(false);
    setEmpty(true);
    setPending(prev => {
      prev.forEach(p => p.controller.abort());
      return [];
    });
  }, [channelId, parentId]);

  function handleChange() {
    setEmpty(editorRef.current?.isEmpty() ?? true);
    const now = Date.now();
    if (now - lastTypingAt.current < TYPING_THROTTLE_MS) return;
    lastTypingAt.current = now;
    getSocket().emit('typing', { channel_id: channelId });
  }

  function editLastOwn(): boolean {
    if (!me) return false;
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.user_id === me.id && !m.deleted_at && !(m as any).__pending) {
        setEditingMessage(m.id);
        return true;
      }
    }
    return false;
  }

  async function startUploads(files: File[]) {
    if (files.length === 0) return;
    const entries: Pending[] = files.map(f => ({
      key: tempId(),
      file: f,
      progress: 0,
      status: 'uploading',
      controller: new AbortController()
    }));
    setPending(prev => [...prev, ...entries]);
    for (const entry of entries) {
      // For E2EE channels: encrypt the file bytes client-side, then upload the
      // ciphertext under the original filename + mime so previews still work.
      let toUpload: File = entry.file;
      let fileKeyVersion: number | undefined;
      if (isE2EE && me) {
        try {
          const enc = await encryptFileForChannel(channelId, me.id, entry.file);
          // Encrypt the filename + mime as well so the server only sees opaque
          // metadata; readers will decrypt before rendering.
          const meta = await encryptFileMetadata(
            channelId, me.id, entry.file.name, entry.file.type || 'application/octet-stream'
          );
          toUpload = new File([enc.blob], meta.ciphertextFilename, { type: 'application/octet-stream' });
          fileKeyVersion = enc.key_version;
        } catch (e: any) {
          setPending(prev => prev.map(x => x.key === entry.key
            ? { ...x, status: 'error', error: e?.message || 'encrypt_failed' } : x));
          toast('error', `${entry.file.name}: encryption failed`);
          continue;
        }
      }
      uploadFile(toUpload, {
        channelId,
        keyVersion: fileKeyVersion,
        signal: entry.controller.signal,
        onProgress: (p) => {
          setPending(prev => prev.map(x => x.key === entry.key ? { ...x, progress: p.percent } : x));
        }
      })
        .then(att => {
          setPending(prev => prev.map(x => x.key === entry.key ? { ...x, status: 'done', attachment: att, progress: 100 } : x));
        })
        .catch(e => {
          if (e?.payload?.error === 'aborted') return;
          const msg = e?.payload?.error || 'Upload failed';
          setPending(prev => prev.map(x => x.key === entry.key ? { ...x, status: 'error', error: msg } : x));
          toast('error', `${entry.file.name}: ${msg}`);
        });
    }
  }

  function cleanupRecorder() {
    if (recordingTimerRef.current) { window.clearInterval(recordingTimerRef.current); recordingTimerRef.current = null; }
    if (recordingStream.current) {
      recordingStream.current.getTracks().forEach(t => t.stop());
      recordingStream.current = null;
    }
    mediaRecorderRef.current = null;
    recordedChunks.current = [];
  }

  async function startRecording() {
    if (recording || !navigator.mediaDevices?.getUserMedia) {
      if (!navigator.mediaDevices?.getUserMedia) toast('error', 'Audio recording not supported in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus'
                 : MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm'
                 : 'audio/mp4';
      const mr = new MediaRecorder(stream, { mimeType: mime });
      recordedChunks.current = [];
      mr.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) recordedChunks.current.push(e.data);
      };
      mr.start(200);
      recordingStream.current = stream;
      mediaRecorderRef.current = mr;
      const at = Date.now();
      setRecording({ at, elapsed: 0 });
      recordingTimerRef.current = window.setInterval(() => {
        setRecording(prev => prev ? { at: prev.at, elapsed: Date.now() - prev.at } : null);
      }, 200);
    } catch (e: any) {
      toast('error', e?.message === 'NotAllowedError' ? 'Microphone permission denied.' : 'Could not access microphone.');
      cleanupRecorder();
    }
  }

  async function stopAndSendRecording() {
    const mr = mediaRecorderRef.current;
    if (!mr) { cleanupRecorder(); setRecording(null); return; }
    await new Promise<void>(resolve => {
      mr.onstop = () => resolve();
      try { mr.stop(); } catch { resolve(); }
    });
    const chunks = recordedChunks.current.slice();
    cleanupRecorder();
    setRecording(null);
    if (chunks.length === 0) return;
    const blob = new Blob(chunks, { type: chunks[0].type || 'audio/webm' });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const ext = blob.type.includes('mp4') ? 'm4a' : 'webm';
    const file = new File([blob], `voice-${stamp}.${ext}`, { type: blob.type });
    startUploads([file]);
  }

  function cancelRecording() {
    if (mediaRecorderRef.current) { try { mediaRecorderRef.current.stop(); } catch {} }
    cleanupRecorder();
    setRecording(null);
  }

  // Stop any in-flight recording when the channel/thread changes.
  useEffect(() => () => cleanupRecorder(), [channelId, parentId]);

  function removePending(key: string) {
    setPending(prev => {
      const entry = prev.find(x => x.key === key);
      entry?.controller.abort();
      return prev.filter(x => x.key !== key);
    });
  }

  function onDragEnter(e: React.DragEvent) {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    dragCounter.current += 1;
    setDragOver(true);
  }
  function onDragOver(e: React.DragEvent) {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
  }
  function onDragLeave(e: React.DragEvent) {
    e.preventDefault();
    dragCounter.current = Math.max(0, dragCounter.current - 1);
    if (dragCounter.current === 0) setDragOver(false);
  }
  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    dragCounter.current = 0;
    setDragOver(false);
    if (!e.dataTransfer?.files?.length) return;
    startUploads(Array.from(e.dataTransfer.files));
  }

  async function send() {
    const body = editorRef.current?.getMarkdown() ?? '';
    const readyAttachments = pending.filter(p => p.status === 'done' && p.attachment).map(p => p.attachment!);
    const stillUploading = pending.some(p => p.status === 'uploading');
    if (stillUploading) {
      toast('warn', 'Wait for uploads to finish.');
      return;
    }
    if (!body.trim() && readyAttachments.length === 0) return;
    if (sending) return;

    // Slash command interception. Runs before any encryption / send work.
    if (body.trim().startsWith('/')) {
      const result = await tryRunSlashCommand(channelId, body);
      if (result?.handled) {
        if (result.toast) toast('info', result.toast);
        // If the command supplied a replacement body, fall through to normal send with that body.
        if (result.send !== undefined) {
          // Re-render the editor with the new body, then send.
          editorRef.current?.setMarkdown(result.send);
          // Recurse-ish: kick off send with the rewritten content on next tick.
          setTimeout(() => send(), 0);
          return;
        }
        // Pure action command — clear composer and bail out (don't post a message).
        editorRef.current?.clear();
        setEmpty(true);
        return;
      }
      // No matching command — fall through and post `/foo` as a literal message.
    }

    setSending(true);
    setDlpWarning(null);

    const optimisticId = tempId();
    if (me) {
      const optimistic: Message = {
        id: optimisticId,
        channel_id: channelId,
        user_id: me.id,
        parent_id: parentId ?? null,
        body,
        body_html: null,
        classification: null,
        is_system: false,
        edited_at: null,
        deleted_at: null,
        legal_hold: false,
        metadata: {},
        created_at: new Date().toISOString(),
        files: readyAttachments
      };
      (optimistic as any).__pending = true;
      appendMessage(optimistic);
    }

    const attachmentIds = readyAttachments.map(a => a.id);
    editorRef.current?.clear();
    setEmpty(true);
    setPending([]);

    try {
      // For E2EE channels: encrypt body client-side, resolve @mentions to user ids,
      // and stamp metadata.enc_v with the channel-key version used so receivers know
      // which key version to decrypt with (especially after a re-key).
      let payloadBody = body;
      let mention_user_ids: string[] | undefined;
      let metadata: Record<string, unknown> | undefined;
      let encVersion = 1;
      if (isE2EE && me) {
        const matches = body.match(/(?<![\w@])@([a-z0-9_\-]+)/gi);
        const usernames = (matches ?? []).map(m => m.slice(1).toLowerCase());
        mention_user_ids = Object.values(usersById)
          .filter(u => u.username && usernames.includes(u.username.toLowerCase()))
          .map(u => u.id);
        const enc = await encryptForChannel(channelId, me.id, body);
        payloadBody = enc.ciphertext;
        encVersion = enc.key_version;
        metadata = { enc_v: encVersion };
      }
      const r = await api<{ message: Message; dlp_warning?: any }>(`/api/channels/${channelId}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          body: payloadBody, parent_id: parentId,
          attachment_ids: attachmentIds,
          ...(mention_user_ids ? { mention_user_ids } : {}),
          ...(metadata ? { metadata } : {})
        })
      });
      if (r.dlp_warning) setDlpWarning(r.dlp_warning);
      // Server returned ciphertext for E2EE — decrypt back to plaintext for in-app state.
      if (isE2EE && me && r.message?.body) {
        const plain = await decryptFromChannel(channelId, me.id, r.message.body, encVersion);
        r.message.body = plain ?? body; // fall back to local plaintext if decrypt fails
      }
      if (me) replaceMessage(channelId, optimisticId, r.message);
    } catch (e: any) {
      if (me) removeMessage(channelId, optimisticId);
      editorRef.current?.setMarkdown(body);
      setEmpty(false);
      if (e.payload?.error === 'blocked_by_dlp') {
        const rules = e.payload.dlp?.map((f: any) => `${f.rule} (${f.severity})`).join(', ') ?? '';
        toast('error', `Blocked by DLP policy: ${rules}. Incident logged.`);
      } else {
        toast('error', e.payload?.error || 'Send failed');
      }
    } finally {
      setSending(false);
      editorRef.current?.focus();
    }
  }

  async function runAiDraft() {
    if (!aiPrompt.trim() || aiBusy) return;
    setAiBusy(true);
    try {
      const r = await api<{ draft: string }>('/api/ai/draft', {
        method: 'POST', body: JSON.stringify({ prompt: aiPrompt })
      });
      editorRef.current?.setMarkdown(r.draft);
      setEmpty(false);
      setAiOpen(false);
      setAiPrompt('');
      editorRef.current?.focus();
    } catch (e: any) {
      toast('error', e.payload?.error || 'AI draft failed');
    } finally {
      setAiBusy(false);
    }
  }

  const canSend = (!empty || pending.some(p => p.status === 'done')) && !sending && !pending.some(p => p.status === 'uploading');

  return (
    <div
      className="border-t border-sj-border bg-sj-panel px-3 py-2.5 shrink-0 relative"
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      {dragOver && (
        <div className="absolute inset-1 z-10 flex items-center justify-center rounded-lg border-2 border-dashed border-sj-crimson bg-sj-panel2/95 text-sj-text text-sm font-medium pointer-events-none">
          <div className="flex items-center gap-2">
            <Paperclip size={16} className="text-sj-crimson" />
            Drop to attach
          </div>
        </div>
      )}

      {dlpWarning && (
        <div className="mb-2 px-3 py-2 bg-amber-900/30 border border-amber-700/50 rounded-md text-sm flex items-start gap-2">
          <AlertCircle size={15} className="text-sj-warn mt-0.5 shrink-0" />
          <div className="flex-1">
            <div className="text-amber-200 font-semibold">DLP flagged this message</div>
            <div className="text-amber-200/80 mt-0.5 text-xs">
              The message was sent and logged.
              {dlpWarning.suggested_classification && ` Suggested classification: ${dlpWarning.suggested_classification}.`}
            </div>
            <div className="text-amber-200/70 mt-1 text-xs flex flex-wrap gap-2">
              {dlpWarning.findings.map((f, i) => (
                <span key={i} className="px-1.5 py-0.5 rounded bg-amber-900/40 border border-amber-700/40">
                  {f.rule} ×{f.matches}
                </span>
              ))}
            </div>
          </div>
          <button onClick={() => setDlpWarning(null)} className="text-amber-300 hover:text-amber-100" aria-label="Dismiss DLP warning">
            <X size={14} />
          </button>
        </div>
      )}

      {aiOpen && (
        <div className="mb-2 px-3 py-2 bg-sj-panel2 border border-sj-border rounded-md space-y-2">
          <div className="flex items-center gap-2 text-xs">
            <Sparkles size={13} className="text-sj-crimson" />
            <span className="text-sj-muted">Describe what you want to say — AI drafts it into the composer.</span>
            <button onClick={() => { setAiOpen(false); setAiPrompt(''); }}
              className="ml-auto p-0.5 text-sj-muted hover:text-sj-text" aria-label="Close AI draft"><X size={12} /></button>
          </div>
          <textarea
            value={aiPrompt}
            onChange={e => setAiPrompt(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); runAiDraft(); }
              if (e.key === 'Escape') { setAiOpen(false); setAiPrompt(''); }
            }}
            autoFocus
            rows={3}
            placeholder="e.g. politely decline the Thursday meeting"
            className="w-full px-2.5 py-2 bg-sj-panel border border-sj-border rounded text-sm focus:outline-none focus:border-sj-crimson resize-none"
          />
          <div className="flex items-center justify-end gap-2">
            <button onClick={() => { setAiOpen(false); setAiPrompt(''); }}
              className="px-2 py-1 text-xs text-sj-muted hover:text-sj-text">Cancel</button>
            <button onClick={runAiDraft} disabled={!aiPrompt.trim() || aiBusy}
              className="px-2.5 py-1 text-xs bg-sj-crimson hover:bg-sj-crimson_d text-white rounded disabled:opacity-50 inline-flex items-center gap-1.5">
              {aiBusy ? <><Loader2 size={12} className="animate-spin" /> Drafting…</> : <>Draft <Kbd>⌘↵</Kbd></>}
            </button>
          </div>
        </div>
      )}

      {recording && (
        <div className="mb-2 px-3 py-2 bg-red-950/40 border border-red-700/50 rounded-md flex items-center gap-3 text-sm">
          <span className="inline-flex w-2 h-2 rounded-full bg-red-400 animate-pulseDot" aria-hidden />
          <span className="text-red-200 font-medium">Recording…</span>
          <span className="font-mono text-red-300 tabular-nums">
            {Math.floor(recording.elapsed / 60000).toString().padStart(2, '0')}:
            {Math.floor((recording.elapsed % 60000) / 1000).toString().padStart(2, '0')}
          </span>
          <button onClick={cancelRecording}
            className="ml-auto px-2 py-1 text-xs text-red-300 hover:text-red-100 rounded">
            Cancel
          </button>
          <button onClick={stopAndSendRecording}
            className="px-2 py-1 text-xs bg-red-600 hover:bg-red-500 text-white rounded inline-flex items-center gap-1">
            <Square size={11} /> Stop &amp; send
          </button>
        </div>
      )}

      {pending.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {pending.map(p => (
            <div key={p.key}
              className={`group flex items-center gap-2 max-w-xs pl-2 pr-1 py-1 rounded-md border text-xs ${
                p.status === 'error' ? 'border-red-700/50 bg-red-900/20' : 'border-sj-border bg-sj-panel2'
              }`}
            >
              <span className="text-sj-muted shrink-0">{attachmentIcon(p.file.type, 14)}</span>
              <div className="flex-1 min-w-0">
                <div className="truncate text-sj-text font-medium">{p.file.name}</div>
                <div className="flex items-center gap-1.5 text-[10px] text-sj-dim">
                  <span>{humanSize(p.file.size)}</span>
                  {p.status === 'uploading' && (
                    <>
                      <span>·</span>
                      <span className="inline-flex items-center gap-1">
                        <Loader2 size={9} className="animate-spin" />
                        {p.progress}%
                      </span>
                    </>
                  )}
                  {p.status === 'done' && <><span>·</span><span className="text-sj-success">ready</span></>}
                  {p.status === 'error' && <><span>·</span><span className="text-red-300">{p.error}</span></>}
                </div>
              </div>
              <button onClick={() => removePending(p.key)}
                aria-label="Remove attachment"
                className="p-1 text-sj-muted hover:text-sj-text rounded">
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={e => {
          const files = e.target.files ? Array.from(e.target.files) : [];
          startUploads(files);
          e.target.value = '';
        }}
      />

      <div className="flex items-end gap-2 bg-sj-panel2 border border-sj-border rounded-lg focus-within:border-sj-crimson transition-colors">
        <div className="flex-1 min-w-0 px-3 py-2">
          <RichEditor
            ref={editorRef}
            placeholder={parentId ? 'Reply in thread…' : 'Message — Markdown shortcuts work · @mention · drop files'}
            onSubmit={send}
            onArrowUpAtTop={editLastOwn}
            onChange={handleChange}
            disabled={sending}
          />
        </div>
        <div className="flex items-center gap-1 p-1.5 relative">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            data-tip={isE2EE ? 'Attach files (encrypted)' : 'Attach files'}
            className="p-1.5 rounded text-sj-muted hover:text-sj-text hover:bg-sj-panel3"
          >
            <Paperclip size={15} />
          </button>
          <button
            type="button"
            onClick={() => recording ? stopAndSendRecording() : startRecording()}
            data-tip={recording ? 'Stop and send voice note' : 'Record voice note'}
            className={`p-1.5 rounded hover:bg-sj-panel3 ${
              recording ? 'text-red-400' : 'text-sj-muted hover:text-sj-text'
            }`}
          >
            {recording ? <Square size={15} /> : <Mic size={15} />}
          </button>
          <button
            type="button"
            onClick={() => setEmojiOpen(o => !o)}
            data-tip="Emoji"
            className={`p-1.5 rounded hover:bg-sj-panel3 ${emojiOpen ? 'text-sj-crimson' : 'text-sj-muted hover:text-sj-text'}`}
          >
            <Smile size={15} />
          </button>
          <EmojiPicker
            open={emojiOpen}
            onClose={() => setEmojiOpen(false)}
            onPick={e => { editorRef.current?.insertText(e); editorRef.current?.focus(); }}
          />
          <button
            type="button"
            onClick={() => { if (!isE2EE) setAiOpen(o => !o); }}
            disabled={isE2EE}
            data-tip={isE2EE ? 'AI disabled in encrypted channels' : 'Draft with AI'}
            className={`p-1.5 rounded hover:bg-sj-panel3 ${aiOpen ? 'text-sj-crimson' : 'text-sj-muted hover:text-sj-crimson'} disabled:opacity-30 disabled:cursor-not-allowed`}
          >
            <Sparkles size={15} />
          </button>
          <button
            onClick={send}
            disabled={!canSend}
            data-tip="Send (Enter)"
            className="p-1.5 bg-sj-crimson hover:bg-sj-crimson_d disabled:opacity-30 disabled:cursor-not-allowed text-white rounded transition-colors"
          >
            {sending ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
          </button>
        </div>
      </div>
      <div className="mt-1.5 px-1 text-[11px] text-sj-dim flex items-center justify-between">
        <span className="flex items-center gap-1.5">
          <Kbd>↵</Kbd> send · <Kbd>⇧↵</Kbd> newline · <Kbd>@</Kbd> mention · <Kbd>↑</Kbd> edit last
        </span>
        <span>Messages are audited</span>
      </div>
    </div>
  );
}
