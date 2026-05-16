import { forwardRef, useEffect, useImperativeHandle, useState } from 'react';
import type { SuggestionProps } from '@tiptap/suggestion';

export interface MentionListRef {
  onKeyDown(e: KeyboardEvent): boolean;
}

interface Item { id: string; label: string; }

export const MentionList = forwardRef<MentionListRef, SuggestionProps<Item>>(function MentionList(props, ref) {
  const [selectedIndex, setSelectedIndex] = useState(0);
  useEffect(() => setSelectedIndex(0), [props.items]);

  function selectItem(index: number) {
    const item = props.items[index];
    if (item) props.command(item);
  }
  function up() { setSelectedIndex((selectedIndex + props.items.length - 1) % props.items.length); }
  function down() { setSelectedIndex((selectedIndex + 1) % props.items.length); }

  useImperativeHandle(ref, () => ({
    onKeyDown(e: KeyboardEvent) {
      if (props.items.length === 0) return false;
      if (e.key === 'ArrowUp') { up(); return true; }
      if (e.key === 'ArrowDown') { down(); return true; }
      if (e.key === 'Enter' || e.key === 'Tab') { selectItem(selectedIndex); return true; }
      return false;
    }
  }));

  if (props.items.length === 0) {
    return (
      <div className="bg-sj-panel border border-sj-border rounded-md shadow-pop px-3 py-2 text-xs text-sj-muted">
        No matching people.
      </div>
    );
  }

  return (
    <div className="bg-sj-panel border border-sj-border rounded-md shadow-pop overflow-hidden min-w-[220px] max-h-64 overflow-y-auto">
      {props.items.map((it, i) => (
        <button
          key={it.id}
          type="button"
          onMouseEnter={() => setSelectedIndex(i)}
          onClick={() => selectItem(i)}
          className={`w-full flex items-center gap-2 px-3 py-1.5 text-left text-sm ${
            i === selectedIndex ? 'bg-sj-panel2 text-sj-text' : 'text-sj-muted hover:bg-sj-panel2'
          }`}
        >
          <span className="font-mono text-sj-crimson text-xs">@{it.id}</span>
          <span className="truncate">{it.label}</span>
        </button>
      ))}
    </div>
  );
});
