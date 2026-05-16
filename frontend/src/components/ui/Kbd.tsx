export function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 text-[10px] font-mono text-sj-muted bg-sj-panel2 border border-sj-border rounded">
      {children}
    </kbd>
  );
}
