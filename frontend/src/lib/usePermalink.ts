// Hash-based permalinks: #c/<channelId>/m/<messageId>
// When such a hash is present (on initial load or hashchange), switch to the
// referenced channel and, once the message is in the store, scroll to and
// briefly highlight it. If the message isn't in the loaded set, fetch it via
// GET /api/messages/:id and append it so the user sees what was linked.

import { useEffect, useRef } from 'react';
import { useStore, Message } from './store';
import { api } from './api';
import { decryptFromChannel } from './e2ee';

const HASH_RE = /^#\/?c\/([0-9a-f-]{36})\/m\/([0-9a-f-]{36})\/?$/i;

function parseHash(): { channelId: string; messageId: string } | null {
  const m = HASH_RE.exec(window.location.hash);
  if (!m) return null;
  return { channelId: m[1], messageId: m[2] };
}

export function usePermalink() {
  const setActiveChannel = useStore(s => s.setActiveChannel);
  const setHighlightedMessage = useStore(s => s.setHighlightedMessage);
  const appendMessage = useStore(s => s.appendMessage);
  const targetRef = useRef<{ channelId: string; messageId: string } | null>(null);

  // Parse on mount + on hashchange
  useEffect(() => {
    function pick() {
      const p = parseHash();
      if (!p) return;
      targetRef.current = p;
      setActiveChannel(p.channelId);
    }
    pick();
    window.addEventListener('hashchange', pick);
    return () => window.removeEventListener('hashchange', pick);
  }, [setActiveChannel]);

  // Whenever the message-by-channel set for the target channel changes, try to highlight.
  // We poll the store reactively.
  const messagesByChannel = useStore(s => s.messagesByChannel);
  const me = useStore(s => s.user);
  const channels = useStore(s => s.channels);
  useEffect(() => {
    const target = targetRef.current;
    if (!target || !me) return;

    const channelMsgs = messagesByChannel[target.channelId];
    if (!channelMsgs) return; // channel hasn't loaded yet

    const found = channelMsgs.find(m => m.id === target.messageId);
    if (found) {
      const id = target.messageId;
      setHighlightedMessage(id);
      // Defer scroll a tick so the row exists in the DOM.
      setTimeout(() => {
        document.getElementById(`msg-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 30);
      setTimeout(() => setHighlightedMessage(null), 2400);
      targetRef.current = null;
      // Clean up the hash so a refresh doesn't re-jump
      history.replaceState(null, '', window.location.pathname + window.location.search);
      return;
    }

    // Not in the loaded set — fetch it once and append.
    api<Message>(`/api/messages/${target.messageId}`)
      .then(async raw => {
        const ch = channels.find(c => c.id === raw.channel_id);
        let body = raw.body;
        if (ch?.e2ee_enabled && body && !raw.is_system) {
          const encV = Number((raw.metadata as any)?.enc_v ?? 1);
          const plain = await decryptFromChannel(raw.channel_id, me.id, body, encV);
          body = plain ?? '[unable to decrypt]';
        }
        appendMessage({ ...raw, body });
        // The next render will re-enter this effect and highlight it.
      })
      .catch(() => {
        targetRef.current = null;
      });
  }, [messagesByChannel, channels, me, setHighlightedMessage, appendMessage]);
}
