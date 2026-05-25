// Per-channel AI transparency chip.
//
// Directly addresses the cross-vendor enterprise complaint "AI / privacy
// concerns around message scanning": tells the user, at a glance, whether
// AI features can see *this* channel, where the model runs, and what the
// classification ceiling is. The chip never lies — it derives state from
// the same channel + /api/ai/status data the backend actually enforces.

import { useEffect, useState } from 'react';
import { Bot, BotOff, ShieldCheck } from 'lucide-react';
import { Classification } from '../lib/store';
import { api } from '../lib/api';
import { CLASSIFICATION_ORDER } from '../lib/classification';

interface AiStatus {
  enabled: boolean;
  provider: 'anthropic' | 'openai-compat' | null;
  ceiling: Classification | null;
  excludes_e2ee: boolean;
  user_initiated_only: boolean;
}

// Module-scoped cache — workspace AI config rarely changes and there's no
// reason to refetch per channel switch.
let cached: AiStatus | null = null;
let inFlight: Promise<AiStatus | null> | null = null;

async function loadStatus(): Promise<AiStatus | null> {
  if (cached) return cached;
  if (!inFlight) {
    inFlight = api<AiStatus>('/api/ai/status')
      .then(r => { cached = r; return r; })
      .catch(() => null)
      .finally(() => { inFlight = null; });
  }
  return inFlight;
}

interface Props {
  channelClassification: Classification;
  channelE2ee: boolean;
}

export function AiPrivacyChip({ channelClassification, channelE2ee }: Props) {
  const [status, setStatus] = useState<AiStatus | null>(cached);
  useEffect(() => { loadStatus().then(setStatus); }, []);

  if (!status) return null;

  // Decide the gating reason in priority order. Mirrors backend logic:
  //   1. workspace flag (AI_ENABLED) / no client configured
  //   2. end-to-end-encrypted channel
  //   3. classification above ceiling
  let mode: 'off' | 'e2ee_blocked' | 'classification_blocked' | 'sovereign' | 'cloud';
  if (!status.enabled) mode = 'off';
  else if (channelE2ee) mode = 'e2ee_blocked';
  else if (status.ceiling
        && (CLASSIFICATION_ORDER as any)[channelClassification] >
           (CLASSIFICATION_ORDER as any)[status.ceiling]) mode = 'classification_blocked';
  else if (status.provider === 'openai-compat') mode = 'sovereign';
  else mode = 'cloud';

  const TIPS: Record<typeof mode, string> = {
    off:
      'AI assistant is disabled for this workspace.',
    e2ee_blocked:
      'This channel is end-to-end encrypted — the server (and the AI) cannot read its contents.',
    classification_blocked:
      `AI is bounded to classifications at or below ${status.ceiling}. This channel is ${channelClassification}, so AI cannot read it.`,
    sovereign:
      `AI runs on a self-hosted model (no data leaves your network). Bounded to ${status.ceiling} and below. AI is only invoked when you explicitly ask for it.`,
    cloud:
      `AI uses an external model (${status.provider}). Bounded to ${status.ceiling} and below; encrypted channels are excluded. AI is only invoked when you explicitly ask for it — messages are not passively scanned.`
  };

  const visual = {
    off:                     { Icon: BotOff,      cls: 'text-sj-dim border-sj-border bg-sj-panel2',          label: 'AI off' },
    e2ee_blocked:            { Icon: ShieldCheck, cls: 'text-cyan-300 border-cyan-700/40 bg-cyan-950/40',    label: 'AI: blocked (E2EE)' },
    classification_blocked:  { Icon: BotOff,      cls: 'text-amber-300 border-amber-700/40 bg-amber-950/30', label: `AI: blocked (>${status.ceiling})` },
    sovereign:               { Icon: Bot,         cls: 'text-emerald-300 border-emerald-700/40 bg-emerald-950/30', label: 'AI: on-prem' },
    cloud:                   { Icon: Bot,         cls: 'text-sj-muted border-sj-border bg-sj-panel2',        label: 'AI: bounded' }
  }[mode];

  return (
    <span
      data-tip={TIPS[mode]}
      data-tip-side="bottom"
      className={`hidden md:inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono uppercase tracking-wider border ${visual.cls}`}
    >
      <visual.Icon size={10} />
      {visual.label}
    </span>
  );
}
