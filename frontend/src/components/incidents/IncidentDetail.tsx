import { useState } from "react";
import { Link } from "react-router-dom";
import { Check, Copy, Download, ExternalLink, RotateCcw, TriangleAlert, X } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { HonestLabel } from "@/components/ui/HonestLabel";
import { Skeleton } from "@/components/ui/Skeleton";
import { SampleBadge, SourceBadge } from "@/components/live/SourceBadge";
import { useAuth } from "@/hooks/useAuth";
import { useFeatureFlags } from "@/hooks/useFeatureFlags";
import { RULE_LABELS, fromIncident } from "@/lib/alerts";
import { api, mediaUrl } from "@/lib/api";
import { formatClock } from "@/lib/live";
import { parseServerDate } from "@/lib/time";
import type { HistoryEntry } from "@/hooks/useIncidentList";
import type { Incident } from "@/lib/types";

const ACTION_TEXT: Record<string, string> = {
  created: "Detected by the system", clip_saved: "Evidence clip saved", clip_failed: "Evidence clip could not be saved",
  confirmed: "Confirmed as a real accident", marked_false_alarm: "Marked as a false alarm",
  expired_unverified: "Review time ran out: marked Unverified", reopened: "Reopened for review",
  telegram_sent: "Telegram alert sent", telegram_failed: "Telegram alert failed",
  discord_sent: "Discord alert sent", discord_failed: "Discord alert failed",
  near_miss_logged: "Near-miss logged (excluded from accident totals)",
  anpr_detected: "License plate recognized (confirmed incident)",
  anpr_not_available: "ANPR ran: no valid plate found",
  anpr_purged: "License plate purged",
  anpr_retention_purged: "License plate auto-purged (retention window)",
};
const SIGNAL_LABEL: Record<string, string> = {
  iou: "Overlap ratio", earlier_min_iou: "Overlap before contact", baseline_speed: "Speed before", speed_after: "Speed after",
  peak_speed: "Peak speed", speed_now: "Speed now", heading_change_deg: "Direction change (degrees)",
};

interface Props {
  incident: Incident | null;
  history: HistoryEntry[] | null;
  loading: boolean;
  error: string | null;
  historyError: string | null;
  busy: boolean;
  actionError: string | null;
  onRetry: () => void;
  onDecide: (status: "confirmed" | "false_alarm" | "pending_review") => void;
  onPurgePlate?: () => void;
}

