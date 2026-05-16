import { useEffect, useRef, useState } from 'react';
import { useStore, RightPanel as RightPanelKind } from '../lib/store';
import { useMedia } from '../lib/useMedia';
import { ThreadPanel } from './ThreadPanel';
import { AISidebar } from './AISidebar';
import { AdminPanel } from './AdminPanel';
import { HuddlePanel } from './HuddlePanel';
import { SettingsPanel } from './SettingsPanel';
import { FilesPanel } from './FilesPanel';
import { ChannelDetailsPanel } from './ChannelDetailsPanel';
import { PinnedPanel } from './PinnedPanel';
import { SavedPanel } from './SavedPanel';
import { MeetingDetailPanel } from './MeetingDetailPanel';
import { X } from 'lucide-react';

const TITLES: Record<RightPanelKind, string> = {
  none: '',
  thread: 'Thread',
  ai: 'AI Assistant',
  admin: 'Admin & Compliance',
  huddle: 'Huddle',
  settings: 'Settings',
  files: 'Files',
  channel_details: 'Channel details',
  pinned: 'Pinned',
  saved: 'Saved',
  meeting: 'Meeting details'
};

const STORAGE_KEY = 'sc_right_panel_width';
const MIN_WIDTH = 320;
const MAX_WIDTH = 720;
const DEFAULT_WIDTH = 400;

function clampWidth(w: number) {
  return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, w));
}

export function RightPanel() {
  const rightPanel = useStore(s => s.rightPanel);
  const setRightPanel = useStore(s => s.setRightPanel);

  const [width, setWidth] = useState<number>(() => {
    const stored = Number(localStorage.getItem(STORAGE_KEY));
    return Number.isFinite(stored) && stored > 0 ? clampWidth(stored) : DEFAULT_WIDTH;
  });
  const draggingRef = useRef(false);
  const asideRef = useRef<HTMLElement>(null);

  // Persist width when it settles
  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, String(width));
  }, [width]);

  // Close panel on Escape
  useEffect(() => {
    if (rightPanel === 'none') return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape' && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLTextAreaElement)) {
        setRightPanel('none');
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [rightPanel, setRightPanel]);

  function onPointerDown(e: React.PointerEvent) {
    draggingRef.current = true;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    document.body.style.cursor = 'col-resize';
  }
  function onPointerMove(e: React.PointerEvent) {
    if (!draggingRef.current || !asideRef.current) return;
    const rect = asideRef.current.getBoundingClientRect();
    // Aside is right-anchored: width = right edge minus pointer x
    const next = clampWidth(rect.right - e.clientX);
    setWidth(next);
  }
  function onPointerUp(e: React.PointerEvent) {
    draggingRef.current = false;
    try { (e.target as HTMLElement).releasePointerCapture(e.pointerId); } catch {}
    document.body.style.cursor = '';
  }

  const isWide = useMedia('(min-width: 768px)');
  if (rightPanel === 'none') return null;

  const positioning = isWide
    ? 'relative shrink-0'
    : 'fixed inset-0 z-30';

  return (
    <aside
      ref={asideRef}
      style={isWide ? { width } : undefined}
      className={`${positioning} border-l border-sj-border bg-sj-panel flex flex-col overflow-hidden animate-fadeIn`}
    >
      {/* Resize handle — only on wide screens */}
      {isWide && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize panel"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          className="absolute top-0 left-0 h-full w-1 cursor-col-resize hover:bg-sj-crimson/40 active:bg-sj-crimson/60 transition-colors z-10"
        />
      )}
      <header className="h-12 px-3 flex items-center justify-between border-b border-sj-border shrink-0">
        <span className="font-display font-semibold text-sm">{TITLES[rightPanel]}</span>
        <button
          onClick={() => setRightPanel('none')}
          data-tip="Close (Esc)"
          className="p-1.5 text-sj-muted hover:text-sj-text hover:bg-sj-panel2 rounded"
          aria-label="Close panel"
        >
          <X size={15} />
        </button>
      </header>
      <div className="flex-1 overflow-hidden flex flex-col">
        {rightPanel === 'thread' && <ThreadPanel />}
        {rightPanel === 'ai' && <AISidebar />}
        {rightPanel === 'admin' && <AdminPanel />}
        {rightPanel === 'huddle' && <HuddlePanel />}
        {rightPanel === 'settings' && <SettingsPanel />}
        {rightPanel === 'files' && <FilesPanel />}
        {rightPanel === 'channel_details' && <ChannelDetailsPanel />}
        {rightPanel === 'pinned' && <PinnedPanel />}
        {rightPanel === 'saved' && <SavedPanel />}
        {rightPanel === 'meeting' && <MeetingDetailPanel />}
      </div>
    </aside>
  );
}
