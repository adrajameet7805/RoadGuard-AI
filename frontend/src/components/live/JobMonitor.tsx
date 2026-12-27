import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Loader2, Maximize2, Minimize2, OctagonX, RefreshCw, RotateCcw, TriangleAlert, Wifi, WifiOff } from "lucide-react";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { AlertCard } from "./AlertCard";
import { AnalysisProgress } from "./AnalysisProgress";
import { EventTimeline } from "./EventTimeline";
import { LivePlayer, Marker, PlayerHandle } from "./LivePlayer";
import { SampleBadge, SourceBadge } from "./SourceBadge";
import { TrackedObjects } from "./TrackedObjects";
import { useUploadJob, useUpload } from "@/hooks/useUploadJob";
import { useUploadIncidents } from "@/hooks/useUploadIncidents";
import { useTrackTimeline } from "@/hooks/useTrackTimeline";
import { useReview } from "@/hooks/useReview";
import { useAlertCountdownSeconds } from "@/hooks/useAppConfig";
import { useFullscreen } from "@/hooks/useFullscreen";
import { AlertData, fromIncident, fromLive, pickActive } from "@/lib/alerts";
import { boxesAt, formatClock } from "@/lib/live";
import { api } from "@/lib/api";
import { useToast } from "@/components/ui/Toast";

const pill = "inline-flex items-center gap-1.5 rounded-sm border px-2 py-1 text-xs font-semibold";

function StatusPill({ kind }: { kind: "waiting" | "analysing" | "completed" | "failed" | "cancelled" }) {
  const map = {
    waiting: ["border-line bg-elevated text-fg-2", "Waiting"],
    analysing: ["border-primary/40 bg-primary/15 text-primary-text", "Analysing"],
    completed: ["border-success/40 bg-success/15 text-success-text", "Completed"],
    failed: ["border-danger/40 bg-danger/15 text-danger-text", "Failed"],
    cancelled: ["border-line bg-elevated text-muted", "Cancelled"],
  } as const;
  const [cls, label] = map[kind];
  return <span role="status" className={`${pill} ${cls}`}>{kind === "analysing" && <Loader2 className="size-3 animate-spin" aria-hidden="true" />}{label}</span>;
}

function StreamConnPill({ jobStatus, finished, failed }: { jobStatus: string; finished: boolean; failed: boolean }) {
  if (finished || failed) {
    return (
      <span className={`${pill} border-line bg-elevated text-muted`} aria-label="Stream connection state">
        <WifiOff className="size-3" aria-hidden="true" /> {finished ? "Stream finished" : "Stream stopped"}
      </span>
    );
  }
  const connected = jobStatus === "live";
  return (
    <span
      className={`${pill} ${
        connected
          ? "border-success/40 bg-success/15 text-success-text"
          : "border-warning/40 bg-warning/15 text-warning-text"
      }`}
      aria-label="Stream connection state"
    >
      <Wifi className="size-3" aria-hidden="true" />
      {connected ? "Connected" : "Connecting"}
    </span>
  );
}

