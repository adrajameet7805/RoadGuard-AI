import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { OctagonX, RotateCcw, TriangleAlert } from "lucide-react";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { useToast } from "@/components/ui/Toast";
import { AnalysisProgress } from "@/components/live/AnalysisProgress";
import { UploadDropzone } from "@/components/upload/UploadDropzone";
import { LocationPicker } from "@/components/upload/LocationPicker";
import { RecentUploads } from "@/components/upload/RecentUploads";
import { useUploadConfig } from "@/hooks/useUploadConfig";
import { useUpload, useUploadJob } from "@/hooks/useUploadJob";
import { useUploadIncidents } from "@/hooks/useUploadIncidents";
import { api } from "@/lib/api";
import { fromIncident, LocationInput, validateLocation } from "@/lib/alerts";
import { formatClock } from "@/lib/live";
import type { StageView } from "@/lib/overview";
import type { Camera } from "@/lib/types";
import { formatMB, UploadFailure, uploadVideo } from "@/lib/upload";

const STAGES = ["Uploaded", "Validation", "Frame extraction", "Vehicle detection", "Accident analysis", "Report generation"];
const emptyLocation: LocationInput = { mode: "coords", cameraId: "", lat: "", lng: "", label: "" };

/** While the FILE is still travelling, only the first stage is active and its detail is the real byte count. */
function uploadingStages(loaded: number, total: number): StageView[] {
  return STAGES.map((label, i) => ({ key: `s${i}`, label, status: i === 0 ? "active" : "pending", detail: i === 0 ? `${formatMB(loaded)} of ${formatMB(total)} sent` : "" }));
}

