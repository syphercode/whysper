import { useEffect, useRef, useState } from 'react';
import { useStore, Message } from '../lib/store';
import { api } from '../lib/api';
import { EmojiPicker } from './composer/EmojiPicker';
import { SmilePlus } from 'lucide-react';

interface Props { message: Message; }

export function MessageReactions({ message }: Props) {
  const me = useStore(s => s.user);
  const usersById = useStore(s => s.usersById);
  const applyReaction = useStore(s => s.applyReaction);
  const toast = useStore(s => s.toast);
  const [pickerOpen, setPickerOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement>(null);

  const reactions = message.reactions ?? [];

  async function toggle(emoji: string) {
    if (!me) return;
    const existing = reactions.find(r => r.emoji === emoji);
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
      // Roll back
      applyReaction(message.channel_id, message.id, emoji, me.id, own ? 'add' : 'remove');
      toast('error', e.payload?.error || 'Reaction failed');
    }
  }

  function chipTooltip(r: { emoji: string; user_ids: string[] }) {
    const names = r.user_ids.slice(0, 6).map(id => usersById[id]?.display_name || '…').filter(Boolean);
    const more = r.user_ids.length - names.length;
    let text = names.join(', ');
    if (more > 0) text += ` and ${more} other${more === 1 ? '' : 's'}`;
    return `${text} reacted with ${r.emoji}`;
  }

  if (reactions.length === 0) return null;

  return (
    <div ref={anchorRef} className="mt-1 flex flex-wrap items-center gap-1 relative">
      {reactions.map(r => {
        const own = !!me && r.user_ids.includes(me.id);
        return (
          <button
            key={r.emoji}
            onClick={() => toggle(r.emoji)}
            data-tip={chipTooltip(r)}
            data-tip-side="bottom"
            aria-pressed={own}
            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full border text-[12px] transition-colors ${
              own
                ? 'border-sj-crimson bg-sj-crimson/15 text-sj-text'
                : 'border-sj-border bg-sj-panel2 text-sj-muted hover:text-sj-text hover:bg-sj-panel3'
            }`}
          >
            <span className="leading-none">{r.emoji}</span>
            <span className="tabular-nums">{r.count}</span>
          </button>
        );
      })}
      <button
        onClick={() => setPickerOpen(o => !o)}
        data-tip="Add reaction"
        className="inline-flex items-center justify-center w-6 h-6 rounded-full border border-dashed border-sj-border text-sj-muted hover:text-sj-text hover:border-sj-border_l"
      >
        <SmilePlus size={12} />
      </button>
      {pickerOpen && <PickerWrapper onPick={(e) => { setPickerOpen(false); toggle(e); }} onClose={() => setPickerOpen(false)} />}
    </div>
  );
}

function PickerWrapper({ onPick, onClose }: { onPick: (e: string) => void; onClose: () => void }) {
  // EmojiPicker positions itself bottom-right relative to its parent (absolute).
  // Wrap so it anchors to the chip strip.
  return (
    <div className="absolute z-30">
      <EmojiPicker open={true} onPick={onPick} onClose={onClose} />
    </div>
  );
}
