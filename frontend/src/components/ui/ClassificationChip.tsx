import { CLASSIFICATION_COLORS } from '../../lib/classification';
import type { Classification } from '../../lib/store';

interface Props {
  classification: Classification;
  size?: 'sm' | 'md';
  withDot?: boolean;
}

export function ClassificationChip({ classification, size = 'sm', withDot = true }: Props) {
  const color = CLASSIFICATION_COLORS[classification];
  const padding = size === 'sm' ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-xs';
  return (
    <span
      className={`inline-flex items-center gap-1 rounded font-medium uppercase tracking-wide ${padding}`}
      style={{ color, background: `${color}22`, border: `1px solid ${color}55` }}
    >
      {withDot && (
        <span className="w-1.5 h-1.5 rounded-full" style={{ background: color }} />
      )}
      {classification}
    </span>
  );
}
