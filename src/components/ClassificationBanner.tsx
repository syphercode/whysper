import { CLASSIFICATION_COLORS, CLASSIFICATION_LABEL } from '../lib/classification';
import type { Classification } from '../lib/store';
import { Shield } from 'lucide-react';

export function ClassificationBanner({ classification }: { classification: Classification }) {
  const color = CLASSIFICATION_COLORS[classification];
  const label = CLASSIFICATION_LABEL[classification];

  return (
    <div className="h-7 flex items-center gap-2 px-3 shrink-0 font-mono uppercase tracking-wider text-[10px] font-semibold"
      style={{
        background: `linear-gradient(90deg, ${color}33 0%, ${color}11 50%, transparent 100%)`,
        borderBottom: `1px solid ${color}55`,
        color
      }}>
      <Shield size={11} />
      <span>{label}</span>
      <span className="ml-auto text-sj-dim">Handle per SyberJet IT-006 / CMMC AC-3</span>
    </div>
  );
}
