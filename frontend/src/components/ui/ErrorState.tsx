import { RotateCw, TriangleAlert } from "lucide-react";
import { Button } from "./Button";
import { cn } from "@/lib/cn";

interface ErrorStateProps {
  title?: string;
  reason: string;
  onRetry?: () => void;
  retryLabel?: string;
  className?: string;
}

/** Accessible inline or full-section error panel with explicit recovery action. */
export function ErrorState({
  title = "Something went wrong",
  reason,
  onRetry,
  retryLabel = "Retry",
  className,
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-col items-center justify-center rounded-md border border-danger/35 bg-danger/10 px-6 py-10 text-center",
        className
      )}
    >
      <div className="flex size-11 items-center justify-center rounded-full bg-danger/15">
        <TriangleAlert className="size-5 text-danger-text" aria-hidden="true" />
      </div>
      <h2 className="mt-3 text-base font-medium text-fg">{title}</h2>
      <p className="mt-1 max-w-md text-sm text-fg-2">{reason}</p>
      {onRetry && (
        <Button type="button" variant="secondary" size="sm" className="mt-4" onClick={onRetry}>
          <RotateCw className="size-3.5" aria-hidden="true" />
          {retryLabel}
        </Button>
      )}
    </div>
  );
}
