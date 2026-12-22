import { HTMLAttributes } from "react";
import { cn } from "@/lib/cn";

export type Severity = "Low" | "Medium" | "High";
export type IncidentStatus = "pending_review" | "confirmed" | "false_alarm" | "unverified";

const severityStyles: Record<Severity, string> = {
  Low: "bg-signal-green/15 text-success-text border-signal-green/30",
  Medium: "bg-signal-amber/15 text-warning-text border-signal-amber/30",
  High: "bg-signal-red/15 text-danger-text border-signal-red/30",
};

const statusStyles: Record<IncidentStatus, string> = {
  pending_review: "bg-ink-600 text-text-secondary border-ink-border",
  confirmed: "bg-signal-red/15 text-danger-text border-signal-red/30",
  false_alarm: "bg-ink-600 text-text-muted border-ink-border line-through decoration-text-muted/60",
  unverified: "bg-warning/15 text-warning-text border-warning/30",
};

const statusLabels: Record<IncidentStatus, string> = {
  pending_review: "Pending review",
  confirmed: "Confirmed",
  false_alarm: "False alarm",
  unverified: "Unverified",
};

interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  severity?: Severity;
  status?: IncidentStatus;
}

export function Badge({ severity, status, className, children, ...props }: BadgeProps) {
  const style = severity ? severityStyles[severity] : status ? statusStyles[status] : "bg-ink-600 text-text-secondary border-ink-border";
  const label = children ?? (severity ?? (status ? statusLabels[status] : ""));

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium",
        style,
        className
      )}
      {...props}
    >
      {label}
    </span>
  );
}
