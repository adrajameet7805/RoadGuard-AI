import { render } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import type { ReactNode } from "react";
import { ThemeProvider } from "@/components/layout/ThemeProvider";
import { ToastProvider } from "@/components/ui/Toast";
import { vi } from "vitest";
import { AppShell } from "@/components/layout/AppShell";
import type { Incident } from "@/lib/types";
import type { HealthPayload } from "@/lib/health";

export function incident(over: Partial<Incident> = {}): Incident {
  return {
    id: "abc123def456", created_at: new Date(Date.now() - 120_000).toISOString().replace("Z", ""),
    confidence: 95, severity: "High", triggered_rules: ["collision_overlap"], explanation: null,
    track_ids: [1, 2], class_names: ["car", "car"], video_source: "crash.mp4", frame_index: 34,
    video_timestamp_seconds: 1.1, location_lat: 23.0225, location_lng: 72.5714, location_label: "Ashram Road",
    snapshot_path: null, clip_path: null, status: "pending_review", reviewed_at: null,
    short_label: "overlap + speed drop + sudden stop", is_sample: false, ...over,
  };
}

export function health(over: Partial<HealthPayload> = {}): HealthPayload {
  return {
    backend: { ok: true }, database: { ok: true }, model: { loaded: true, error: null, name: "yolov8n" },
    processing: { active_job: null, queued_jobs: 0, last_fps: null, last_fps_note: "Not available: no video has been processed since the server started." },
    cpu: { available: true, percent: 20 }, disk: { free_gb: 50, low: false },
    clips_playable_in_browser: { available: true, note: null }, telegram: { configured: false }, ...over,
  };
}

type Handler = (url: URL, init?: RequestInit) => unknown | Promise<unknown>;
export interface ApiMock { calls: { method: string; path: string; search: string; body?: string }[]; set: (path: string, h: Handler) => void }

/** Replaces fetch. Handlers are matched on pathname; a handler may return a value, or throw / return an Error to fail. */
export function mockApi(initial: Record<string, Handler | unknown> = {}): ApiMock {
  const handlers = new Map<string, Handler>();
  const defaults: Record<string, unknown> = {
    "/api/config": { values: { theme: "dark", notification_sound: false }, specs: [] },
    "/api/system/health": health(),
    "/api/incidents": { items: [], total: 0, page: 1, page_size: 8 },
    "/api/cameras": [],
  };
  for (const [k, v] of Object.entries({ ...defaults, ...initial })) handlers.set(k, typeof v === "function" ? (v as Handler) : () => v);
  const mock: ApiMock = { calls: [], set: (p, h) => handlers.set(p, h) };

  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), "http://localhost");
    mock.calls.push({ method: init?.method ?? "GET", path: url.pathname, search: url.search, body: init?.body as string | undefined });
    const h = handlers.get(url.pathname);
    if (!h) return new Response("not found", { status: 404 });
    const out = await h(url, init);
    if (out instanceof Response) return out;
    if (out instanceof Error) return new Response(out.message, { status: 500 });
    return new Response(JSON.stringify(out), { status: 200, headers: { "content-type": "application/json" } });
  }));
  return mock;
}

export function Where() {
  const l = useLocation();
  return <div data-testid="where">{l.pathname + l.search}</div>;
}

export function renderShell(route = "/dashboard") {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <Routes>
        <Route element={<AppShell />}>
          <Route path="*" element={<Where />} />
        </Route>
      </Routes>
    </MemoryRouter>
  );
}


/** A page inside the providers it needs (router, theme, toasts), without the whole shell. */
export function renderPage(ui: ReactNode, route = "/") {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <ThemeProvider><ToastProvider>{ui}<Where /></ToastProvider></ThemeProvider>
    </MemoryRouter>
  );
}

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
export const apiError = (status: number, detail: string) => json({ detail }, status);

export function setChartColors() {
  const r = document.documentElement.style;
  r.setProperty("--c-danger", "239 68 68"); r.setProperty("--c-success", "16 185 129");
  r.setProperty("--c-primary", "59 130 246"); r.setProperty("--c-warning", "245 158 11");
  r.setProperty("--c-border", "38 52 73"); r.setProperty("--c-muted", "148 163 184");
  r.setProperty("--c-elevated", "23 34 53"); r.setProperty("--c-text", "248 250 252"); r.setProperty("--c-text-2", "203 213 225");
}

/** A scripted XMLHttpRequest for pages that use uploadVideo() (real byte progress needs XHR,
 * not fetch). Call stubXHR() once per test (as a block statement — see its own note on why),
 * then drive the request through FakeXHR.last. */
