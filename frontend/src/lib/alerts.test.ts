import { describe, expect, it } from "vitest";
import { AlertData, fromIncident, fromLive, pickActive, validateLocation } from "./alerts";
import { incident } from "@/test/utils";

const loc = (o: Partial<Parameters<typeof validateLocation>[0]> = {}) =>
  validateLocation({ mode: "coords", cameraId: "", lat: "", lng: "", label: "", ...o });

describe("validateLocation (a location is required and never guessed)", () => {
  it("rejects an empty form with a message per field", () => {
    const r = loc(); expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errors)).toEqual(["lat", "lng"]);
  });
  it.each([["95", "10", "lat"], ["-91", "10", "lat"], ["abc", "10", "lat"], ["10", "181", "lng"], ["10", "", "lng"], ["", "10", "lat"]])(
    "lat=%s lng=%s -> error on %s", (lat, lng, field) => {
      const r = loc({ lat, lng }); expect(r.ok).toBe(false);
      if (!r.ok) expect(r.errors).toHaveProperty(field);
    });
  it("accepts typed coordinates, trims, and keeps an optional label", () => {
    expect(loc({ lat: " 23.0225 ", lng: "72.5714", label: " Ashram Road " }))
      .toEqual({ ok: true, value: { location_lat: 23.0225, location_lng: 72.5714, location_label: "Ashram Road" } });
    expect(loc({ lat: "0", lng: "0" })).toEqual({ ok: true, value: { location_lat: 0, location_lng: 0 } });   // 0 is a real coordinate
  });
  it("camera mode needs a camera", () => {
    expect(loc({ mode: "camera" }).ok).toBe(false);
    expect(loc({ mode: "camera", cameraId: "c1" })).toEqual({ ok: true, value: { camera_id: "c1" } });
  });
});

describe("alert conversion", () => {
  it("an old incident without an explanation stays honest (null, not invented)", () => {
    const a = fromIncident(incident({ plain_explanation: undefined, short_label: undefined, triggered_rules: ["collision_overlap", "stopped_after_high_speed"] }));
    expect(a.explanation).toBeNull();
    expect(a.shortLabel).toBe("Overlap + Sudden stop");
  });
  it("uses the onset time for seeking and keeps sample flag", () => {
    const a = fromIncident(incident({ onset_timestamp_seconds: 6.7, video_timestamp_seconds: 9, is_sample: true }));
    expect(a.onsetSeconds).toBe(6.7); expect(a.isSample).toBe(true);
  });
  it("converts a live WebSocket incident", () => {
    const a = fromLive({ id: "x", severity: "Medium", confidence: 65, short_label: "a", rules: ["sudden_speed_drop"], explanation: "e", snapshot_url: null,
      clip_url: null, timestamp_seconds: 2, onset_seconds: 1.5, created_at: "2026-12-16T10:00:00Z", status: "pending_review", source_type: "webcam",
      is_sample: false, location: { lat: 1, lng: 2, label: "L" }, fresh: true, receivedAt: 0 });
    expect(a).toMatchObject({ id: "x", onsetSeconds: 1.5, locationLabel: "L", sourceType: "webcam" });
  });
});

describe("pickActive", () => {
  const mk = (id: string, createdAt: string, status: AlertData["status"]): AlertData =>
    ({ ...fromIncident(incident({ id, status, created_at: createdAt })) });
  const list = [mk("old-pending", "2026-12-16T10:00:00Z", "pending_review"), mk("new-done", "2026-12-16T12:00:00Z", "confirmed"), mk("new-pending", "2026-12-16T11:00:00Z", "pending_review")];
  it("prefers the newest PENDING incident", () => expect(pickActive(list, (a) => a.status)?.id).toBe("new-pending"));
  it("falls back to the newest of any status", () => expect(pickActive([list[1], mk("z", "2026-12-16T09:00:00Z", "false_alarm")], (a) => a.status)?.id).toBe("new-done"));
  it("respects decisions made on screen (status override)", () =>
    expect(pickActive(list, (a) => (a.id === "new-pending" ? "confirmed" : a.status))?.id).toBe("old-pending"));
  it("is null when there is nothing", () => expect(pickActive([], (a) => a.status)).toBeNull());
});
