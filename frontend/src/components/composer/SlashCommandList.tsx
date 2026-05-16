import { forwardRef, useEffect, useImperativeHandle, useState } from 'react';
import type { SuggestionProps } from '@tiptap/suggestion';
import type { SlashCommand } from '../../lib/slashCommands';
import { Terminal } from 'lucide-react';

export interface SlashCommandListRef {
  onKeyDown(e: KeyboardEvent): boolean;
}

interface Item { name: string; description: string; hint?: string; }

// Props from Suggestion: items, command, etc.
export const SlashCommandList = forwardRef<SlashCommandListRef, SuggestionProps<SlashCommand>>(
  function SlashCommandList(props, ref) {
    const [selected, setSelected] = useState(0);
    useEffect(() => setSelected(0), [props.items]);

    function pick(idx: number) {
      const it = props.items[idx];
      if (it) props.command(it);
    }

    useImperativeHandle(ref, () => ({
      onKeyDown(e: KeyboardEvent) {
        if (props.items.length === 0) return false;
        if (e.key === 'ArrowUp')   { setSelected((selected + props.items.length - 1) % props.items.length); return true; }
        if (e.key === 'ArrowDown') { setSelected((selected + 1) % props.items.length); return true; }
        if (e.key === 'Enter' || e.key === 'Tab') { pick(selected); return true; }
        return false;
      }
    }));

    if (props.items.length === 0) {
      return (
        <div className="bg-sj-panel border border-sj-border rounded-md shadow-pop px-3 py-2 text-xs text-sj-muted">
          No commands matching.
        </div>
      );
    }

    return (
      <div className="bg-sj-panel border border-sj-border rounded-md shadow-pop overflow-hidden min-w-[280px] max-h-72 overflow-y-auto">
        <div className="px-3 py-1.5 text-[10px] uppercase tracking-wide text-sj-dim border-b border-sj-border flex items-center gap-1.5">
          <Terminal size={11} /> Slash commands
        </div>
        {(props.items as unknown as Item[]).map((it, i) => (
          <button
            key={it.name}
            type="button"
            onMouseEnter={() => setSelected(i)}
            onClick={() => pick(i)}
            className={`w-full flex items-baseline gap-2 px-3 py-1.5 text-left text-sm ${
              i === selected ? 'bg-sj-panel2 text-sj-text' : 'text-sj-muted hover:bg-sj-panel2'
            }`}
          >
            <span className="font-mono text-sj-crimson">/{it.name}</span>
            {it.hint && <span className="font-mono text-[11px] text-sj-dim">{it.hint}</span>}
            <span className="ml-auto text-[11px] text-sj-dim text-right truncate max-w-[160px]">{it.description}</span>
          </button>
        ))}
      </div>
    );
  }
);
