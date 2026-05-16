interface Props {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
}

export function EmptyState({ icon, title, description, action }: Props) {
  return (
    <div className="h-full flex items-center justify-center p-6">
      <div className="text-center max-w-sm">
        {icon && <div className="mx-auto mb-3 w-10 h-10 rounded-lg bg-sj-panel2 border border-sj-border flex items-center justify-center text-sj-muted">{icon}</div>}
        <div className="text-base font-display font-semibold text-sj-text">{title}</div>
        {description && <p className="mt-1 text-sm text-sj-muted leading-relaxed">{description}</p>}
        {action && <div className="mt-4 flex justify-center">{action}</div>}
      </div>
    </div>
  );
}