export function Upload() {
  const toast = useToast();
  const { config, error: configError } = useUploadConfig();
  const [cameras, setCameras] = useState<Camera[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [loc, setLoc] = useState<LocationInput>(emptyLocation);
  const [errors, setErrors] = useState<Partial<Record<"camera" | "lat" | "lng", string>>>({});
  const [fileError, setFileError] = useState<string | null>(null);
  const [transfer, setTransfer] = useState<{ loaded: number; total: number } | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const [history, setHistory] = useState(0);
  const abort = useRef<(() => void) | null>(null);

  useEffect(() => {
    api.get<Camera[]>("/api/cameras").then((c) => {
      setCameras(c);
      // With saved cameras, start in camera mode, but pre-select NOTHING.
      setLoc((v) => (c.length && v.mode === "coords" && !v.lat && !v.lng ? { ...v, mode: "camera" } : v));
    }).catch(() => setCameras([]));
  }, []);

  const job = useUploadJob(jobId, attempt);
  const { upload } = useUpload(jobId, `${job.status}-${attempt}`);
  const failed = job.status === "error" || upload?.status === "failed" || upload?.status === "cancelled";
  const finished = !failed && (job.status === "done" || upload?.status === "completed");
  const analysing = !!jobId && !failed && !finished;
  const found = useUploadIncidents(finished ? jobId : null, finished);
  const uploading = transfer !== null;
  const locked = uploading || !!jobId;
  const progress = job.progress ?? upload?.live ?? null;

  const submit = async () => {
    setSubmitError(null);
    const place = validateLocation(loc);
    setErrors(place.ok ? {} : place.errors);
    setFileError(file ? null : "Choose a video to analyse first.");
    if (!file || !place.ok) return;

    const task = uploadVideo(file, place.value, (loaded, total) => setTransfer({ loaded, total }));
    abort.current = task.abort;
    setTransfer({ loaded: 0, total: file.size });
    try {
      const result = await task.promise;
      setJobId(result.job_id);
      setHistory((h) => h + 1);
    } catch (e) {
      if ((e as UploadFailure).aborted) toast.push({ tone: "info", title: "Upload cancelled" });
      else setSubmitError(e instanceof Error ? e.message : "The upload failed.");
    } finally {
      setTransfer(null);
      abort.current = null;
    }
  };

  const retry = async () => {
    setRetrying(true);
    try { await api.post(`/api/uploads/${jobId}/retry`); setAttempt((a) => a + 1); setHistory((h) => h + 1); }
    catch (e) { toast.push({ tone: "danger", title: "Could not retry", description: e instanceof Error ? e.message : "Request failed" }); }
    finally { setRetrying(false); }
  };
  const cancelAnalysis = async () => {
    try { await api.post(`/api/uploads/${jobId}/cancel`); }
    catch (e) { toast.push({ tone: "danger", title: "Could not cancel", description: e instanceof Error ? e.message : "Request failed" }); }
  };
  const reset = (keepInputs: boolean) => {
    setJobId(null); setSubmitError(null); setAttempt(0);
    if (!keepInputs) { setFile(null); setLoc(cameras.length ? { ...emptyLocation, mode: "camera" } : emptyLocation); setErrors({}); setFileError(null); }
  };

  const stages = uploading ? uploadingStages(transfer!.loaded, transfer!.total) : progress?.stages ?? upload?.stages;
  const pct = uploading ? Math.round((transfer!.loaded / Math.max(1, transfer!.total)) * 100) : undefined;
  const incidentAlerts = useMemo(() => found.items.map(fromIncident), [found.items]);

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold">Upload &amp; Analyze</h1>
        <p className="mt-1 text-sm text-fg-2">Upload a dashcam or CCTV clip. It is analysed on this computer, and any accident it finds is saved with evidence.</p>
      </div>
      {configError && <p role="note" className="rounded-sm border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning-text">The upload limits could not be loaded ({configError}). The server will still check the file.</p>}

      {!jobId && (
        <>
          <Card>
            <CardHeader><CardTitle>1. Video</CardTitle></CardHeader>
            <UploadDropzone file={file} onFile={(f) => { setFile(f); setFileError(null); setSubmitError(null); }} config={config} error={fileError} disabled={uploading} />
          </Card>
          <Card>
            <CardHeader><CardTitle>2. Where was it recorded?</CardTitle><span className="text-xs text-muted">Required</span></CardHeader>
            <LocationPicker value={loc} onChange={setLoc} cameras={cameras} errors={errors} disabled={uploading} />
          </Card>

          {uploading && (
            <Card aria-label="Upload progress">
              <CardHeader><CardTitle>Uploading</CardTitle></CardHeader>
              <AnalysisProgress progress={null} stages={stages} percentOverride={pct} />
            </Card>
          )}
          {submitError && (
            <p role="alert" className="flex items-start gap-2 rounded-sm border border-danger/40 bg-danger/10 px-3 py-2.5 text-sm text-danger-text">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> {submitError}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <Button size="lg" onClick={submit} loading={uploading} disabled={uploading}>Upload and analyze</Button>
            {uploading && <Button variant="ghost" size="lg" onClick={() => abort.current?.()}>Cancel upload</Button>}
          </div>
        </>
      )}

      {jobId && (
        <Card aria-label="Analysis">
          <CardHeader>
            <div className="min-w-0"><CardTitle>{upload?.original_filename ?? file?.name ?? "Video"}</CardTitle>
              {upload?.location_label && <p className="truncate text-xs text-muted">{upload.location_label}</p>}</div>
            {analysing && (
              <div className="flex shrink-0 items-center gap-2">
                <Link to={`/live?job=${jobId}`} className="text-sm text-primary-text hover:underline">Watch live</Link>
                <Button variant="ghost" size="sm" onClick={cancelAnalysis}>Cancel analysis</Button>
              </div>
            )}
          </CardHeader>

          {failed ? (
            <div role="alert" className="flex flex-col gap-3">
              <p className="flex items-start gap-2 text-sm text-danger-text">
                {upload?.status === "cancelled" ? <OctagonX className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> : <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />}
                {job.error ?? upload?.error_message ?? "The analysis stopped before it finished."}
              </p>
              <AnalysisProgress progress={progress} stages={stages} compact />
              {!(job.retryable || upload?.retryable) && (upload?.incidents_found ?? 0) > 0 && (
                <p className="text-xs text-muted">{upload!.incidents_found} incident(s) were already saved before it stopped, so a retry would duplicate them.</p>
              )}
              <div className="flex flex-wrap gap-2">
                {(job.retryable || upload?.retryable) && <Button onClick={retry} loading={retrying}><RotateCcw className="size-4" aria-hidden="true" /> Try again</Button>}
                <Button variant="secondary" onClick={() => reset(true)}>Upload again</Button>
                <Button variant="ghost" onClick={() => reset(false)}>Start over</Button>
              </div>
            </div>
          ) : (
            <AnalysisProgress progress={progress} stages={stages} percentOverride={finished ? 100 : undefined} />
          )}
        </Card>
      )}

      {finished && (
        <Card aria-label="Results">
          <CardHeader><CardTitle>Results</CardTitle></CardHeader>
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            {[["Incidents found", String(upload?.incidents_found ?? incidentAlerts.length)],
              ["Frames analysed", (upload?.frames_processed ?? 0).toLocaleString()],
              ["Detections", (upload?.detections_count ?? 0).toLocaleString()],
              ["Analysis speed", upload?.avg_fps ? `${upload.avg_fps.toFixed(1)} FPS` : "Not available"]].map(([k, v]) => (
              <div key={k}><dt className="text-xs text-muted">{k}</dt><dd className={`numeric text-base font-medium ${v === "Not available" ? "text-muted" : "text-fg"}`}>{v}</dd></div>
            ))}
          </dl>
          {job.warnings.length > 0 && job.warnings.map((w) => <p key={w} role="note" className="mt-3 text-sm text-warning-text">{w}</p>)}

          {incidentAlerts.length === 0 ? (
            <p className="mt-4 text-sm text-fg-2">No accidents were detected in this video. That is not proof that none happened: night, rain, a poor angle or low resolution can hide one (see Help &amp; Documentation).</p>
          ) : (
            <ul className="mt-4 divide-y divide-line" aria-label="Incidents found">
              {incidentAlerts.map((a) => (
                <li key={a.id}>
                  <Link to={`/incidents?open=${a.id}`} className="-mx-2 flex items-center gap-3 rounded-sm px-2 py-2.5 hover:bg-hover">
                    <span className="numeric w-10 text-xs text-muted">{a.onsetSeconds == null ? "—" : formatClock(a.onsetSeconds)}</span>
                    <span className="min-w-0 flex-1 truncate text-sm text-fg">{a.shortLabel}</span>
                    <Badge severity={a.severity}>{a.severity}</Badge>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-5 flex flex-wrap gap-2">
            <Link to={`/live?job=${jobId}`} className="inline-flex h-10 items-center rounded-sm bg-primary-solid px-4 text-base text-on-solid hover:bg-primary-solid-hover">Open in Live Monitoring</Link>
            <Link to={`/incidents?upload=${jobId}`} className="inline-flex h-10 items-center rounded-sm border border-line-strong px-4 text-base hover:bg-hover">View incidents</Link>
            <Button variant="ghost" onClick={() => reset(false)}>Analyze another video</Button>
          </div>
        </Card>
      )}

      <RecentUploads refreshKey={history} onChanged={() => setHistory((h) => h + 1)} />
    </div>
  );
}
