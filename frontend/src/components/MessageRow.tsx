import { useRef, useState } from 'react';
import { useStore, Message } from '../lib/store';
import { api } from '../lib/api';
import { Trash2, Edit2, MessageSquare, Smile, Lock, Pin, PinOff, Bookmark, BookmarkCheck, Link as LinkIcon } from 'lucide-react';
import { ClassificationChip } from './ui/ClassificationChip';
import { MessageAttachments } from './MessageAttachments';
import { MessageReactions } from './MessageReactions';
import { RichEditor, RichEditorHandle } from './composer/RichEditor';
import { PresenceDot } from './ui/PresenceDot';
import { Avatar } from './ui/Avatar';
import { effectivePresence, statusLabel } from '../lib/userStatus';
import { EmojiPicker } from './composer/EmojiPicker';
import { encryptForChannel } from '../lib/e2ee';

interface Props {
  message: Message;
  showHeader: boolean;
}

const AVATAR_HUES = ['#7c3aed', '#0ea5e9', '#10b981', '#f59e0b', '#ec4899', '#ef4444', '#22d3ee'];
function avatarColor(id: string) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return AVATAR_HUES[h % AVATAR_HUES.length];
}

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  if (diff < 60_000) return 'just now';
  const m = Math.floor(diff / 60_000);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export function MessageRow({ message, showHeader }: Props) {
  const usersById = useStore(s => s.usersById);
  const presence = useStore(s => s.presence);
  const me = useStore(s => s.user);
  const permissions = useStore(s => s.permissions);
  const setActiveThread = useStore(s => s.setActiveThread);
  const upsertMessage = useStore(s => s.upsertMessage);
  const toast = useStore(s => s.toast);
  const editingMessageId = useStore(s => s.editingMessageId);
  const setEditingMessage = useStore(s => s.setEditingMessage);
  const isPinned = useStore(s => !!s.pinnedByChannel[message.channel_id]?.has(message.id));
  const isSaved = useStore(s => s.savedMessageIds.has(message.id));
  const channelIsE2EE = useStore(s => !!s.channels.find(c => c.id === message.channel_id)?.e2ee_enabled);
  const applyPin = useStore(s => s.applyPin);
  const applySave = useStore(s => s.applySave);
  const setProfileUser = useStore(s => s.setProfileUser);
  const highlightedMessageId = useStore(s => s.highlightedMessageId);
  const editing = editingMessageId === message.id;
  const editEditorRef = useRef<RichEditorHandle>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [reactPickerOpen, setReactPickerOpen] = useState(false);
  const applyReaction = useStore(s => s.applyReaction);

  function startEdit() { setEditingMessage(message.id); }
  function cancelEdit() { if (editing) setEditingMessage(null); }

  const author = usersById[message.user_id];
  const isMine = me?.id === message.user_id;
  const isPending = (message as any).__pending === true;
  const canDelete = !isPending && (isMine || permissions.has('message.delete.any') || permissions.has('workspace.admin'));

  async function doDelete() {
    try {
      await api(`/api/messages/${message.id}`, { method: 'DELETE' });
      setConfirmingDelete(false);
    } catch (e: any) {
      if (e.payload?.error === 'legal_hold') toast('error', 'Cannot delete: message under legal hold.');
      else toast('error', e.payload?.error || 'Delete failed');
      setConfirmingDelete(false);
    }
  }

  async function saveEdit() {
    const body = editEditorRef.current?.getMarkdown() ?? '';
    if (!body.trim()) return;
    try {
      // E2EE channels: encrypt the edited body the same way we encrypt sends.
      let payloadBody = body;
      let metadata: Record<string, unknown> | undefined;
      if (channelIsE2EE && me) {
        const enc = await encryptForChannel(message.channel_id, me.id, body);
        payloadBody = enc.ciphertext;
        metadata = { enc_v: enc.key_version };
      }
      const updated = await api<Message>(`/api/messages/${message.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ body: payloadBody, ...(metadata ? { metadata } : {}) })
      });
      // Replace stored ciphertext with the plaintext we just edited so the row re-renders without re-fetching.
      const localCopy: Message = channelIsE2EE ? { ...updated, body } : updated;
      upsertMessage(localCopy);
      setEditingMessage(null);
    } catch (e: any) { toast('error', e.payload?.error || 'Edit failed'); }
  }

  async function togglePin() {
    const before = isPinned;
    applyPin(message.channel_id, message.id, before ? 'remove' : 'add');
    try {
      if (before) {
        await api(`/api/messages/${message.id}/pin`, { method: 'DELETE' });
      } else {
        await api(`/api/messages/${message.id}/pin`, { method: 'POST' });
      }
    } catch (e: any) {
      applyPin(message.channel_id, message.id, before ? 'add' : 'remove');
      toast('error', e.payload?.error || 'Pin failed');
    }
  }

  async function toggleSave() {
    const before = isSaved;
    applySave(message.id, before ? 'remove' : 'add');
    try {
      if (before) {
        await api(`/api/messages/${message.id}/save`, { method: 'DELETE' });
      } else {
        await api(`/api/messages/${message.id}/save`, { method: 'POST' });
        toast('success', 'Saved for later.');
      }
    } catch (e: any) {
      applySave(message.id, before ? 'add' : 'remove');
      toast('error', e.payload?.error || 'Save failed');
    }
  }

  async function copyLink() {
    const url = `${window.location.origin}/#c/${message.channel_id}/m/${message.id}`;
    try {
      await navigator.clipboard.writeText(url);
      toast('success', 'Link copied to clipboard.');
    } catch {
      // Fallback for older browsers / non-secure contexts
      window.prompt('Copy this link:', url);
    }
  }

  async function react(emoji: string) {
    if (!me) return;
    const existing = (message.reactions ?? []).find(r => r.emoji === emoji);
    const own = !!existing?.user_ids.includes(me.id);
    // Optimistic
    applyReaction(message.channel_id, message.id, emoji, me.id, own ? 'remove' : 'add');
    try {
      if (own) {
        await api(`/api/messages/${message.id}/reactions/${encodeURIComponent(emoji)}`, { method: 'DELETE' });
      } else {
        await api(`/api/messages/${message.id}/reactions`, {
          method: 'POST', body: JSON.stringify({ emoji })
        });
      }
    } catch (e: any) {
      applyReaction(message.channel_id, message.id, emoji, me.id, own ? 'add' : 'remove');
      toast('error', e.payload?.error || 'Reaction failed');
    }
  }

  const time = new Date(message.created_at);
  const timeStr = time.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const fullTime = time.toLocaleString();
  const displayName = author?.display_name ?? 'Unknown';
  const initial = displayName[0]?.toUpperCase() ?? '?';

  return (
    <div
      id={`msg-${message.id}`}
      className={`group flex gap-3 px-2 py-1 hover:bg-sj-panel/50 focus-within:bg-sj-panel/50 rounded relative animate-slideIn transition-shadow ${
        isPending ? 'opacity-60' : ''
      } ${
        highlightedMessageId === message.id ? 'ring-2 ring-sj-crimson bg-sj-crimson/10' : ''
      }`}
    >
      {isPinned && (
        <span className="absolute top-0.5 left-0.5 text-amber-400" data-tip="Pinned in this channel" data-tip-side="bottom">
          <Pin size={10} />
        </span>
      )}
      <div className="w-9 shrink-0">
        {showHeader ? (
          <button
            type="button"
            onClick={() => setProfileUser(message.user_id)}
            data-tip={`View profile of ${displayName}`}
            data-tip-side="bottom"
            className="relative mt-0.5 block hover:opacity-90 transition-opacity"
          >
            <Avatar user={author} fallbackId={message.user_id} fallbackInitial={initial} size={36} />
            <span className="absolute -bottom-0.5 -right-0.5">
              <PresenceDot presence={effectivePresence(author, presence[message.user_id])} ringColor="#15151a" />
            </span>
          </button>
        ) : (
          <span className="hidden group-hover:inline-block group-focus-within:inline-block text-[10px] font-mono text-sj-dim mt-1 ml-0.5">
            {timeStr}
          </span>
        )}
      </div>
      <div className="flex-1 min-w-0">
        {showHeader && (
          <div className="flex items-baseline gap-2 flex-wrap">
            <span className="font-semibold text-sm text-sj-text">{displayName}</span>
            {(() => {
              const label = statusLabel(author);
              return label ? <span className="text-xs text-sj-muted truncate max-w-[260px]" title={label}>{label}</span> : null;
            })()}
            <time className="text-xs text-sj-dim" title={fullTime}>{timeStr}</time>
            {message.classification && (
              <ClassificationChip classification={message.classification} size="sm" withDot={false} />
            )}
            {message.legal_hold && (
              <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-sj-warn">
                <Lock size={10} /> Legal hold
              </span>
            )}
          </div>
        )}
        {editing ? (
          <div className="flex gap-2 mt-1">
            <div
              className="flex-1 px-2 py-1.5 bg-sj-panel2 border border-sj-border rounded focus-within:border-sj-crimson"
              onKeyDownCapture={e => { if (e.key === 'Escape') { e.preventDefault(); cancelEdit(); } }}
            >
              <RichEditor
                ref={editEditorRef}
                initialMarkdown={message.body}
                autoFocus
                onSubmit={saveEdit}
              />
            </div>
            <div className="flex flex-col gap-1">
              <button onClick={saveEdit} className="px-2 py-1 text-xs bg-sj-crimson hover:bg-sj-crimson_d text-white rounded">Save</button>
              <button onClick={cancelEdit} className="px-2 py-1 text-xs text-sj-muted hover:text-sj-text">Cancel</button>
            </div>
          </div>
        ) : (
          <>
            {message.body && (message.body_html ? (
              <div className="msg-body text-sm text-sj-text leading-relaxed"
                dangerouslySetInnerHTML={{ __html: message.body_html }} />
            ) : (
              <div className="msg-body text-sm text-sj-text leading-relaxed whitespace-pre-wrap break-words">
                {message.body}
              </div>
            ))}
            {message.files && <MessageAttachments files={message.files} channelId={message.channel_id} />}
            <MessageReactions message={message} />
            {(message.reply_count ?? 0) > 0 && !message.parent_id && (
              <button
                onClick={() => setActiveThread(message)}
                className="mt-1 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border border-sj-border bg-sj-panel2 hover:bg-sj-panel3 text-[12px] text-sj-muted hover:text-sj-text"
              >
                <MessageSquare size={11} />
                <span className="font-medium text-sj-text">{message.reply_count}</span>
                <span>{message.reply_count === 1 ? 'reply' : 'replies'}</span>
                {message.last_reply_at && (
                  <span className="text-sj-dim">· last {timeAgo(message.last_reply_at)}</span>
                )}
              </button>
            )}
          </>
        )}
        {message.edited_at && !editing && <span className="text-[10px] text-sj-dim ml-1">(edited)</span>}
        {isPending && <span className="text-[10px] text-sj-dim ml-1 italic">sending…</span>}
      </div>

      {/* Hover/focus actions */}
      {!isPending && (
        <div className="absolute top-0 right-3 hidden group-hover:flex group-focus-within:flex items-center gap-0.5 bg-sj-panel2 border border-sj-border_l rounded-md p-0.5 -translate-y-1/2 shadow-pop">
          <div className="relative">
            <button
              onClick={() => setReactPickerOpen(o => !o)}
              data-tip="React" data-tip-side="bottom"
              className="p-1.5 hover:bg-sj-panel3 rounded text-sj-muted hover:text-sj-text"
            >
              <Smile size={14} />
            </button>
            <EmojiPicker
              open={reactPickerOpen}
              onClose={() => setReactPickerOpen(false)}
              onPick={(e) => { setReactPickerOpen(false); react(e); }}
            />
          </div>
          <button onClick={() => setActiveThread(message)}
            data-tip="Reply in thread" data-tip-side="bottom"
            className="p-1.5 hover:bg-sj-panel3 rounded text-sj-muted hover:text-sj-text">
            <MessageSquare size={14} />
          </button>
          <button onClick={togglePin}
            data-tip={isPinned ? 'Unpin from channel' : 'Pin to channel'} data-tip-side="bottom"
            className={`p-1.5 hover:bg-sj-panel3 rounded ${isPinned ? 'text-amber-400' : 'text-sj-muted hover:text-sj-text'}`}>
            {isPinned ? <PinOff size={14} /> : <Pin size={14} />}
          </button>
          <button onClick={toggleSave}
            data-tip={isSaved ? 'Remove from saved' : 'Save for later'} data-tip-side="bottom"
            className={`p-1.5 hover:bg-sj-panel3 rounded ${isSaved ? 'text-sj-crimson' : 'text-sj-muted hover:text-sj-text'}`}>
            {isSaved ? <BookmarkCheck size={14} /> : <Bookmark size={14} />}
          </button>
          <button onClick={copyLink}
            data-tip="Copy link to message" data-tip-side="bottom"
            className="p-1.5 hover:bg-sj-panel3 rounded text-sj-muted hover:text-sj-text">
            <LinkIcon size={14} />
          </button>
          {isMine && !editing && (
            <button onClick={startEdit}
              data-tip="Edit message" data-tip-side="bottom"
              className="p-1.5 hover:bg-sj-panel3 rounded text-sj-muted hover:text-sj-text">
              <Edit2 size={14} />
            </button>
          )}
          {canDelete && (
            confirmingDelete ? (
              <>
                <button onClick={doDelete}
                  className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wide bg-sj-crimson hover:bg-sj-crimson_d text-white rounded">
                  Confirm
                </button>
                <button onClick={() => setConfirmingDelete(false)}
                  className="px-1.5 py-0.5 text-xs text-sj-muted hover:text-sj-text">Cancel</button>
              </>
            ) : (
              <button onClick={() => setConfirmingDelete(true)}
                data-tip="Delete" data-tip-side="bottom"
                className="p-1.5 hover:bg-sj-panel3 rounded text-sj-crimson">
                <Trash2 size={14} />
              </button>
            )
          )}
        </div>
      )}
    </div>
  );
}
