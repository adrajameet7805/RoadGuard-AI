import { AlertCircle, Info } from "lucide-react";
import { cn } from "@/lib/cn";

export type HonestVariant =
  | "estimated"
  | "not_available"
  | "unverified_auto"
  | "statistical_grouping"
  | "near_miss_separate"
  | "user_submitted";

export const HONEST_TEXT: Record<HonestVariant, string> = {
  estimated: "Estimated speed (+/- error), valid near the calibrated area only",
  not_available: "Not available",
  unverified_auto: "Unverified, auto-generated (signal summary, not an investigation finding)",
  statistical_grouping: "Statistical grouping of recorded incidents, not a confirmed dangerous location",
  near_miss_separate: "Near-miss events are logged separately and excluded from confirmed accident totals",
  user_submitted: "Unverified, user-submitted",
};

interface HonestLabelProps {
  variant: HonestVariant;
  reason?: string | null;
  compact?: boolean;
  className?: string;
}

/** Single source of truth for mandatory epistemic disclaimers across RoadGuard AI. */
export function HonestLabel({ variant, reason, compact = false, className }: HonestLabelProps) {
  const baseText = HONEST_TEXT[variant];
  const fullText = reason ? `${baseText}: ${reason}` : baseText;
  const Icon = variant === "not_available" ? AlertCircle : Info;

  return (
    <span
      data-honest-variant={variant}
      className={cn(
        "inline-flex items-start gap-1.5 rounded-sm border border-line bg-elevated/80 text-xs text-fg-2",
        compact ? "px-2 py-0.5" : "px-2.5 py-1.5",
        className
      )}
    >
      <Icon className="mt-0.5 size-3.5 shrink-0 text-info-text" aria-hidden="true" />
      <span>{fullText}</span>
    </span>
  );
}
