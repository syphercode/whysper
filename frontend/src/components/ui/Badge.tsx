interface Props {
  children: React.ReactNode;
  variant?: 'default' | 'mention' | 'count';
}

export function Badge({ children, variant = 'default' }: Props) {
  const cls = {
    default: 'bg-sj-panel3 text-sj-text border border-sj-border',
    mention: 'bg-sj-crimson text-white',
    count:   'bg-sj-panel3 text-sj-text'
  }[variant];
  return (
    <span className={`inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 text-[10px] font-semibold rounded-full ${cls}`}>
      {children}
    </span>
  );
}
