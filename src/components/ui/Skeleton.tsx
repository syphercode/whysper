interface Props {
  width?: string | number;
  height?: string | number;
  rounded?: 'none' | 'sm' | 'md' | 'full';
  className?: string;
}

const RADIUS: Record<NonNullable<Props['rounded']>, string> = {
  none: '0',
  sm: '3px',
  md: '6px',
  full: '999px'
};

export function Skeleton({ width = '100%', height = '12px', rounded = 'sm', className = '' }: Props) {
  return (
    <div
      className={`skeleton ${className}`}
      style={{ width, height, borderRadius: RADIUS[rounded] }}
      aria-hidden
    />
  );
}
