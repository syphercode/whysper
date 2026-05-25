// First-run welcome tour. Renders as a centered card stack with Back / Next /
// Skip — modeled after Linear and Notion's onboardings, not a click-through
// overlay tour (those break too easily when surrounding UI changes).
//
// The tour intentionally covers the *new* features added in this cycle
// (snooze, channel starring, AI catch-me-up, AI privacy chip) alongside
// the workhorses (channels, search, classification) so existing users who
// log in after the upgrade get oriented on what changed without an email.

import { useState } from 'react';
import { useStore } from '../lib/store';
import { api } from '../lib/api';
import {
  Hash, BellOff, Star, Bot, Search, ShieldCheck,
  ChevronLeft, ChevronRight, X
} from 'lucide-react';

interface Step {
  Icon: typeof Hash;
  title: string;
  body: React.ReactNode;
}

export function OnboardingTour() {
  const me = useStore(s => s.user);
  const workspace = useStore(s => s.workspace);
  const patchUser = useStore(s => s.patchUser);
  const [i, setI] = useState(0);
  const [closing, setClosing] = useState(false);

  if (!me || me.completed_onboarding) return null;
  if (closing) return null;

  const productName = workspace?.product_name || 'Whysper';

  const STEPS: Step[] = [
    {
      Icon: Hash,
      title: `Welcome to ${productName}`,
      body: (
        <>
          <p>You're signed in to <span className="text-sj-text font-semibold">{workspace?.display_name}</span>.</p>
          <p>{productName} is a secure, self-hosted chat for conversations that matter — classification labels, audit trails, retention, and AI that respects boundaries.</p>
          <p className="text-sj-muted">Take 30 seconds to learn what makes it different.</p>
        </>
      )
    },
    {
      Icon: Hash,
      title: 'Channels, DMs, threads',
      body: (
        <>
          <p>The left sidebar lists every channel you can see. <span className="text-sj-text font-semibold"># public</span> channels are open to anyone in {workspace?.display_name}; <span className="text-sj-text font-semibold">🔒 private</span> channels are invite-only.</p>
          <p>Click <kbd className="px-1.5 py-0.5 bg-sj-panel2 border border-sj-border rounded text-xs">+</kbd> next to <span className="text-sj-text">Direct messages</span> to start a 1:1 or group chat.</p>
        </>
      )
    },
    {
      Icon: Star,
      title: 'Star the channels you actually use',
      body: (
        <>
          <p>Hover any channel and click the <Star size={12} className="inline -mt-0.5 text-amber-400" fill="currentColor" /> to star it. Starred channels appear in their own section at the top of your sidebar.</p>
          <p className="text-sj-muted">This is the cure for channel sprawl — surface what you care about, hide the rest behind a click.</p>
        </>
      )
    },
    {
      Icon: BellOff,
      title: 'Snooze notifications',
      body: (
        <>
          <p>Click your avatar (top right) to <span className="text-sj-text font-semibold">snooze</span> all sounds and desktop notifications for 30 min, an hour, until end of day, or until tomorrow morning.</p>
          <p className="text-sj-muted">Snooze is enforced both in the app and on push notifications — your phone won't buzz either.</p>
        </>
      )
    },
    {
      Icon: Search,
      title: 'Search everything fast',
      body: (
        <>
          <p>Press <kbd className="px-1.5 py-0.5 bg-sj-panel2 border border-sj-border rounded text-xs">⌘ K</kbd> (or <kbd className="px-1.5 py-0.5 bg-sj-panel2 border border-sj-border rounded text-xs">Ctrl K</kbd>) anywhere to search messages across every channel you have access to.</p>
          <p>Narrow by channel, by author, or by date — Today, last 7 days, last 30, or a custom range.</p>
        </>
      )
    },
    {
      Icon: Bot,
      title: 'AI that respects boundaries',
      body: (
        <>
          <p>Click the <Bot size={12} className="inline -mt-0.5" /> icon (top right) to open the AI assistant. Use <span className="text-sj-text font-semibold">Catch me up</span> when you return to a busy channel — it summarizes what you missed and pulls out action items.</p>
          <p className="text-sj-muted">A chip in every channel header tells you exactly what AI can see here. Encrypted channels and anything above the classification ceiling are never sent to the model.</p>
        </>
      )
    },
    {
      Icon: ShieldCheck,
      title: 'Classification + compliance',
      body: (
        <>
          <p>Every channel has a classification label shown at the top — <span className="text-sj-text">PUBLIC</span> through <span className="text-sj-text">SECRET</span>. Messages can be tagged individually too.</p>
          <p>Behind the scenes: tamper-evident audit log, configurable retention, legal hold, and DLP. Nothing leaves your network unless you wire an external integration.</p>
          <p className="text-sj-muted">You're ready. Press Finish to dive in.</p>
        </>
      )
    }
  ];

  const step = STEPS[i];
  const last = i === STEPS.length - 1;

  async function dismiss() {
    setClosing(true);
    patchUser(me!.id, { completed_onboarding: true });
    try { await api('/api/me/onboarding/complete', { method: 'POST', body: '{}' }); }
    catch { /* non-fatal; will retry next session */ }
  }

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Welcome tour"
    >
      <div className="w-full max-w-lg bg-sj-panel border border-sj-border rounded-lg shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-2 border-b border-sj-border bg-sj-panel2">
          <div className="text-[10px] font-mono uppercase tracking-wider text-sj-dim">
            Step {i + 1} of {STEPS.length}
          </div>
          <button
            type="button"
            onClick={dismiss}
            aria-label="Skip the tour"
            className="text-sj-muted hover:text-sj-text p-1 rounded"
          >
            <X size={14} />
          </button>
        </div>

        <div className="px-6 py-6 space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-md bg-sj-crimson/15 border border-sj-crimson/40 flex items-center justify-center">
              <step.Icon size={20} className="text-sj-crimson" />
            </div>
            <h2 className="font-display font-semibold text-lg text-sj-text">{step.title}</h2>
          </div>
          <div className="text-sm text-sj-text leading-relaxed space-y-2">
            {step.body}
          </div>
        </div>

        {/* Progress dots */}
        <div className="px-4 pb-2 flex items-center justify-center gap-1.5">
          {STEPS.map((_, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => setI(idx)}
              aria-label={`Go to step ${idx + 1}`}
              className={`h-1.5 rounded-full transition-all ${
                idx === i ? 'w-6 bg-sj-crimson' : 'w-1.5 bg-sj-border hover:bg-sj-muted'
              }`}
            />
          ))}
        </div>

        <div className="flex items-center justify-between px-4 py-3 border-t border-sj-border bg-sj-panel2">
          <button
            type="button"
            onClick={dismiss}
            className="text-xs text-sj-muted hover:text-sj-text"
          >
            Skip
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setI(x => Math.max(0, x - 1))}
              disabled={i === 0}
              className="px-3 py-1.5 text-sm bg-sj-panel border border-sj-border rounded text-sj-muted hover:text-sj-text disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1"
            >
              <ChevronLeft size={13} /> Back
            </button>
            {last ? (
              <button
                type="button"
                onClick={dismiss}
                className="px-4 py-1.5 text-sm bg-sj-crimson hover:bg-sj-crimson_d text-white rounded font-medium"
              >
                Finish
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setI(x => Math.min(STEPS.length - 1, x + 1))}
                className="px-4 py-1.5 text-sm bg-sj-crimson hover:bg-sj-crimson_d text-white rounded font-medium inline-flex items-center gap-1"
              >
                Next <ChevronRight size={13} />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
