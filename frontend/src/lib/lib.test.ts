import { describe, expect, it } from "vitest";
import { parseServerDate, timeAgo } from "./time";
import { HealthPayload, summarizeHealth } from "./health";
import { NAV_ITEMS, breadcrumbsFor, findNav } from "./nav";
import { SHORTCUTS } from "./shortcuts";

describe("time", () => {
  it("the test environment really is UTC+5:30 (otherwise these tests prove nothing)", () => {
    expect(new Date("2026-12-16T10:00:00Z").getHours()).toBe(15);
    expect(new Date("2026-12-16T10:00:00").getHours()).toBe(10);   // naive string => local: the bug we avoid
  });
  it("treats a zone-less server timestamp as UTC, never local time", () => {
    expect(parseServerDate("2026-12-16T10:00:00")!.toISOString()).toBe("2026-12-16T10:00:00.000Z");
    expect(parseServerDate("2026-12-16T10:00:00.250Z")!.getTime()).toBe(Date.parse("2026-12-16T10:00:00.250Z"));
    expect(parseServerDate("2026-12-16T15:30:00+05:30")!.toISOString()).toBe("2026-12-16T10:00:00.000Z");
  });
  it("is honest about missing or invalid values", () => {
    expect(parseServerDate(null)).toBeNull();
    expect(parseServerDate("garbage")).toBeNull();
    expect(timeAgo(null)).toBe("Not available");
  });
  it("formats relative times", () => {
    const now = Date.parse("2026-12-16T10:00:00Z");
    expect(timeAgo("2026-12-16T09:59:58Z", now)).toBe("just now");
    expect(timeAgo("2026-12-16T09:59:15Z", now)).toBe("45s ago");
    expect(timeAgo("2026-12-16T09:50:00Z", now)).toBe("10 min ago");
    expect(timeAgo("2026-12-16T07:00:00Z", now)).toBe("3 h ago");
    expect(timeAgo("2026-12-14T10:00:00Z", now)).toBe("2 d ago");
  });
});

const healthy = (): HealthPayload => ({
  backend: { ok: true }, database: { ok: true }, model: { loaded: true, error: null, name: "yolov8n" },
  processing: { active_job: null, queued_jobs: 0, last_fps: 11.2, last_fps_note: null },
  cpu: { available: true, percent: 35 }, disk: { free_gb: 120, low: false },
  clips_playable_in_browser: { available: true, note: null }, telegram: { configured: false },
});

describe("summarizeHealth", () => {
  it("healthy", () => expect(summarizeHealth(healthy(), false).overall).toBe("healthy"));
  it("loading before the first answer", () => expect(summarizeHealth(null, false).overall).toBe("loading"));
  it("offline when the request fails", () => expect(summarizeHealth(null, true).overall).toBe("offline"));
  it("a model that is still loading is degraded, with a plain reason", () => {
    const h = healthy(); h.model.loaded = false;
    const s = summarizeHealth(h, false);
    expect(s.overall).toBe("degraded");
    expect(s.rows.find((r) => r.id === "model")!.text).toMatch(/still loading/i);
  });
  it("a model error and a database error are problems", () => {
    const h = healthy(); h.model.error = "weights missing";
    expect(summarizeHealth(h, false).rows.find((r) => r.id === "model")!.state).toBe("bad");
    const d = healthy(); d.database.ok = false;
    expect(summarizeHealth(d, false).overall).toBe("degraded");
  });
  it("never invents a number: missing FPS and CPU say 'Not available' with the reason", () => {
    const h = healthy();
    h.processing.last_fps = null; h.processing.last_fps_note = "Not available: no video has been processed since the server started.";
    h.cpu = { available: false, reason: "psutil is not installed" };
    const rows = summarizeHealth(h, false).rows;
    expect(rows.find((r) => r.id === "fps")).toMatchObject({ state: "na", text: expect.stringContaining("no video has been processed") });
    expect(rows.find((r) => r.id === "cpu")!.text).toBe("Not available: psutil is not installed");
  });
  it("a saturated CPU is shown as a warning but never makes the system 'Degraded'", () => {
    const h = healthy(); h.cpu.percent = 100;
    const idle = summarizeHealth(h, false);
    expect(idle.rows.find((r) => r.id === "cpu")!.state).toBe("warn");
    expect(idle.overall).toBe("healthy");
    h.processing.active_job = "abc";
    expect(summarizeHealth(h, false).rows.find((r) => r.id === "cpu")!.text).toMatch(/expected while a video is being analysed/);
  });
  it("low disk space does degrade the system", () => {
    const h = healthy(); h.disk = { free_gb: 0.4, low: true };
    const s = summarizeHealth(h, false);
    expect(s.overall).toBe("degraded");
    expect(s.rows.find((r) => r.id === "disk")!.text).toMatch(/Evidence clips may fail/);
  });
});

describe("navigation config", () => {
  it("has unique paths and unique shortcut keys", () => {
    expect(new Set(NAV_ITEMS.map((i) => i.to)).size).toBe(NAV_ITEMS.length);
    expect(new Set(NAV_ITEMS.map((i) => i.key)).size).toBe(NAV_ITEMS.length);
  });
  it("breadcrumbs are Group > Page", () => {
    expect(breadcrumbsFor("/incidents").map((c) => c.label)).toEqual(["Manage", "Incidents"]);
    expect(findNav("/incidents/anything")?.label).toBe("Incidents");
  });
  it("every nav item has a shortcut entry", () => {
    for (const i of NAV_ITEMS) expect(SHORTCUTS.some((s) => s.id === `go:${i.to}`)).toBe(true);
  });
});
