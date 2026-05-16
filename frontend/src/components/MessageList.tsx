import { useEffect, useRef } from 'react';
import { useStore, Message } from '../lib/store';
import { MessageRow } from './MessageRow';
import { SystemMarker } from './SystemMarker';
import { EmptyState } from './ui/EmptyState';
import { MessageSquare } from 'lucide-react';

function isSameDay(a: Date, b: Date) {
  return a.getFullYear() === b.getFullYear()
    && a.getMonth() === b.getMonth()
    && a.getDate() === b.getDate();
}
function formatDayLabel(d: Date): string {
  const now = new Date();
  if (isSameDay(d, now)) return 'Today';
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (isSameDay(d, yesterday)) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
}

export function MessageList({ channelId }: { channelId: string }) {
  const messages = useStore(s => s.messagesByChannel[channelId] ?? []);
  const typing = useStore(s => s.typing[channelId] ?? []);
  const containerRef = useRef<HTMLDivElement>(null);

  // Auto-scroll to bottom when new messages arrive (if user is near bottom)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 200;
    if (nearBottom) el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  // Build render list with day separators + author grouping (5 min).
  // System messages (e.g. "encryption enabled" markers) don't participate in
  // author grouping — they always force a fresh header on the next real message.
  type Item = { kind: 'day'; label: string; key: string } | { kind: 'msg'; msg: Message; showHeader: boolean; key: string };
  const items: Item[] = [];
  let prev: Message | undefined;          // last *day-bucketing* message
  let prevAuthor: Message | undefined;    // last *non-system* message, for author grouping
  for (const m of messages) {
    const created = new Date(m.created_at);
    if (!prev || !isSameDay(new Date(prev.created_at), created)) {
      items.push({ kind: 'day', label: formatDayLabel(created), key: `day-${created.toDateString()}` });
    }
    const sameAuthorRecent =
      !m.is_system &&
      prevAuthor &&
      prevAuthor.user_id === m.user_id &&
      isSameDay(new Date(prevAuthor.created_at), created) &&
      (created.getTime() - new Date(prevAuthor.created_at).getTime()) <= 5 * 60 * 1000;
    items.push({ kind: 'msg', msg: m, showHeader: !sameAuthorRecent, key: m.id });
    prev = m;
    if (!m.is_system) prevAuthor = m;
  }

  return (
    <div ref={containerRef} className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
      {messages.length === 0 ? (
        <EmptyState
          icon={<MessageSquare size={18} />}
          title="No messages yet"
          description="Be the first to say something. Markdown, @mentions, and code blocks are supported."
        />
      ) : (
        items.map(it => {
          if (it.kind === 'day') {
            return (
              <div key={it.key} className="flex items-center gap-3 my-3" role="separator">
                <div className="flex-1 h-px bg-sj-border" />
                <span className="text-[11px] font-semibold text-sj-muted tracking-wide px-2 py-0.5 bg-sj-panel rounded-full border border-sj-border">
                  {it.label}
                </span>
                <div className="flex-1 h-px bg-sj-border" />
              </div>
            );
          }
          if (it.msg.is_system) {
            return <SystemMarker key={it.key} message={it.msg} />;
          }
          return <MessageRow key={it.key} message={it.msg} showHeader={it.showHeader} />;
        })
      )}
      {typing.length > 0 && (
        <div className="text-xs text-sj-muted italic px-2 pt-1 flex items-center gap-1.5 animate-fadeIn">
          <span className="inline-flex gap-0.5">
            <span className="w-1 h-1 rounded-full bg-sj-muted animate-pulseDot" />
            <span className="w-1 h-1 rounded-full bg-sj-muted animate-pulseDot" style={{ animationDelay: '160ms' }} />
            <span className="w-1 h-1 rounded-full bg-sj-muted animate-pulseDot" style={{ animationDelay: '320ms' }} />
          </span>
          {typing.map(t => t.display_name).join(', ')} {typing.length === 1 ? 'is' : 'are'} typing…
        </div>
      )}
    </div>
  );
}
