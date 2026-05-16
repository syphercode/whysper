import { Message } from '../lib/store';
import { Lock } from 'lucide-react';

interface Props { message: Message; }

/**
 * Renders an `is_system` message as a centered divider between rows.
 * Type comes from message.metadata.type; falls back to the body text.
 */
export function SystemMarker({ message }: Props) {
  const md: any = message.metadata ?? {};
  const t = new Date(message.created_at);
  const time = t.toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

  if (md.type === 'encryption_enabled') {
    const who = md.actor_name ?? 'A member';
    return (
      <div className="my-4 flex items-center gap-3" role="separator">
        <div className="flex-1 h-px bg-cyan-700/50" />
        <div className="px-3 py-1.5 rounded-full border border-cyan-700/50 bg-cyan-950/40 text-cyan-200 text-[11px] font-medium inline-flex items-center gap-2">
          <Lock size={11} />
          <span>{who} enabled end-to-end encryption</span>
          <span className="text-cyan-400/70 font-mono">· {time}</span>
        </div>
        <div className="flex-1 h-px bg-cyan-700/50" />
      </div>
    );
  }

  if (md.type === 'channel_rekeyed') {
    const who = md.actor_name ?? 'A member';
    return (
      <div className="my-4 flex items-center gap-3" role="separator">
        <div className="flex-1 h-px bg-cyan-700/40" />
        <div className="px-3 py-1.5 rounded-full border border-cyan-700/40 bg-cyan-950/30 text-cyan-200 text-[11px] font-medium inline-flex items-center gap-2">
          <Lock size={11} />
          <span>{who} re-keyed the channel — removed members no longer receive new messages</span>
          <span className="text-cyan-400/70 font-mono">· {time}</span>
        </div>
        <div className="flex-1 h-px bg-cyan-700/40" />
      </div>
    );
  }

  // Generic fallback for any other system message
  return (
    <div className="my-3 flex items-center gap-3" role="separator">
      <div className="flex-1 h-px bg-sj-border" />
      <span className="text-[11px] text-sj-muted">{message.body || 'System'}</span>
      <div className="flex-1 h-px bg-sj-border" />
    </div>
  );
}
