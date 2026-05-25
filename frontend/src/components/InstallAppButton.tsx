import { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePwaInstall } from '../lib/usePwaInstall';

// "Install Whysper" button. Renders nothing when the app is already installed
// or the browser can't install it — except on iOS Safari, where it opens a
// short instruction sheet (Safari never fires beforeinstallprompt).
export function InstallAppButton({ variant = 'topbar' }: { variant?: 'topbar' | 'login' }) {
  const { canInstall, isInstalled, needsIosHint, install } = usePwaInstall();
  const [showIosHint, setShowIosHint] = useState(false);

  if (isInstalled) return null;
  if (!canInstall && !needsIosHint) return null;

  async function onClick() {
    if (canInstall) {
      await install();
    } else {
      setShowIosHint(true);
    }
  }

  const base =
    variant === 'topbar'
      ? 'p-2 rounded transition-colors text-sj-muted hover:bg-sj-panel2 hover:text-sj-text'
      : 'inline-flex items-center gap-2 px-3 py-1.5 rounded text-xs font-mono uppercase tracking-wider text-purple-200/80 border border-purple-900/40 hover:bg-purple-900/20';

  return (
    <>
      <button
        type="button"
        onClick={onClick}
        data-tip="Install Whysper" data-tip-side="bottom"
        aria-label="Install Whysper"
        className={base}
      >
        <Download size={variant === 'topbar' ? 16 : 14} />
        {variant === 'login' && <span>Install app</span>}
      </button>

      {showIosHint && (
        <div
          className="fixed inset-0 z-[200] flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-4"
          onClick={() => setShowIosHint(false)}
        >
          <div
            className="w-full max-w-sm bg-sj-panel border border-sj-border rounded-lg p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between mb-3">
              <div className="font-display font-semibold text-base">Install Whysper</div>
              <button
                onClick={() => setShowIosHint(false)}
                className="text-sj-muted hover:text-sj-text"
                aria-label="Close"
              ><X size={16} /></button>
            </div>
            <ol className="text-sm text-sj-muted space-y-2 list-decimal pl-4">
              <li>Tap the <Share size={14} className="inline -mt-0.5" /> Share button in Safari.</li>
              <li>Scroll and choose <strong className="text-sj-text">Add to Home Screen</strong>.</li>
              <li>Confirm — Whysper will open like a native app.</li>
            </ol>
          </div>
        </div>
      )}
    </>
  );
}
