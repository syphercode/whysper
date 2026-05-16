import { useEffect, useState } from 'react';
import { useStore, Message } from '../lib/store';
import { api } from '../lib/api';
import { getSocket } from '../lib/socket';
import { MessageRow } from './MessageRow';
import { MessageComposer } from './MessageComposer';

export function ThreadPanel() {
  const parent = useStore(s => s.activeThreadParent);
  const [replies, setReplies] = useState<Message[]>([]);

  useEffect(() => {
    if (!parent) return;
    let cancelled = false;
    api<{ messages: Message[] }>(
      `/api/channels/${parent.channel_id}/messages?parent_id=${parent.id}&limit=200`
    ).then(r => {
      if (!cancelled) setReplies(r.messages);
    });

    const socket = getSocket();
    const onNew = (msg: Message) => {
      if (msg.parent_id !== parent.id) return;
      setReplies(prev => (prev.some(m => m.id === msg.id) ? prev : [...prev, msg]));
    };
    const onUpdated = (msg: Message) => {
      if (msg.parent_id !== parent.id) return;
      setReplies(prev => {
        const idx = prev.findIndex(m => m.id === msg.id);
        if (idx === -1) return prev;
        const next = [...prev];
        next[idx] = msg;
        return next;
      });
    };
    socket.on('message:new', onNew);
    socket.on('message:updated', onUpdated);

    return () => {
      cancelled = true;
      socket.off('message:new', onNew);
      socket.off('message:updated', onUpdated);
    };
  }, [parent?.id, parent?.channel_id]);

  if (!parent) return null;

  return (
    <>
      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-1">
        <MessageRow message={parent} showHeader={true} />
        {replies.length > 0 && (
          <div className="text-[10px] font-mono uppercase tracking-wider text-sj-dim mt-3 mb-1">
            {replies.length} {replies.length === 1 ? 'reply' : 'replies'}
          </div>
        )}
        {replies.map((m, i) => (
          <MessageRow key={m.id} message={m}
            showHeader={!replies[i - 1] || replies[i - 1].user_id !== m.user_id} />
        ))}
      </div>
      <MessageComposer channelId={parent.channel_id} parentId={parent.id} />
    </>
  );
}