export function IncidentDetail({ incident, history, loading, error, historyError, busy, actionError, onRetry, onDecide, onPurgePlate }: Props) {
  const { flags } = useFeatureFlags();
  const { authEnabled, hasRole } = useAuth();
  const [snapFailed, setSnapFailed] = useState(false);
  const [clipFailed, setClipFailed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [unmaskedPlate, setUnmaskedPlate] = useState<string | null>(null);
  const [unmasking, setUnmasking] = useState(false);

  if (loading && !incident) return <div aria-busy="true" className="flex flex-col gap-4"><Skeleton className="aspect-video" /><Skeleton className="h-24" /><Skeleton className="h-40" /></div>;
  if (error && !incident) {
    return (
      <div role="alert" className="flex flex-col items-center gap-3 py-12 text-center">
        <TriangleAlert className="size-6 text-danger-text" aria-hidden="true" />
        <p className="text-sm font-medium">This incident could not be opened</p>
        <p className="max-w-xs text-sm text-fg-2">{error}</p>
        <Button variant="secondary" onClick={onRetry}>Try again</Button>
      </div>
    );
  }
  if (!incident) return null;

  const a = fromIncident(incident);
  const when = parseServerDate(incident.created_at);
  const decided = incident.status === "confirmed" || incident.status === "false_alarm";
  const lat = incident.location_lat, lng = incident.location_lng;
  const copy = async () => { try { await navigator.clipboard.writeText(incident.id); setCopied(true); window.setTimeout(() => setCopied(false), 1500); } catch { /* clipboard blocked */ } };

  const snapshotSrc = mediaUrl(incident.snapshot_url);
  const clipSrc = mediaUrl(incident.clip_url);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-2">
        <Badge severity={incident.severity}>{incident.severity}</Badge>
        <Badge status={incident.status} />
        {incident.is_near_miss && <Badge className="border-warning/30 bg-warning/15 text-warning-text">Near-miss</Badge>}
        {a.isSample && <SampleBadge />}
        {incident.source_type && <SourceBadge source={incident.source_type} />}
      </div>

      <section aria-label="Evidence" className="flex flex-col gap-3 rounded-md border border-line bg-elevated/40 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Evidence</h3>
          <div className="flex items-center gap-3 text-xs">
            {snapshotSrc && !snapFailed && (
              <a
                href={snapshotSrc}
                download={`incident-${incident.id.slice(0, 8)}-snapshot.jpg`}
                className="inline-flex items-center gap-1 rounded-sm text-primary-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <Download className="size-3" aria-hidden="true" /> Snapshot
              </a>
            )}
            {clipSrc && !clipFailed && (
              <a
                href={clipSrc}
                download={`incident-${incident.id.slice(0, 8)}-clip.mp4`}
                className="inline-flex items-center gap-1 rounded-sm text-primary-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <Download className="size-3" aria-hidden="true" /> Clip
              </a>
            )}
          </div>
        </div>
        {snapshotSrc && !snapFailed
          ? <img src={snapshotSrc} alt={`Evidence snapshot of the ${a.shortLabel} incident, with the vehicles involved outlined in red`} onError={() => setSnapFailed(true)} className="w-full rounded-md border border-line bg-elevated object-contain" />
          : <p className="rounded-md border border-dashed border-line px-4 py-10 text-center text-sm text-muted">Snapshot not available.</p>}

        {clipSrc && !clipFailed
          ? <video src={clipSrc} controls preload="metadata" aria-label="Evidence clip" onError={() => setClipFailed(true)} className="w-full rounded-md bg-black" />
          : <p className="text-xs text-muted">{clipSrc ? "The evidence clip could not be played in this browser." : "Evidence clip: not available for this incident."}</p>}
      </section>

      <section aria-label="Why this was flagged">
        <h3 className="mb-2 text-sm font-semibold">Why this was flagged</h3>
        <ul className="mb-2 flex flex-wrap gap-1.5" aria-label="Rules that fired">
          {incident.triggered_rules.map((r) => <li key={r} className="rounded-sm border border-line bg-elevated px-2 py-0.5 text-xs text-fg">{RULE_LABELS[r] ?? r}</li>)}
        </ul>
        {incident.probable_causes && incident.probable_causes.length > 0 && (
          <div className="mb-2" aria-label="Probable causes">
            <span className="mr-1.5 text-xs font-medium text-muted">Probable cause:</span>
            <ul className="mt-1 inline-flex flex-wrap gap-1.5">
              {incident.probable_causes.map((c) => (
                <li key={c} className="rounded-sm border border-line bg-elevated px-2 py-0.5 text-xs text-fg">{c}</li>
              ))}
            </ul>
            <div className="mt-1.5">
              <HonestLabel variant="unverified_auto" compact />
            </div>
          </div>
        )}
        {a.explanation
          ? <p className="text-sm leading-relaxed text-fg-2">{a.explanation}</p>
          : <p className="text-sm leading-relaxed text-fg-2">A plain-language explanation was not stored for this incident (it was created before explanations were added).
              {incident.explanation && <> Technical note: <span className="text-muted">{incident.explanation}</span></>}</p>}
        {incident.signals && Object.keys(incident.signals).length > 0 && (
          <details className="mt-3">
            <summary className="cursor-pointer text-sm text-primary-text">Technical details</summary>
            <table className="mt-2 w-full text-left text-xs">
              <caption className="sr-only">Measured values behind each rule</caption>
              <tbody className="divide-y divide-line">
                {Object.entries(incident.signals).flatMap(([rule, vals]) => Object.entries(vals).map(([k, v]) => (
                  <tr key={`${rule}-${k}`}><th scope="row" className="py-1.5 pr-3 font-normal text-muted">{RULE_LABELS[rule] ?? rule}: {SIGNAL_LABEL[k] ?? k}</th><td className="numeric py-1.5 text-fg">{String(v)}</td></tr>)))}
              </tbody>
            </table>
            <p className="mt-1 text-xs text-muted">Speeds are pixels per original frame on a 640 px wide picture.</p>
          </details>
        )}
      </section>

      <section aria-label="Details" className="rounded-md border border-line bg-elevated/30 p-4">
        <h3 className="mb-2 text-sm font-semibold">Details</h3>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
          <div className="col-span-2"><dt className="text-xs text-muted">ID</dt>
            <dd className="flex items-center gap-2"><code className="numeric break-all text-xs">{incident.id}</code>
              <button type="button" onClick={copy} className="flex items-center gap-1 rounded-sm px-1.5 py-1 text-xs text-fg-2 hover:bg-hover"><Copy className="size-3" aria-hidden="true" />{copied ? "Copied" : "Copy ID"}</button></dd></div>
          <div><dt className="text-xs text-muted">Detected</dt><dd>{when ? when.toLocaleString([], { dateStyle: "medium", timeStyle: "medium" }) : "Not available"}</dd></div>
          <div><dt className="text-xs text-muted">In the video</dt><dd className="numeric">{a.onsetSeconds == null ? "Not available" : formatClock(a.onsetSeconds)}</dd></div>
          <div><dt className="text-xs text-muted">Severity</dt><dd>{incident.severity}</dd></div>
          {(incident.estimated_speed_kmh != null || (flags.speed_calibration?.enabled && incident.camera_id)) && (
            <div className="col-span-2">
              <dt className="text-xs text-muted">Estimated speed</dt>
              {incident.estimated_speed_kmh != null ? (
                <dd>
                  <span className="numeric font-medium">
                    {incident.estimated_speed_kmh.toFixed(1)} ± {(incident.speed_error_kmh ?? 2).toFixed(1)} km/h
                  </span>
                  <span className="block text-xs text-muted">
                    {incident.speed_note || "Estimated speed (+/- error), valid near the calibrated area only"}
                  </span>
                </dd>
              ) : (
                <dd className="text-xs text-muted">Not available: camera not calibrated.</dd>
              )}
            </div>
          )}
          <div><dt className="text-xs text-muted">{incident.detector_mode === "dual" ? "Blended score" : "Rule score"}</dt><dd className="numeric">{Math.round(incident.confidence)}% <span className="text-xs text-muted">(not a probability)</span></dd></div>
          {(incident.detector_mode != null || incident.model_confidence != null || incident.rule_confidence != null) && (
            <>
              <div><dt className="text-xs text-muted">Rule engine score</dt><dd className="numeric">{Math.round(incident.rule_confidence ?? incident.confidence)}%</dd></div>
              <div><dt className="text-xs text-muted">Fine-tuned model score</dt><dd className="numeric">{incident.model_confidence != null ? `${Math.round(incident.model_confidence)}%` : "Not available (single-model fallback)"}</dd></div>
            </>
          )}
          <div className="col-span-2"><dt className="text-xs text-muted">Location</dt>
            <dd>{incident.location_label || "No place name"}
              {lat != null && lng != null
                ? <> <span className="numeric text-xs text-muted">({lat.toFixed(5)}, {lng.toFixed(5)})</span>{" "}
                    <a href={`https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=16/${lat}/${lng}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-primary-text hover:underline">Open map <ExternalLink className="size-3" aria-hidden="true" /></a></>
                : <span className="block text-xs text-muted">Not available: this incident was saved without coordinates.</span>}</dd></div>
          <div className="col-span-2"><dt className="text-xs text-muted">Source</dt><dd className="truncate">{incident.video_source ?? "Not available"}
            {incident.upload_id && <> · <Link to={`/live?job=${incident.upload_id}`} className="text-primary-text hover:underline">Open in Live Monitoring</Link></>}</dd></div>
          {(flags.anpr_privacy?.enabled || incident.plate_status != null || incident.plate_number != null || incident.plate_masked != null) && (
            <div className="col-span-2">
              <dt className="text-xs text-muted">Vehicle plate (ANPR)</dt>
              <dd className="flex flex-wrap items-center justify-between gap-2">
                {(unmaskedPlate || incident.plate_number) ? (
                  <span>
                    <code className="numeric font-semibold text-fg">{unmaskedPlate || incident.plate_number}</code>{" "}
                    <span className="text-xs text-muted">
                      ({incident.plate_confidence != null ? `${Math.round(incident.plate_confidence * 100)}%` : "Not available"} ·{" "}
                      {incident.plate_detector_used === "plate_yolo" ? "Named plate detector" : "Full-crop fallback"} ·{" "}
                      exports masked as {incident.plate_masked ?? "****"})
                    </span>
                  </span>
                ) : incident.plate_masked ? (
                  <span className="text-xs text-fg-2">
                    Masked plate: <code className="numeric font-semibold text-fg">{incident.plate_masked}</code>
                  </span>
                ) : (
                  <span className="text-xs text-muted">
                    {incident.plate_note || "Not available: ANPR runs only on confirmed real accidents when enabled."}
                  </span>
                )}
                <div className="flex items-center gap-2">
                  {authEnabled && hasRole("admin") && incident.plate_masked && !incident.plate_number && !unmaskedPlate && (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={unmasking}
                      onClick={async () => {
                        setUnmasking(true);
                        try {
                          const res = await api.get<{ plate_number: string | null }>(`/api/anpr/${incident.id}/unmask`);
                          if (res.plate_number) setUnmaskedPlate(res.plate_number);
                        } finally {
                          setUnmasking(false);
                        }
                      }}
                    >
                      {unmasking ? "Unmasking..." : "Unmask plate"}
                    </Button>
                  )}
                  {(incident.plate_number || incident.plate_masked) && onPurgePlate && (
                    <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onPurgePlate}>
                      Purge plate
                    </Button>
                  )}
                </div>
              </dd>
            </div>
          )}
        </dl>
      </section>

      <section aria-label="Action history" className="rounded-md border border-line bg-elevated/30 p-4">
        <h3 className="mb-2 text-sm font-semibold">Action history</h3>
        {historyError ? <p role="alert" className="text-sm text-danger-text">The history could not be loaded: {historyError}</p>
          : history == null ? <p role="status" className="text-sm text-muted">Loading...</p>
          : history.length === 0 ? <p className="text-sm text-muted">No actions have been recorded for this incident. (Incidents created before the audit trail was added have none.)</p>
          : (
            <ol className="flex flex-col gap-3 border-l border-line pl-4">
              {history.map((h) => {
                const t = parseServerDate(h.created_at);
                return (
                  <li key={h.id} className="relative">
                    <span className="absolute -left-[21px] top-1.5 size-2 rounded-full bg-line-strong" aria-hidden="true" />
                    <p className="text-sm text-fg">{ACTION_TEXT[h.action] ?? h.action}</p>
                    <p className="text-xs text-muted">{h.actor === "system" ? "System" : "Operator"} · {t ? t.toLocaleString([], { dateStyle: "medium", timeStyle: "medium" }) : "Not available"}</p>
                    {h.note && <p className="mt-0.5 text-xs text-fg-2">“{h.note}”</p>}
                  </li>
                );
              })}
            </ol>
          )}
      </section>

      <section aria-label="Decision" className="sticky bottom-0 z-10 -mx-5 border-t border-line bg-card/95 px-5 py-3 backdrop-blur">
        <h3 className="mb-2 text-sm font-semibold">Decision</h3>
        {actionError && <p role="alert" className="mb-2 rounded-sm border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger-text">{actionError}</p>}
        {!decided ? (
          incident.is_near_miss ? (
            <div className="flex flex-col gap-2">
              <p className="text-xs text-muted">Near-misses are logged separately and are never counted in confirmed accident totals.</p>
              <Button variant="secondary" className="w-full" disabled={busy} onClick={() => onDecide("false_alarm")}><X className="size-4" aria-hidden="true" /> Mark as false alarm</Button>
            </div>
          ) : (
            <div className="flex gap-2">
              <Button variant="danger" className="flex-1" disabled={busy} onClick={() => onDecide("confirmed")}><Check className="size-4" aria-hidden="true" /> Confirm accident</Button>
              <Button variant="secondary" className="flex-1" disabled={busy} onClick={() => onDecide("false_alarm")}><X className="size-4" aria-hidden="true" /> Mark as false alarm</Button>
            </div>
          )
        ) : (
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-fg-2">{incident.status === "confirmed" ? "Confirmed as a real accident." : "Marked as a false alarm."}</p>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => onDecide("pending_review")}><RotateCcw className="size-3.5" aria-hidden="true" /> Reopen for review</Button>
          </div>
        )}
      </section>
    </div>
  );
}
