import { Camera, FlaskConical, Film } from "lucide-react";
import { SOURCE_LABEL, SourceType } from "@/lib/live";
import { cn } from "@/lib/cn";

const icon = { webcam: Camera, uploaded_video: Film, simulated_demo: FlaskConical } as const;

/** Where the pictures come from. The simulated demo is deliberately loud: amber, with the word "SIMULATED". */
export function SourceBadge({ source, className }: { source: SourceType; className?: string }) {
  const Icon = icon[source];
  const simulated = source === "simulated_demo";
  return (
    <span className={cn(
      "inline-flex items-center gap-1.5 rounded-sm border px-2 py-1 text-xs font-semibold tracking-wide",
      simulated ? "border-warning/40 bg-warning/15 text-warning-text" : "border-line bg-elevated text-fg-2", className)}>
      <Icon className="size-3.5" aria-hidden="true" />
      {SOURCE_LABEL[source]}
    </span>
  );
}

export function SampleBadge({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center rounded-sm border border-warning/40 bg-warning/15 px-2 py-1 text-xs font-semibold text-warning-text", className)}>
      Sample data
    </span>
  );
}
