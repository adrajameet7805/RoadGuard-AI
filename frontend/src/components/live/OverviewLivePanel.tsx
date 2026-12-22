import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, FlaskConical, Loader2, TriangleAlert, Video } from "lucide-react";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { AnalysisProgress } from "./AnalysisProgress";
import { LivePlayer, Marker } from "./LivePlayer";
import { SampleBadge, SourceBadge } from "./SourceBadge";
import { SourceDialog } from "./SourceDialog";
import { TrackedObjects } from "./TrackedObjects";
import { useUploadJob } from "@/hooks/useUploadJob";
import { useTrackTimeline } from "@/hooks/useTrackTimeline";
import { useUploadIncidents } from "@/hooks/useUploadIncidents";
import { api } from "@/lib/api";
import { boxesAt } from "@/lib/live";
import { fromIncident } from "@/lib/alerts";
import type { UploadView } from "@/lib/overview";

function Running({ upload }: { upload: UploadView }) {
  const job = useUploadJob(upload.id);
  const progress = job.progress ?? upload.live;
  return (
    <div className="grid gap-4 md:grid-cols-5">
      <div className="md:col-span-3">
        <div className="flex aspect-video items-center justify-center overflow-hidden rounded-md bg-black">
          {job.previewUrl ? <img src={job.previewUrl} alt="Live preview of the video being analysed" className="h-full w-full object-contain" />
            : <p role="status" className="flex items-center gap-2 text-sm text-white/80"><Loader2 className="size-4 animate-spin" aria-hidden="true" /> Waiting for the first frame...</p>}
        </div>
      </div>
      <div className="md:col-span-2"><AnalysisProgress progress={progress} stages={progress?.stages ?? upload.stages} compact /></div>
    </div>
  );
}

function Finished({ upload }: { upload: UploadView }) {
  const timeline = useTrackTimeline(upload.id);
  const found = useUploadIncidents(upload.id, upload.status);
  const [time, setTime] = useState(0);
  const markers: Marker[] = found.items.map(fromIncident).filter((a) => a.onsetSeconds != null)
    .map((a) => ({ id: a.id, t: a.onsetSeconds!, severity: a.severity, label: a.shortLabel }));
  const rows = (boxesAt(timeline.frames, time)?.boxes ?? []).map((b) => ({ id: b.id, cls: b.cls, confidence: b.confidence, flagged: b.flagged }));
  const simulated = upload.source_type === "simulated_demo";
  return (
    <div className="grid gap-4 md:grid-cols-5">
      <div className="md:col-span-3">
        <LivePlayer src={`/api/uploads/${upload.id}/video`} frames={timeline.frames} ensure={timeline.ensure} markers={markers} onTime={setTime} compact />
      </div>
      <div className="flex flex-col gap-3 md:col-span-2">
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div><dt className="text-xs text-muted">Status</dt><dd>Completed</dd></div>
          <div><dt className="text-xs text-muted">Analysis speed</dt><dd className="numeric">{upload.avg_fps ? `${upload.avg_fps.toFixed(1)} FPS` : "Not available"}</dd></div>
          <div><dt className="text-xs text-muted">Detections</dt><dd className="numeric">{(upload.detections_count ?? 0).toLocaleString()}</dd></div>
          <div><dt className="text-xs text-muted">Incidents</dt><dd className="numeric">{upload.incidents_found ?? 0}</dd></div>
        </dl>
        <TrackedObjects rows={rows} simulated={simulated} max={4} />
      </div>
    </div>
  );
}

/** The most recent analysis on the Overview: live while it runs, a playable review once it is done. */
export function OverviewLivePanel({ upload }: { upload: UploadView | null }) {
  const navigate = useNavigate();
  const [demo, setDemo] = useState(false);
  const failed = upload && (upload.status === "failed" || upload.status === "cancelled");
  const running = upload && (upload.status === "queued" || upload.status === "processing");
  return (
    <Card>
      <CardHeader>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CardTitle>Latest analysis</CardTitle>
          {upload && <SourceBadge source={upload.source_type ?? "uploaded_video"} />}
          {upload?.is_sample && <SampleBadge />}
        </div>
        {upload && <Link to={`/live?job=${upload.id}`} className="flex shrink-0 items-center gap-1 text-sm text-primary-text hover:underline">Open Live Monitoring <ArrowRight className="size-3.5" aria-hidden="true" /></Link>}
      </CardHeader>

      {!upload ? (
        <div className="flex flex-col items-center gap-3 py-10 text-center">
          <Video className="size-6 text-muted" aria-hidden="true" />
          <p className="text-sm font-medium">Nothing has been analysed yet</p>
          <p className="max-w-sm text-sm text-fg-2">Upload a video, or run the simulated demo to see detections, tracking and alerts working.</p>
          <div className="flex gap-2">
            <Link to="/upload" className="inline-flex h-10 items-center rounded-sm bg-primary-solid px-4 text-base text-on-solid hover:bg-primary-solid-hover">Upload a video</Link>
            <Button variant="secondary" onClick={() => setDemo(true)}><FlaskConical className="size-4" aria-hidden="true" /> Run simulated demo</Button>
          </div>
        </div>
      ) : failed ? (
        <p role="alert" className="flex items-start gap-2 text-sm text-danger-text"><TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> {upload.original_filename}: {upload.error_message ?? `Analysis ${upload.status}.`}</p>
      ) : running ? <Running upload={upload} /> : <Finished upload={upload} />}

      <SourceDialog open={demo} onClose={() => setDemo(false)} title="Run the simulated demo"
        description="A computer-drawn scenario, analysed by the real pipeline and always labelled as sample data. Where should its incidents appear on the map?"
        submitLabel="Run demo"
        onSubmit={async (loc) => { const r = await api.post<{ job_id: string }>("/api/demo/run", loc); navigate(`/live?job=${r.job_id}`); }} />
    </Card>
  );
}
