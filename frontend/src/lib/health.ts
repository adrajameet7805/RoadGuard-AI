/** Turns the backend's /api/system/health payload into what the topbar shows.
 * Pure function, so every rule is unit-tested. Anything unmeasurable says why. */
export interface HealthPayload {
  backend: { ok: boolean };
  database: { ok: boolean; error?: string };
  model: { loaded: boolean; error: string | null; name: string | null };
  processing: { active_job: string | null; queued_jobs: number; last_fps: number | null; last_fps_note: string | null };
  cpu: { available: boolean; percent?: number; reason?: string };
  disk: { free_gb: number; low: boolean };
  clips_playable_in_browser: { available: boolean; note: string | null };
  telegram: { configured: boolean };
  discord?: { configured: boolean; enabled?: boolean };
}

export type RowState = "ok" | "warn" | "bad" | "na";
export interface HealthRow { id: string; label: string; state: RowState; text: string }
export type Overall = "healthy" | "degraded" | "offline" | "loading";
export interface HealthSummary { overall: Overall; headline: string; rows: HealthRow[] }

export function summarizeHealth(h: HealthPayload | null, failed: boolean): HealthSummary {
  if (failed) {
    return { overall: "offline", headline: "Backend unreachable", rows: [
      { id: "backend", label: "Backend", state: "bad", text: "Not reachable. Is the API running on port 8000?" }] };
  }
  if (!h) return { overall: "loading", headline: "Checking system", rows: [] };

  const rows: HealthRow[] = [
    { id: "backend", label: "Backend", state: h.backend.ok ? "ok" : "bad", text: h.backend.ok ? "Running" : "Not responding" },
    { id: "database", label: "Database", state: h.database.ok ? "ok" : "bad", text: h.database.ok ? "Connected" : `Error (${h.database.error ?? "unknown"})` },
    h.model.error
      ? { id: "model", label: "Detection model", state: "bad", text: h.model.error }
      : h.model.loaded
        ? { id: "model", label: "Detection model", state: "ok", text: `${h.model.name ?? "Model"} loaded` }
        : { id: "model", label: "Detection model", state: "warn", text: "Still loading. The first analysis will start once it is ready." },
    { id: "processing", label: "Video processing", state: "ok",
      text: h.processing.active_job ? `Analysing a video (${h.processing.queued_jobs} waiting)`
        : h.processing.queued_jobs ? `${h.processing.queued_jobs} waiting` : "Idle" },
    h.processing.last_fps != null
      ? { id: "fps", label: "Processing FPS", state: "ok", text: `${h.processing.last_fps.toFixed(1)} FPS (last video)` }
      : { id: "fps", label: "Processing FPS", state: "na", text: h.processing.last_fps_note ?? "Not available" },
    h.cpu.available && h.cpu.percent != null
      ? { id: "cpu", label: "CPU", state: h.cpu.percent > 90 ? "warn" : "ok",
          text: `${Math.round(h.cpu.percent)}% in use${h.cpu.percent > 90 && h.processing.active_job ? " (expected while a video is being analysed)" : ""}` }
      : { id: "cpu", label: "CPU", state: "na", text: `Not available: ${h.cpu.reason ?? "unknown reason"}` },
    { id: "disk", label: "Disk space", state: h.disk.low ? "warn" : "ok", text: `${h.disk.free_gb} GB free${h.disk.low ? ". Evidence clips may fail to save." : ""}` },
    { id: "clips", label: "Clip playback", state: h.clips_playable_in_browser.available ? "ok" : "warn",
      text: h.clips_playable_in_browser.available ? "H.264 encoding available" : (h.clips_playable_in_browser.note ?? "Unavailable") },
    { id: "telegram", label: "Telegram alerts", state: "na", text: h.telegram.configured ? "Configured (turn on in Settings)" : "Not configured (optional)" },
    ...(h.discord && (h.discord.configured || h.discord.enabled)
      ? [{
          id: "discord",
          label: "Discord alerts",
          state: (h.discord.configured ? "ok" : "warn") as RowState,
          text: h.discord.configured ? "Configured via server env" : "Enabled without DISCORD_WEBHOOK_URL",
        }]
      : []),
  ];

  // CPU is shown but never decides the overall status: YOLO is SUPPOSED to use all
  // cores while it analyses a video, so 100% CPU is normal, not a fault.
  const decisive = rows.filter((r) => r.id !== "cpu");
  const bad = decisive.find((r) => r.state === "bad");
  const warn = decisive.find((r) => r.state === "warn");
  if (bad) return { overall: "degraded", headline: `${bad.label}: problem`, rows };
  if (warn) return { overall: "degraded", headline: warn.id === "model" ? "Model loading" : `${warn.label}: attention`, rows };
  return { overall: "healthy", headline: "All systems operational", rows };
}
