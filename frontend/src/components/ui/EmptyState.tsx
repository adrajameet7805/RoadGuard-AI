import { LucideIcon } from "lucide-react";
import { Button } from "./Button";

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}

/** An empty screen is an invitation to act, not an apology — so every
 * empty state names a next step, not just "no data found". */
export function EmptyState({ icon: Icon, title, description, actionLabel, onAction }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center rounded-md border border-dashed border-ink-border py-16 px-6 text-center">
      <div className="flex size-12 items-center justify-center rounded-full bg-ink-700">
        <Icon className="size-5 text-text-secondary" aria-hidden="true" />
      </div>
      <h3 className="mt-4 text-base font-medium text-text-primary">{title}</h3>
      <p className="mt-1.5 max-w-sm text-sm text-text-secondary">{description}</p>
      {actionLabel && onAction && (
        <Button className="mt-5" size="sm" onClick={onAction}>
          {actionLabel}
        </Button>
      )}
    </div>
  );
}
