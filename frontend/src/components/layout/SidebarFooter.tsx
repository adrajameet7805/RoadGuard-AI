import { Activity, Flag } from "lucide-react";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Tooltip } from "@/components/ui/Tooltip";
import { useFeatureFlags } from "@/hooks/useFeatureFlags";
import { useIncidentFeed } from "@/hooks/useIncidentFeed";
import { useSystemHealth } from "@/hooks/useSystemHealth";
import { cn } from "@/lib/cn";

const DOT_CLASS = {
  healthy: "bg-success",
  degraded: "bg-warning",
  offline: "bg-danger",
  loading: "bg-muted",
} as const;

const LABEL_MAP = {
  healthy: "Connected",
  degraded: "Degraded",
  offline: "Offline",
  loading: "Checking…",
} as const;

/** Compact sidebar status footer showing backend link state, active flags count, and Sample data notice. */
export function SidebarFooter({ collapsed = false }: { collapsed?: boolean }) {
  const health = useSystemHealth();
  const { flags, loaded } = useFeatureFlags();
  const { items } = useIncidentFeed();

  const onCount = Object.values(flags).filter((f) => f.enabled).length;
  const hasSample = items.some((i) => i.is_sample);

  if (collapsed) {
    const summary = `Backend: ${LABEL_MAP[health.overall]} · ${loaded ? `${onCount} flags ON` : "Flags unknown"}`;
    return (
      <div className="flex flex-col items-center gap-2 border-t border-line pt-3">
        <Tooltip content={summary} side="right">
          <span
            aria-label={summary}
            tabIndex={0}
            className="flex size-8 items-center justify-center rounded-sm bg-elevated/70"
          >
            <span className={cn("size-2.5 rounded-full", DOT_CLASS[health.overall])} aria-hidden="true" />
          </span>
        </Tooltip>
      </div>
    );
  }

  return (
    <div
      aria-label="System status summary"
      className="flex flex-col gap-2 rounded-sm border border-line bg-elevated/50 px-3 py-2.5 text-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-fg-2">
          <span className={cn("size-2 rounded-full", DOT_CLASS[health.overall])} aria-hidden="true" />
          <span>Backend: <strong className="font-medium text-fg">{LABEL_MAP[health.overall]}</strong></span>
        </span>
        <Activity className="size-3.5 text-muted" aria-hidden="true" />
      </div>

      <div className="flex items-center justify-between gap-2 text-muted">
        <span className="inline-flex items-center gap-1.5">
          <Flag className="size-3" aria-hidden="true" />
          <span className="numeric">{loaded ? `${onCount} flags ON` : "Flags: offline"}</span>
        </span>
        {hasSample && <StatusBadge kind="sample_data" className="!px-1.5 !py-0 text-[10px]" />}
      </div>
    </div>
  );
}