export class FakeXHR {
  static instances: FakeXHR[] = [];
  status = 0; responseText = ""; sent: FormData | null = null; opened: [string, string] | null = null;
  upload: { onprogress: ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null; onerror: (() => void) | null = null; onabort: (() => void) | null = null;
  constructor() { FakeXHR.instances.push(this); }
  open(m: string, u: string) { this.opened = [m, u]; }
  send(f: FormData) { this.sent = f; }
  abort() { this.onabort?.(); }
  respond(status: number, body: unknown) { this.status = status; this.responseText = typeof body === "string" ? body : JSON.stringify(body); this.onload?.(); }
  static get last() { return FakeXHR.instances[FakeXHR.instances.length - 1]; }
}
/** Call this as `beforeEach(() => { stubXHR(); })`, NOT `beforeEach(() => stubXHR())`: the
 * second form's arrow function implicitly RETURNS stubXHR()'s return value, and Vitest treats a
 * function returned from a beforeEach/afterEach/test as a teardown callback to invoke bare
 * (no `new`) after the test — which, since this returns the FakeXHR class itself, calls it as
 * `FakeXHR()` and throws exactly the "cannot be invoked without 'new'" error this comment is
 * here to head off. */
export function stubXHR() {
  FakeXHR.instances = [];
  (globalThis as unknown as { XMLHttpRequest: unknown }).XMLHttpRequest = FakeXHR;
  return FakeXHR;
}

export function uploadView(over: Record<string, unknown> = {}) {
  const stages = (s: string[]) => ["Uploaded", "Validation", "Frame extraction", "Vehicle detection", "Accident analysis", "Report generation"]
    .map((label, i) => ({ key: `s${i}`, label, status: s[i] ?? "pending", detail: "" }));
  return {
    id: "job1", original_filename: "crash.mp4", status: "processing", stage: "analysing", source_type: "uploaded_video", is_sample: false,
    location_lat: 23.0225, location_lng: 72.5714, location_label: "Ashram Road", frames_total: 200, frames_processed: 0,
    detections_count: 0, incidents_found: 0, avg_fps: null, error_message: null, created_at: new Date().toISOString(),
    completed_at: null, stages: stages(["done", "done", "active", "active", "active"]), live: null, queue_position: 0, retryable: false, ...over,
  };
}

export function progressMsg(over: Record<string, unknown> = {}) {
  return {
    type: "progress", phase: "analysing", frames_total: 200, frames_read: 84, frames_processed: 42, detections: 77, incidents: 0,
    fps: 11.5, fps_avg: 10.2, percent: 42, eta_seconds: 12, elapsed_seconds: 8, queue_position: null, warnings: [],
    stages: ["Uploaded", "Validation", "Frame extraction", "Vehicle detection", "Accident analysis", "Report generation"].map((label, i) => ({
      key: `s${i}`, label, status: i < 2 ? "done" : i < 5 ? "active" : "pending", detail: i === 2 ? "84 of 200 frames read" : "" })),
    ...over,
  };
}

export function incidentMsg(over: Record<string, unknown> = {}) {
  return {
    type: "incident", incident_id: "i1", severity: "High", confidence: 95, short_label: "overlap + speed drop + sudden stop",
    rules: ["collision_overlap", "sudden_speed_drop", "stopped_after_high_speed"],
    explanation: "The system flagged 2 cars. Their outlines overlapped, which usually means contact.",
    timestamp_seconds: 7.4, onset_seconds: 6.7, snapshot_url: "/media/snapshots/i1.jpg", status: "pending_review",
    source_type: "uploaded_video", is_sample: false, created_at: new Date().toISOString(),
    location: { lat: 23.0225, lng: 72.5714, label: "Ashram Road" }, ...over,
  };
}

/** Fake clock for countdown tests: setTimeout/setInterval/Date only. (Faking requestAnimationFrame as well
 * would freeze the video player's draw loop.) Time still advances by itself, so userEvent keeps working. */
export function useFakeClock() {
  vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
}

export function overviewData(over: Record<string, unknown> = {}) {
  return {
    include_sample: true,
    kpis: { total_incidents: 3, high_severity: 2, videos_processed: 2, avg_confidence: 85, avg_confidence_note: "Rule score from the multi-signal engine (0-100). It is not a probability." },
    severity: { Low: 0, Medium: 1, High: 2 }, status: { pending_review: 2, confirmed: 1, false_alarm: 0, unverified: 0 },
    trend: Array.from({ length: 14 }, (_, i) => ({ date: `2026-12-${String(i + 3).padStart(2, "0")}`, count: i === 13 ? 3 : 0 })),
    hourly: Array.from({ length: 24 }, (_, h) => ({ hour: h, count: h === 13 ? 3 : 0 })),
    hourly_basis: "Hour of day (your local time) when the incident was DETECTED, not when the footage was recorded.",
    recent: [incident({ id: "r1", is_sample: true, short_label: "overlap + sudden stop", status: "pending_review" }), incident({ id: "r2", severity: "Medium", short_label: "speed drop + sharp turn", status: "confirmed", location_label: "CG Road" })],
    performance: { videos_analysed: 2, frames_analysed: 451, detections: 1500, avg_fps: 28.4, avg_fps_note: null, incidents_per_video: 1.5,
      accuracy: { available: false, reason: "No evaluation has been run. Precision, recall and F1 are only reported from evaluate.py run on a labelled test set; they cannot be measured from ordinary uploads." } },
    sample: { incidents: 2, uploads: 1 }, latest_upload: null, ...over,
  };
}
