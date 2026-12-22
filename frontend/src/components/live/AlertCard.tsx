import { useEffect, useState } from "react";
import { CheckCircle2, Clock, ShieldAlert, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { RULE_LABELS, AlertData } from "@/lib/alerts";
import { formatClock } from "@/lib/live";
import { parseServerDate } from "@/lib/time";
import { useCountdown } from "@/hooks/useCountdown";
import type { IncidentStatus } from "@/lib/types";
import { cn } from "@/lib/cn";
import { SampleBadge } from "./SourceBadge";

interface Props {
  alert: AlertData;
  status: IncidentStatus;
  /** ms-since-epoch when the review window ends; null = no countdown (e.g. reviewing an old incident). */
  deadline: number | null;
  windowSeconds: number;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onFalseAlarm: () => void;
}

/** The alert an operator acts on: what was seen, why, the evidence, and two clear decisions.
 * If the countdown ends with no decision the incident becomes "Unverified". It is NEVER auto-confirmed. */
export function AlertCard({ alert, status, deadline, windowSeconds, busy, error, onConfirm, onFalseAlarm }: Props) {
  // Display only. The EXPIRY itself is handled by useReview, so it happens even if this card is replaced on screen.
  const remaining = useCountdown(status === "pending_review" ? deadline : null, () => undefined);
  const [snapshotFailed, setSnapshotFailed] = useState(false);
  const when = parseServerDate(alert.createdAt);
  const decided = status === "confirmed" || status === "false_alarm";
  const counting = remaining != null && remaining > 0 && status === "pending_review";

  // Screen readers hear ONE message when the window opens and one when it ends,
  // not a tick every second.
  const [announcement, setAnnouncement] = useState("");
  const armed = deadline != null;
  useEffect(() => {
    if (status === "pending_review") setAnnouncement(armed ? `New ${alert.severity} severity incident. ${windowSeconds} seconds to review.` : "");
    else if (status === "unverified") setAnnouncement("Review time ran out. The incident is marked Unverified.");
    else if (status === "confirmed") setAnnouncement("Incident confirmed.");
    else if (status === "false_alarm") setAnnouncement("Marked as a false alarm.");
  }, [alert.id, status, armed, alert.severity, windowSeconds]);

  return (
    <section aria-label="Incident alert" className={cn("overflow-hidden rounded-md border bg-card", alert.severity === "High" && status === "pending_review" ? "border-danger/50" : "border-line")}>
      <p role="status" aria-live="polite" className="sr-only">{announcement}</p>
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
        <ShieldAlert className="size-4 text-danger-text" aria-hidden="true" />
        <h3 className="text-sm font-semibold">Possible accident</h3>
        <Badge severity={alert.severity}>{alert.severity}</Badge>
        <Badge status={status} />
        {alert.isSample && <SampleBadge className="ml-auto" />}
      </div>

      {counting && (
        <div className="border-b border-line px-4 py-3">
          <div className="mb-1.5 flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 font-medium text-warning-text"><Clock className="size-3.5" aria-hidden="true" /> Review window</span>
            <span className="numeric text-fg">{remaining} s left</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-elevated" aria-hidden="true">
            <div className="h-full rounded-full bg-warning transition-[width] duration-200" style={{ width: `${((remaining ?? 0) / windowSeconds) * 100}%` }} />
          </div>
          <p className="mt-1.5 text-xs text-muted">With no decision it becomes <strong className="font-medium text-fg-2">Unverified</strong>. It is never confirmed automatically.</p>
        </div>
      )}
      {status === "unverified" && (
        <p className="border-b border-line bg-warning/10 px-4 py-2.5 text-xs text-warning-text">
          Nobody decided in time, so this incident is marked Unverified. You can still confirm it or mark it as a false alarm.
        </p>
      )}

      <div className="flex flex-col gap-4 p-4">
        {alert.snapshotUrl && !snapshotFailed ? (
          <img src={alert.snapshotUrl} alt={`Evidence snapshot of the ${alert.shortLabel} incident, with the vehicles involved outlined in red`}
            onError={() => setSnapshotFailed(true)} className="w-full rounded-sm border border-line bg-elevated object-contain" />
        ) : (
          <p className="rounded-sm border border-dashed border-line px-3 py-6 text-center text-xs text-muted">Snapshot not available.</p>
        )}

        <dl className="grid grid-cols-3 gap-3 text-sm">
          <div><dt className="text-xs text-muted">Detected</dt><dd className="numeric">{when ? when.toLocaleTimeString() : "Not available"}</dd></div>
          <div><dt className="text-xs text-muted">In the video</dt><dd className="numeric">{alert.onsetSeconds == null ? "Not available" : formatClock(alert.onsetSeconds)}</dd></div>
          <div><dt className="text-xs text-muted">Rule score</dt><dd className="numeric">{Math.round(alert.confidence)}%</dd></div>
        </dl>

        <div>
          <h4 className="mb-1.5 text-xs font-medium text-muted">Why this was flagged</h4>
          <ul className="mb-2 flex flex-wrap gap-1.5" aria-label="Rules that fired">
            {alert.rules.map((r) => (
              <li key={r} className="rounded-sm border border-line bg-elevated px-2 py-0.5 text-xs text-fg">{RULE_LABELS[r] ?? r}</li>
            ))}
          </ul>
          <p className="text-sm leading-relaxed text-fg-2">
            {alert.explanation ?? "A plain-language explanation was not stored for this incident (it was created before explanations were added)."}
          </p>
        </div>

        {alert.clipUrl ? (
          <details>
            <summary className="cursor-pointer text-sm text-primary-text">Watch the evidence clip</summary>
            <video src={alert.clipUrl} controls preload="none" className="mt-2 w-full rounded-sm bg-black" />
          </details>
        ) : (
          <p className="text-xs text-muted">Evidence clip: still being recorded, or not available.</p>
        )}

        {error && <p role="alert" className="rounded-sm border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger-text">{error}</p>}

        {!decided ? (
          <div className="flex gap-2">
            <Button variant="danger" className="flex-1" onClick={onConfirm} disabled={busy}><CheckCircle2 className="size-4" aria-hidden="true" /> Confirm accident</Button>
            <Button variant="secondary" className="flex-1" onClick={onFalseAlarm} disabled={busy}><XCircle className="size-4" aria-hidden="true" /> Mark as false alarm</Button>
          </div>
        ) : (
          <p className="text-sm text-fg-2">Decision saved: {status === "confirmed" ? "confirmed as a real accident" : "marked as a false alarm"}.</p>
        )}
      </div>
    </section>
  );
}
