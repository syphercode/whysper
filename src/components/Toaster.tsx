import { useEffect } from 'react';
import { useStore, Toast } from '../lib/store';
import { CheckCircle2, AlertCircle, AlertTriangle, Info, X } from 'lucide-react';

const KIND_STYLE: Record<Toast['kind'], { bg: string; border: string; text: string; Icon: typeof Info }> = {
  info:    { bg: 'bg-sj-panel2',         border: 'border-sj-border',         text: 'text-sj-text',    Icon: Info },
  success: { bg: 'bg-emerald-900/40',    border: 'border-emerald-700/50',    text: 'text-emerald-200', Icon: CheckCircle2 },
  warn:    { bg: 'bg-amber-900/40',      border: 'border-amber-700/50',      text: 'text-amber-200',   Icon: AlertTriangle },
  error:   { bg: 'bg-red-900/40',        border: 'border-red-700/50',        text: 'text-red-200',     Icon: AlertCircle }
};

export function Toaster() {
  const toasts = useStore(s => s.toasts);
  const dismiss = useStore(s => s.dismissToast);

  // Auto-dismiss after 5s
  useEffect(() => {
    if (toasts.length === 0) return;
    const timers = toasts.map(t => window.setTimeout(() => dismiss(t.id), 5000));
    return () => { timers.forEach(clearTimeout); };
  }, [toasts, dismiss]);

  if (toasts.length === 0) return null;

  return (
    <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-md" role="status" aria-live="polite">
      {toasts.map(t => {
        const s = KIND_STYLE[t.kind];
        const Icon = s.Icon;
        return (
          <div key={t.id}
            className={`flex items-start gap-2 px-3 py-2 rounded border shadow-lg text-sm ${s.bg} ${s.border} ${s.text}`}>
            <Icon size={14} className="mt-0.5 shrink-0" />
            <div className="flex-1 break-words">{t.message}</div>
            <button onClick={() => dismiss(t.id)}
              className="p-0.5 opacity-60 hover:opacity-100" aria-label="Dismiss notification">
              <X size={12} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
