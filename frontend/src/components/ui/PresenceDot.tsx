import type { Presence } from '../../lib/store';

export const PRESENCE_COLOR: Record<Presence, string> = {
  online:  '#22c55e',
  away:    '#f59e0b',
  dnd:     '#ef4444',
  offline: '#6a6a74'
};

export const PRESENCE_LABEL: Record<Presence, string> = {
  online:  'Active',
  away:    'Away',
  dnd:     'Do not disturb',
  offline: 'Offline'
};

interface Props {
  presence: Presence;
  size?: number;
  ringColor?: string;  // for layered avatars on different bg colors
  className?: string;
}

export function PresenceDot({ presence, size = 8, ringColor, className = '' }: Props) {
  return (
    <span
      title={PRESENCE_LABEL[presence]}
      aria-label={PRESENCE_LABEL[presence]}
      className={`inline-block rounded-full ${className}`}
      style={{
        width: size,
        height: size,
        background: PRESENCE_COLOR[presence],
        boxShadow: ringColor ? `0 0 0 2px ${ringColor}` : undefined
      }}
    />
  );
}
