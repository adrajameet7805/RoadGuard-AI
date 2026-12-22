import { useCallback, useEffect, useRef, useState } from "react";
import { api, wsUrl } from "@/lib/api";
import type { ProgressMessage, UploadView } from "@/lib/overview";
import type { SourceType } from "@/lib/live";
import type { Severity } from "@/lib/types";

export interface LiveTrack { id: number; class: string; confidence: number | null; box: number[]; flagged: boolean }
export interface LiveDetections { frame_index: number; timestamp: number; width: number; height: number; tracks: LiveTrack[] }

/** An incident as announced over the WebSocket the moment it was raised. */
export interface LiveIncident {
  id: string; severity: Severity; confidence: number; short_label: string; rules: string[]; explanation: string;
  snapshot_url: string | null; clip_url: string | null; timestamp_seconds: number; onset_seconds: number;
  created_at: string; status: string; source_type: SourceType; is_sample: boolean;
  location: { lat: number | null; lng: number | null; label: string | null };
  /** True only if the browser received it right after it was raised (so a review countdown may run). */
  fresh: boolean; receivedAt: number;
}

export type JobStatus = "idle" | "connecting" | "live" | "done" | "error";
export interface JobState {
  status: JobStatus;
  progress: ProgressMessage | null;
  previewUrl: string | null;
  detections: LiveDetections | null;
  incidents: LiveIncident[];
  error: string | null;
  retryable: boolean;
  warnings: string[];
}

const FRESH_MS = 8000;
const POLL_MS = 2000;
const idle: JobState = { status: "idle", progress: null, previewUrl: null, detections: null, incidents: [], error: null, retryable: false, warnings: [] };

export function toLive(m: any): LiveIncident {
  const created = Date.parse(m.created_at);
  return {
    id: m.incident_id, severity: m.severity, confidence: m.confidence, short_label: m.short_label, rules: m.rules ?? [],
    explanation: m.explanation, snapshot_url: m.snapshot_url, clip_url: null, timestamp_seconds: m.timestamp_seconds,
    onset_seconds: m.onset_seconds, created_at: m.created_at, status: m.status, source_type: m.source_type,
    is_sample: !!m.is_sample, location: m.location ?? { lat: null, lng: null, label: null },
    fresh: Number.isFinite(created) ? Date.now() - created < FRESH_MS : false, receivedAt: Date.now(),
  };
}

/** Live feed of one uploaded video's analysis: /ws/jobs/{id}, with a polling fallback.
 * Safe to open late (the server replays what was missed) and across a dropped connection. */
export function useUploadJob(jobId: string | null, attempt = 0): JobState {
  const [state, setState] = useState<JobState>(idle);
  const finished = useRef(false);

  const finishFromApi = useCallback(async (id: string) => {
    try {
      const up = await api.get<UploadView>(`/api/uploads/${id}`);
      if (up.status === "completed") setState((s) => ({ ...s, status: "done", warnings: up.error_message ? [up.error_message] : s.warnings }));
      else if (up.status === "failed" || up.status === "cancelled")
        setState((s) => ({ ...s, status: "error", error: up.error_message ?? `This job ${up.status}.`, retryable: up.retryable }));
      else setState((s) => ({ ...s, progress: up.live ?? s.progress }));
      return up.status;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    if (!jobId) { setState(idle); return; }
    finished.current = false;
    setState({ ...idle, status: "connecting" });
    let socket: WebSocket | null = null;
    let poll: number | undefined;
    let alive = true;

    const startPolling = () => {
      if (poll || !alive) return;
      const tick = async () => {
        const st = await finishFromApi(jobId);
        if (!alive || st === "completed" || st === "failed" || st === "cancelled") { poll = undefined; return; }
        poll = window.setTimeout(tick, POLL_MS);
      };
      void tick();
    };

    socket = new WebSocket(wsUrl(`/ws/jobs/${jobId}`));
    socket.onopen = () => setState((s) => (s.status === "connecting" ? { ...s, status: "live" } : s));
    socket.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      switch (m.type) {
        case "progress": setState((s) => ({ ...s, status: s.status === "connecting" ? "live" : s.status, progress: m, warnings: m.warnings ?? [] })); break;
        case "detections": setState((s) => ({ ...s, detections: m })); break;
        case "frame": setState((s) => ({ ...s, previewUrl: `data:image/jpeg;base64,${m.frame_b64}` })); break;
        case "incident":
          setState((s) => (s.incidents.some((i) => i.id === m.incident_id) ? s : { ...s, incidents: [toLive(m), ...s.incidents] }));
          break;
        case "clip_ready":
          setState((s) => ({ ...s, incidents: s.incidents.map((i) => (i.id === m.incident_id ? { ...i, clip_url: m.clip_url } : i)) }));
          break;
        case "done": finished.current = true; setState((s) => ({ ...s, status: "done", warnings: m.warnings ?? s.warnings })); break;
        case "error":
          finished.current = true;
          if (m.message === "Unknown job.") void finishFromApi(jobId);          // server restarted: read the saved result
          else setState((s) => ({ ...s, status: "error", error: m.message, retryable: !!m.retryable }));
          break;
      }
    };
    socket.onclose = () => { if (alive && !finished.current) startPolling(); };      // dropped mid-run: keep following by polling
    socket.onerror = () => { if (alive && !finished.current) startPolling(); };

    return () => { alive = false; window.clearTimeout(poll); socket?.close(); };
  }, [jobId, attempt, finishFromApi]);   // `attempt` changes after a Retry, so the same job id reconnects

  return state;
}

export function useUpload(id: string | null, refreshKey: unknown = 0) {
  const [upload, setUpload] = useState<UploadView | null>(null);
  const [loading, setLoading] = useState(!!id);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    if (!id) { setUpload(null); setLoading(false); return; }
    let alive = true;
    setLoading(true); setError(null);
    api.get<UploadView>(`/api/uploads/${id}`)
      .then((u) => alive && setUpload(u))
      .catch((e) => alive && setError(e.message || "Could not load this job."))
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [id, refreshKey, nonce]);
  return { upload, loading, error, refetch: () => setNonce((n) => n + 1) };
}
