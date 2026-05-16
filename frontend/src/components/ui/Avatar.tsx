import type { User } from '../../lib/store';

const HUES = ['#7c3aed', '#0ea5e9', '#10b981', '#f59e0b', '#ec4899', '#ef4444', '#22d3ee'];
function colorFor(id: string) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return HUES[h % HUES.length];
}

interface Props {
  user?: Pick<User, 'id' | 'display_name' | 'avatar_url'> | undefined;
  /** Fallback id when user isn't loaded; affects avatar color hue. */
  fallbackId?: string;
  /** Fallback initial when user isn't loaded. */
  fallbackInitial?: string;
  size?: number;             // px
  rounded?: 'md' | 'lg' | 'full';
}

const RADIUS: Record<NonNullable<Props['rounded']>, string> = {
  md: 'rounded-md',
  lg: 'rounded-lg',
  full: 'rounded-full'
};

/** Shared avatar: shows the user's uploaded image if any, otherwise a colored initial tile. */
export function Avatar({ user, fallbackId, fallbackInitial, size = 36, rounded = 'md' }: Props) {
  const id = user?.id ?? fallbackId ?? '?';
  const initial = (user?.display_name ?? fallbackInitial ?? '?')[0]?.toUpperCase() ?? '?';
  const url = user?.avatar_url ?? null;
  const className = `${RADIUS[rounded]} object-cover shrink-0`;
  const style = { width: size, height: size } as const;

  if (url) {
    return (
      <img
        src={url}
        alt=""
        loading="lazy"
        className={`${className} bg-sj-panel3`}
        style={style}
        aria-hidden
        onError={(e) => {
          // If the image fails (e.g. revoked), fall back to the initial tile.
          const t = e.currentTarget as HTMLImageElement;
          t.style.display = 'none';
          const next = t.nextElementSibling as HTMLElement | null;
          if (next) next.style.display = '';
        }}
      />
    );
  }
  return (
    <div
      className={`${className} flex items-center justify-center text-white font-semibold`}
      style={{ ...style, background: colorFor(id), fontSize: Math.max(10, Math.round(size * 0.42)) }}
      aria-hidden
    >
      {initial}
    </div>
  );
}
