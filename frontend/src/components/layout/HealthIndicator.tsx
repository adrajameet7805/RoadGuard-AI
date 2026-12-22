import { Activity } from "lucide-react";
import { Popover } from "@/components/ui/Popover";
import { useSystemHealth } from "@/hooks/useSystemHealth";
import { Overall, RowState } from "@/lib/health";
import { cn } from "@/lib/cn";

const dot: Record<Overall, string> = {
  healthy: "bg-success", degraded: "bg-warning", offline: "bg-danger", loading: "bg-muted",
};
const word: Record<Overall, string> = { healthy: "Operational", degraded: "Degraded", offline: "Offline", loading: "Checking" };
const rowDot: Record<RowState, string> = { ok: "bg-success", warn: "bg-warning", bad: "bg-danger", na: "bg-muted" };
const rowWord: Record<RowState, string> = { ok: "OK", warn: "Warning", bad: "Problem", na: "Info" };

/** System status pill. Colour is never the only signal: the word is always shown. */
export function HealthIndicator() {
  const health = useSystemHealth();
  return (
    <Popover
      label="System health"
      triggerLabel={`System health: ${word[health.overall]}. ${health.headline}`}
      triggerClassName="flex h-9 items-center gap-2 rounded-sm border border-line px-3 text-sm text-fg-2 hover:bg-hover"
      trigger={
        <>
          <span className={cn("size-2 rounded-full", dot[health.overall])} aria-hidden="true" />
          <span className="hidden lg:inline">{word[health.overall]}</span>
          <Activity className="size-4 lg:hidden" aria-hidden="true" />
        </>
      }
      panelClassName="w-80 max-w-[calc(100vw-2rem)]"
    >
      <div className="border-b border-line px-4 py-3">
        <p className="text-sm font-medium text-fg">{health.headline}</p>
        <p className="text-xs text-muted">Refreshes every 10 seconds</p>
      </div>
      <ul className="divide-y divide-line">
        {health.rows.map((r) => (
          <li key={r.id} className="flex items-start gap-3 px-4 py-2.5">
            <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", rowDot[r.state])} aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="text-sm text-fg">{r.label} <span className="sr-only">: {rowWord[r.state]}</span></p>
              <p className="text-xs text-muted">{r.text}</p>
            </div>
          </li>
        ))}
        {health.rows.length === 0 && <li className="px-4 py-6 text-center text-sm text-muted">Checking the backend...</li>}
      </ul>
    </Popover>
  );
}