/** One analysed (or still-being-analysed) video: live preview while it runs, a synced review player when it is done. */
export function JobMonitor({ jobId }: { jobId: string }) {
  const toast = useToast();
  const [attempt, setAttempt] = useState(0);
  const job = useUploadJob(jobId, attempt);
  const { upload, loading, error: loadError } = useUpload(jobId, `${job.status}-${attempt}`);
  const seconds = useAlertCountdownSeconds();
  const review = useReview();
  const player = useRef<PlayerHandle>(null);
  const previewBox = useRef<HTMLDivElement>(null);
  const fs = useFullscreen(previewBox);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [time, setTime] = useState(0);
  const [retrying, setRetrying] = useState(false);

  const finished = job.status === "done" || upload?.status === "completed";
  const failedStatus = job.status === "error" ? "failed" : upload?.status === "failed" || upload?.status === "cancelled" ? upload.status : null;
  const source = upload?.source_type ?? "uploaded_video";
  const simulated = source === "simulated_demo";

  const saved = useUploadIncidents(finished ? jobId : null, finished);
  const timeline = useTrackTimeline(finished ? jobId : null);

  // Merge what arrived live with what the database now holds (the database version wins: it has clips and status).
  const alerts = useMemo<AlertData[]>(() => {
    const byId = new Map<string, AlertData>();
    job.incidents.forEach((i) => byId.set(i.id, fromLive(i)));
    saved.items.forEach((i) => byId.set(i.id, fromIncident(i)));
    return [...byId.values()];
  }, [job.incidents, saved.items]);

  // A review window opens only for incidents that reached this browser right after they were raised.
  useEffect(() => {
    job.incidents.forEach((i) => { if (i.fresh && i.status === "pending_review") review.arm(i.id, i.receivedAt + seconds * 1000); });
    const newest = job.incidents.find((i) => i.fresh);
    if (newest) setSelectedId(newest.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job.incidents.length, seconds]);

  const active = alerts.find((a) => a.id === selectedId) ?? pickActive(alerts, review.statusOf);
  const markers: Marker[] = alerts.filter((a) => a.onsetSeconds != null).map((a) => ({ id: a.id, t: a.onsetSeconds!, severity: a.severity, label: a.shortLabel }));

  const trackRows = useMemo(() => {
    if (!finished) return (job.detections?.tracks ?? []).map((t) => ({ id: t.id, cls: t.class, confidence: t.confidence, flagged: t.flagged }));
    const b = boxesAt(timeline.frames, time);
    return (b?.boxes ?? []).map((x) => ({ id: x.id, cls: x.cls, confidence: x.confidence, flagged: x.flagged }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finished, job.detections, timeline.frames, Math.floor(time * 5)]);

  const retry = async () => {
    setRetrying(true);
    try { await api.post(`/api/uploads/${jobId}/retry`); setAttempt((a) => a + 1); }
    catch (e) { toast.push({ tone: "danger", title: "Could not retry", description: e instanceof Error ? e.message : "Request failed" }); }
    finally { setRetrying(false); }
  };
  const cancel = async () => {
    try { await api.post(`/api/uploads/${jobId}/cancel`); }
    catch (e) { toast.push({ tone: "danger", title: "Could not cancel", description: e instanceof Error ? e.message : "Request failed" }); }
  };
  const decide = async (id: string, s: "confirmed" | "false_alarm") => {
    if (await review.decide(id, s)) toast.push({ tone: s === "confirmed" ? "danger" : "info", title: s === "confirmed" ? "Incident confirmed" : "Marked as a false alarm", description: "Saved to the incident's history." });
  };

  if (loading && !upload) {
    return (
      <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading live monitor">
        <Skeleton className="h-12 w-72" />
        <div className="grid gap-6 lg:grid-cols-3">
          <Skeleton className="aspect-video lg:col-span-2" />
          <Skeleton className="h-96" />
        </div>
      </div>
    );
  }
  if (loadError && !upload) {
    return (
      <Card role="alert" className="flex flex-col items-center gap-3 py-12 text-center">
        <TriangleAlert className="size-6 text-danger-text" aria-hidden="true" />
        <h2 className="text-base font-semibold">This analysis could not be opened</h2>
        <p className="max-w-md text-sm text-fg-2">{loadError}. It may have been removed, or the link is wrong.</p>
        <Link to="/live" className="text-sm text-primary-text hover:underline">Back to Live Monitoring</Link>
      </Card>
    );
  }

  const phaseKind = failedStatus ?? (finished ? "completed" : upload?.status === "queued" && !job.progress?.frames_read ? "waiting" : "analysing");
  const progress = job.progress ?? upload?.live ?? null;
  const stages = progress?.stages ?? upload?.stages;
  const warnings = [...new Set(job.warnings)].filter(Boolean);

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold">Live Monitoring</h1>
          <p className="mt-1 truncate text-sm text-fg-2">
            {upload?.original_filename ?? "Video"}{upload?.location_label ? ` · ${upload.location_label}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SourceBadge source={source} />
          {!simulated && upload && <StatusBadge kind="confirmed" label="Real feed" className="border-success/40 bg-success/10 text-success-text" />}
          {upload?.is_sample && <SampleBadge />}
          <StreamConnPill jobStatus={job.status} finished={finished} failed={Boolean(failedStatus)} />
          <StatusPill kind={phaseKind} />
        </div>
      </header>

      {!finished && !failedStatus && job.status === "connecting" && upload && (upload.status === "processing" || upload.status === "queued") && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning-text"
        >
          <span>Live WebSocket stream is reconnecting — status polling remains active until live frames resume.</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => setAttempt((a) => a + 1)}>
            <RefreshCw className="size-3" aria-hidden="true" /> Reconnect stream
          </Button>
        </div>
      )}

      {simulated && (
        <p role="note" className="rounded-sm border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning-text">
          This is a <strong>simulated demo</strong>: a computer-drawn scenario, not real footage. Everything it produces is marked as sample data.
        </p>
      )}
      {warnings.map((w) => <p key={w} role="note" className="rounded-sm border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning-text">{w}</p>)}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="flex flex-col gap-6 lg:col-span-2">
          {failedStatus ? (
            <Card role="alert" className="flex flex-col items-center gap-3 py-12 text-center">
              {failedStatus === "cancelled" ? <OctagonX className="size-6 text-muted" aria-hidden="true" /> : <TriangleAlert className="size-6 text-danger-text" aria-hidden="true" />}
              <h2 className="text-base font-semibold">{failedStatus === "cancelled" ? "Analysis cancelled" : "This video could not be analysed"}</h2>
              <p className="max-w-lg text-sm text-fg-2">{job.error ?? upload?.error_message ?? "No further details were reported."}</p>
              <div className="flex gap-2">
                {(job.retryable || upload?.retryable) && <Button onClick={retry} loading={retrying}><RotateCcw className="size-4" aria-hidden="true" /> Try again</Button>}
                <Link to="/upload" className="inline-flex h-10 items-center rounded-sm border border-line-strong px-4 text-sm hover:bg-hover">Upload another video</Link>
              </div>
              {!(job.retryable || upload?.retryable) && (upload?.incidents_found ?? 0) > 0 && (
                <p className="max-w-md text-xs text-muted">{upload!.incidents_found} incident(s) were already saved before it stopped, so a retry would duplicate them. Upload the video again if you need a full re-run.</p>
              )}
            </Card>
          ) : finished ? (
            <>
              <Card className="overflow-hidden p-0">
                <LivePlayer ref={player} src={`/api/uploads/${jobId}/video`} frames={timeline.frames} ensure={timeline.ensure}
                  markers={markers} onMarkerClick={setSelectedId} onTime={setTime} />
                <div className="flex flex-wrap items-center gap-x-6 gap-y-1 border-t border-line px-4 py-2.5 text-xs text-fg-2">
                  <span>Analysis speed: <strong className="numeric font-medium text-fg">{upload?.avg_fps ? `${upload.avg_fps.toFixed(1)} FPS` : "Not available"}</strong></span>
                  <span>Frames analysed: <strong className="numeric font-medium text-fg">{(upload?.frames_processed ?? 0).toLocaleString()}</strong></span>
                  <span>Time: <strong className="numeric font-medium text-fg">{formatClock(time)}</strong></span>
                  {timeline.error && <span role="alert" className="text-danger-text">Boxes could not be loaded: {timeline.error} <button className="underline" onClick={timeline.retry}>Retry</button></span>}
                </div>
              </Card>
            </>
          ) : (
            <Card className="overflow-hidden p-0">
              <div ref={previewBox} className="relative flex aspect-video items-center justify-center bg-black">
                {job.previewUrl
                  ? <img src={job.previewUrl} alt="Live preview of the video being analysed, with detected vehicles outlined" className="h-full w-full object-contain" />
                  : <p role="status" className="flex items-center gap-2 text-sm text-white/80"><Loader2 className="size-4 animate-spin" aria-hidden="true" />
                      {job.status === "connecting" ? "Connecting..." : upload?.queue_position ? "Waiting in the queue..." : "Waiting for the first frame..."}</p>}
                <button type="button" onClick={() => void fs.toggle()} disabled={!fs.supported} aria-label={fs.active ? "Exit full screen" : "Full screen"}
                  className="absolute bottom-2 right-2 flex size-8 items-center justify-center rounded-sm bg-black/60 text-white hover:bg-black/80 disabled:opacity-40">
                  {fs.active ? <Minimize2 className="size-4" aria-hidden="true" /> : <Maximize2 className="size-4" aria-hidden="true" />}
                </button>
              </div>
              <div className="flex items-center justify-between border-t border-line px-4 py-2.5 text-xs text-fg-2">
                <span>Live preview: boxes are drawn by the analysis server.</span>
                <span className="numeric">{progress?.fps != null ? `${progress.fps.toFixed(1)} FPS` : "FPS: Not available yet"}</span>
              </div>
            </Card>
          )}

          {!failedStatus && !finished && (
            <Card>
              <CardHeader>
                <CardTitle>Analysis progress</CardTitle>
                <Button variant="ghost" size="sm" onClick={cancel}>Cancel analysis</Button>
              </CardHeader>
              <AnalysisProgress progress={progress} stages={stages} />
            </Card>
          )}

          <div className="grid gap-6 md:grid-cols-2">
            <Card>
              <CardHeader><CardTitle>Tracked objects</CardTitle></CardHeader>
              <TrackedObjects rows={trackRows} simulated={simulated} />
            </Card>
            <Card>
              <CardHeader><CardTitle>Event timeline</CardTitle></CardHeader>
              <EventTimeline items={alerts} statusOf={review.statusOf} selectedId={active?.id ?? null}
                onSelect={(a) => { setSelectedId(a.id); if (finished && a.onsetSeconds != null) player.current?.seek(Math.max(0, a.onsetSeconds - 1)); }}
                emptyText={finished ? "No incidents were detected in this video." : "No incidents yet. They appear here the moment they are detected."} />
            </Card>
          </div>
        </div>

        <div className="flex flex-col gap-6">
          {active ? (
            <AlertCard
              key={active.id}
              alert={active}
              status={review.statusOf(active)}
              deadline={review.deadlines[active.id] ?? null}
              windowSeconds={seconds}
              busy={review.busy === active.id}
              error={review.errors[active.id] ?? null}
              onConfirm={() => decide(active.id, "confirmed")}
              onFalseAlarm={() => decide(active.id, "false_alarm")}
            />
          ) : (
            <Card className="py-10 text-center">
              <h2 className="text-base font-semibold">{finished ? "Nothing to review" : failedStatus ? "No incident was raised" : "Watching"}</h2>
              <p className="mx-auto mt-1 max-w-xs text-sm text-fg-2">
                {finished ? "No accidents were detected in this video." : failedStatus ? "The analysis stopped before anything was flagged."
                  : "An alert appears here the moment something is detected, with the evidence and the reason."}
              </p>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
