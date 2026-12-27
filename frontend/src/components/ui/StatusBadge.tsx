import { cn } from "@/lib/cn";

export type SemanticBadgeKind =
  | "confirmed"
  | "unverified"
  | "pending_review"
  | "false_alarm"
  | "near_miss"
  | "sample_data"
  | "estimated"
  | "flag_on"
  | "flag_off";

const KIND_STYLES: Record<SemanticBadgeKind, string> = {
  confirmed: "border-danger/35 bg-danger/15 text-danger-text",
  unverified: "border-warning/35 bg-warning/15 text-warning-text",
  pending_review: "border-info/35 bg-info/15 text-info-text",
  false_alarm: "border-line bg-elevated text-muted line-through decoration-muted/60",
  near_miss: "border-warning/40 bg-warning/15 text-warning-text",
  sample_data: "border-secondary/40 bg-secondary/15 text-secondary-text",
  estimated: "border-info/35 bg-info/15 text-info-text",
  flag_on: "border-success/35 bg-success/15 text-success-text",
  flag_off: "border-line bg-elevated text-muted",
};

const KIND_LABELS: Record<SemanticBadgeKind, string> = {
  confirmed: "Confirmed",
  unverified: "Unverified",
  pending_review: "Pending review",
  false_alarm: "False alarm",
  near_miss: "Near-miss",
  sample_data: "Sample data",
  estimated: "Estimated",
  flag_on: "Enabled",
  flag_off: "Disabled",
};

interface StatusBadgeProps {
  kind: SemanticBadgeKind;
  label?: string;
  className?: string;
}

/** Semantic pill with accessible contrast in both dark and light themes. */
export function StatusBadge({ kind, label, className }: StatusBadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium",
        KIND_STYLES[kind],
        className
      )}
    >
      {label ?? KIND_LABELS[kind]}
    </span>
  );
}
