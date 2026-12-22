import { CheckCircle2, Circle, Loader2, OctagonX, XCircle } from "lucide-react";
import type { ProgressMessage, StageView } from "@/lib/overview";
import { formatClock } from "@/lib/live";
import { cn } from "@/lib/cn";

const stageIcon = (s: StageView["status"]) =>
  s === "done" ? <CheckCircle2 className="size-4 text-success-text" aria-hidden="true" />
  : s === "active" ? <Loader2 className="size-4 animate-spin text-primary-text" aria-hidden="true" />
  : s === "failed" ? <XCircle className="size-4 text-danger-text" aria-hidden="true" />
  : s === "cancelled" ? <OctagonX className="size-4 text-muted" aria-hidden="true" />
  : <Circle className="size-4 text-muted" aria-hidden="true" />;

const STATUS_WORD: Record<StageView["status"], string> = { done: "done", active: "in progress", failed: "failed", cancelled: "cancelled", pending: "waiting" };

/** Real progress only: every figure is a backend counter or a measured rate. Unknown values say so. */
export function AnalysisProgress({ progress, stages, compact, percentOverride }: { progress: ProgressMessage | null; stages?: StageView[]; compact?: boolean; percentOverride?: number | null }) {
  const list = stages ?? progress?.stages ?? [];
  const pct = percentOverride !== undefined ? percentOverride : progress?.percent;   // while the FILE is still uploading, the bar shows bytes sent
  const stat = (label: string, value: string, note?: string) => (
    <div key={label} className="min-w-0">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="numeric truncate text-sm font-medium text-fg" title={note}>{value}</dd>
    </div>
  );
  return (
    <div className="flex flex-col gap-4">
      {progress?.queue_position ? (
        <p role="status" className="text-sm text-fg-2">Queued: {progress.queue_position} video{progress.queue_position === 1 ? "" : "s"} ahead of this one.</p>
      ) : null}

      <div>
        <div className="mb-1.5 flex items-baseline justify-between text-xs">
          <span className="text-muted">Progress</span>
          <span className="numeric text-fg">{pct == null ? "Not available (the video does not report its length)" : `${pct.toFixed(0)}%`}</span>
        </div>
        <div
          role="progressbar" aria-label="Analysis progress" aria-valuemin={0} aria-valuemax={100}
          aria-valuenow={pct == null ? undefined : Math.round(pct)}
          aria-valuetext={pct == null ? "Unknown" : `${Math.round(pct)} percent`}
          className="h-2 overflow-hidden rounded-full bg-elevated">
          <div className={cn("h-full rounded-full bg-primary transition-[width] duration-300", pct == null && "w-1/3 animate-pulse")}
            style={pct == null ? undefined : { width: `${pct}%` }} />
        </div>
      </div>

      <ol className="flex flex-col gap-2" aria-label="Analysis stages">
        {list.map((s) => (
          <li key={s.key} className="flex items-start gap-2.5">
            <span className="mt-0.5 shrink-0">{stageIcon(s.status)}</span>
            <div className="min-w-0">
              <p className={cn("text-sm", s.status === "pending" ? "text-muted" : "text-fg")}>
                {s.label}<span className="sr-only">: {STATUS_WORD[s.status]}</span>
              </p>
              {s.detail && !compact && <p className="numeric text-xs text-muted">{s.detail}</p>}
            </div>
          </li>
        ))}
      </ol>

      {progress && (
        <dl className={cn("grid gap-3 border-t border-line pt-3", compact ? "grid-cols-2" : "grid-cols-2 sm:grid-cols-4")}>
          {stat("Frames read", `${progress.frames_read.toLocaleString()}${progress.frames_total ? ` / ${progress.frames_total.toLocaleString()}` : ""}`)}
          {stat("Frames analysed", progress.frames_processed.toLocaleString())}
          {stat("Detections", progress.detections.toLocaleString())}
          {stat("Incidents", String(progress.incidents))}
          {stat("Speed now", progress.fps == null ? "Not available" : `${progress.fps.toFixed(1)} FPS`, "Frames analysed per second, measured over the last 2 seconds")}
          {stat("Average speed", progress.fps_avg == null ? "Not available" : `${progress.fps_avg.toFixed(1)} FPS`)}
          {stat("Time left", progress.eta_seconds == null ? "Not available" : formatClock(progress.eta_seconds), "Estimated from the speed so far")}
          {stat("Elapsed", formatClock(progress.elapsed_seconds))}
        </dl>
      )}
    </div>
  );
}
