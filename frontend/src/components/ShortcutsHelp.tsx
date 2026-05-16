import { useEffect, useState } from 'react';
import { X, Keyboard } from 'lucide-react';
import { Kbd } from './ui/Kbd';

interface Shortcut { keys: React.ReactNode; label: string; }

const GROUPS: { name: string; items: Shortcut[] }[] = [
  {
    name: 'Navigation',
    items: [
      { keys: <Kbd>⌘K</Kbd>, label: 'Open search / jump to channel' },
      { keys: <><Kbd>Alt</Kbd> <Kbd>↑</Kbd> / <Kbd>↓</Kbd></>, label: 'Previous / next channel' },
      { keys: <Kbd>Esc</Kbd>, label: 'Close panel or dialog' }
    ]
  },
  {
    name: 'Messages',
    items: [
      { keys: <Kbd>↵</Kbd>, label: 'Send message' },
      { keys: <><Kbd>⇧</Kbd> <Kbd>↵</Kbd></>, label: 'New line in message' },
      { keys: <Kbd>↑</Kbd>, label: 'Edit your last message (when composer is empty)' }
    ]
  },
  {
    name: 'Help',
    items: [
      { keys: <><Kbd>⌘</Kbd> <Kbd>/</Kbd></>, label: 'Show this help' }
    ]
  }
];

export function ShortcutsHelp() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === '/') {
        e.preventDefault();
        setOpen(o => !o);
      } else if (e.key === 'Escape' && open) {
        setOpen(false);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm animate-fadeIn"
      onClick={() => setOpen(false)}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard shortcuts"
        className="w-full max-w-md bg-sj-panel border border-sj-border rounded-lg shadow-pop"
        onClick={e => e.stopPropagation()}
      >
        <header className="h-12 px-4 flex items-center justify-between border-b border-sj-border">
          <span className="font-display font-semibold text-sm inline-flex items-center gap-2">
            <Keyboard size={14} /> Keyboard shortcuts
          </span>
          <button onClick={() => setOpen(false)} className="p-1 text-sj-muted hover:text-sj-text" aria-label="Close">
            <X size={14} />
          </button>
        </header>
        <div className="p-4 space-y-5 max-h-[70vh] overflow-y-auto">
          {GROUPS.map(group => (
            <section key={group.name}>
              <h3 className="section-heading mb-2">{group.name}</h3>
              <ul className="space-y-1.5">
                {group.items.map((it, i) => (
                  <li key={i} className="flex items-center justify-between gap-3 text-sm">
                    <span className="text-sj-text">{it.label}</span>
                    <span className="flex items-center gap-1 shrink-0">{it.keys}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
