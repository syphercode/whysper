import { useStore } from '../lib/store';
import { Search, Shield, Bot, Settings, Menu, MessageSquare, Calendar } from 'lucide-react';
import { Kbd } from './ui/Kbd';
import { UserMenu } from './UserMenu';
import { InstallAppButton } from './InstallAppButton';

export function TopBar() {
  const workspace = useStore(s => s.workspace);
  const permissions = useStore(s => s.permissions);
  const setRightPanel = useStore(s => s.setRightPanel);
  const rightPanel = useStore(s => s.rightPanel);
  const sidebarOpen = useStore(s => s.sidebarOpen);
  const setSidebarOpen = useStore(s => s.setSidebarOpen);
  const mainView = useStore(s => s.mainView);
  const setMainView = useStore(s => s.setMainView);

  function openSearch() {
    window.dispatchEvent(new CustomEvent('sc:open-search'));
  }

  const isAdmin = permissions.has('workspace.admin') || permissions.has('audit.view');

  function PanelToggle({ panel, icon, label }: { panel: 'ai' | 'admin' | 'settings'; icon: React.ReactNode; label: string }) {
    const active = rightPanel === panel;
    return (
      <button
        onClick={() => setRightPanel(active ? 'none' : panel)}
        data-tip={label} data-tip-side="bottom"
        aria-pressed={active}
        className={`p-2 rounded transition-colors ${active ? 'bg-sj-crimson text-white' : 'text-sj-muted hover:bg-sj-panel2 hover:text-sj-text'}`}
      >
        {icon}
      </button>
    );
  }

  return (
    <header className="h-12 border-b border-sj-border bg-sj-panel flex items-center px-3 gap-2 shrink-0">
      <button
        onClick={() => setSidebarOpen(!sidebarOpen)}
        data-tip="Channels" data-tip-side="bottom"
        className="md:hidden p-2 text-sj-muted hover:text-sj-text hover:bg-sj-panel2 rounded"
        aria-label="Toggle channel sidebar"
      >
        <Menu size={16} />
      </button>
      <div className="hidden md:flex items-center gap-2 w-64 min-w-0">
        <div className="w-8 h-8 rounded-md bg-sj-crimson flex items-center justify-center font-display font-bold text-base shadow-sm">
          {workspace?.display_name?.[0] ?? 'S'}
        </div>
        <div className="flex flex-col leading-tight min-w-0">
          <span className="font-display font-semibold text-sm truncate">{workspace?.display_name}</span>
          <span className="text-[10px] text-sj-dim font-medium uppercase tracking-wide">Whysper</span>
        </div>
      </div>

      <button
        onClick={openSearch}
        className="flex-1 max-w-md mx-auto flex items-center gap-2 px-3 py-1.5 bg-sj-panel2 hover:bg-sj-panel3 border border-sj-border rounded-md text-sj-muted text-sm transition-colors group"
      >
        <Search size={14} />
        <span className="group-hover:text-sj-text">Search messages, files, people…</span>
        <span className="ml-auto"><Kbd>⌘K</Kbd></span>
      </button>

      <div className="flex-1" />

      <div className="hidden md:flex items-center bg-sj-panel2 border border-sj-border rounded p-0.5 mr-1">
        <button
          onClick={() => setMainView('chat')}
          data-tip="Chat" data-tip-side="bottom"
          aria-pressed={mainView === 'chat'}
          className={`px-2 py-1 rounded inline-flex items-center gap-1.5 text-xs font-medium transition-colors ${
            mainView === 'chat' ? 'bg-sj-crimson text-white' : 'text-sj-muted hover:text-sj-text'
          }`}
        >
          <MessageSquare size={13} /> Chat
        </button>
        <button
          onClick={() => setMainView('calendar')}
          data-tip="Calendar" data-tip-side="bottom"
          aria-pressed={mainView === 'calendar'}
          className={`px-2 py-1 rounded inline-flex items-center gap-1.5 text-xs font-medium transition-colors ${
            mainView === 'calendar' ? 'bg-sj-crimson text-white' : 'text-sj-muted hover:text-sj-text'
          }`}
        >
          <Calendar size={13} /> Calendar
        </button>
      </div>

      <div className="flex items-center gap-1">
        <InstallAppButton variant="topbar" />
        <PanelToggle panel="ai" icon={<Bot size={16} />} label="AI assistant" />
        {isAdmin && <PanelToggle panel="admin" icon={<Shield size={16} />} label="Admin & compliance" />}
        <PanelToggle panel="settings" icon={<Settings size={16} />} label="Account settings" />
      </div>

      <div className="ml-2 flex items-center gap-2 pl-3 border-l border-sj-border">
        <UserMenu />
      </div>
    </header>
  );
}
