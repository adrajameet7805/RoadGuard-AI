import type { Incident, IncidentStatus, Severity } from "./types";
import type { SourceType } from "./live";
import type { LiveIncident } from "@/hooks/useUploadJob";
import { mediaUrl } from "./api";

/** One shape for "an incident the operator reviews", whether it just arrived over the
 * WebSocket or was loaded from the database. */
export interface AlertData {
  id: string; severity: Severity; confidence: number; shortLabel: string; rules: string[];
  explanation: string | null; snapshotUrl: string | null; clipUrl: string | null;
  onsetSeconds: number | null; createdAt: string; status: IncidentStatus; isSample: boolean;
  locationLabel: string | null; sourceType: SourceType | null;
}

export const RULE_LABELS: Record<string, string> = {
  collision_overlap: "Overlap", sudden_speed_drop: "Speed drop",
  stopped_after_high_speed: "Sudden stop", abrupt_direction_change: "Sharp turn",
};

export function fromLive(i: LiveIncident): AlertData {
  return {
    id: i.id, severity: i.severity, confidence: i.confidence, shortLabel: i.short_label, rules: i.rules,
    explanation: i.explanation, snapshotUrl: mediaUrl(i.snapshot_url), clipUrl: mediaUrl(i.clip_url), onsetSeconds: i.onset_seconds,
    createdAt: i.created_at, status: (i.status as IncidentStatus) ?? "pending_review", isSample: i.is_sample,
    locationLabel: i.location.label, sourceType: i.source_type,
  };
}

export function fromIncident(i: Incident): AlertData {
  return {
    id: i.id, severity: i.severity, confidence: i.confidence,
    shortLabel: i.short_label ?? i.triggered_rules.map((r) => RULE_LABELS[r] ?? r).join(" + "),
    rules: i.triggered_rules, explanation: i.plain_explanation ?? null, snapshotUrl: mediaUrl(i.snapshot_url),
    clipUrl: mediaUrl(i.clip_url), onsetSeconds: i.onset_timestamp_seconds ?? i.video_timestamp_seconds ?? null,
    createdAt: i.created_at, status: i.status, isSample: !!i.is_sample, locationLabel: i.location_label,
    sourceType: i.source_type ?? null,
  };
}

/** Pending incidents first, then the newest. Used to pick which one to show in the alert panel. */
export function pickActive(alerts: AlertData[], status: (a: AlertData) => IncidentStatus): AlertData | null {
  const pending = alerts.filter((a) => status(a) === "pending_review");
  const pool = pending.length ? pending : alerts;
  return pool.length ? [...pool].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0] : null;
}

// ---------------------------------------------------------------- location form
export interface LocationInput { mode: "camera" | "coords"; cameraId: string; lat: string; lng: string; label: string }
export type LocationPayload =
  | { camera_id: string; location_label?: string }
  | { location_lat: number; location_lng: number; location_label?: string };
export type LocationResult =
  | { ok: true; value: LocationPayload }
  | { ok: false; errors: Partial<Record<"camera" | "lat" | "lng", string>> };

const num = (s: string) => (s.trim() === "" ? NaN : Number(s.trim()));

/** A location is REQUIRED and is never guessed: a camera, or typed latitude + longitude. */
export function validateLocation(v: LocationInput): LocationResult {
  const label = v.label.trim() || undefined;
  if (v.mode === "camera") {
    return v.cameraId ? { ok: true, value: { camera_id: v.cameraId, ...(label && { location_label: label }) } }
      : { ok: false, errors: { camera: "Choose a camera, or switch to entering coordinates." } };
  }
  const errors: Partial<Record<"lat" | "lng", string>> = {};
  const lat = num(v.lat), lng = num(v.lng);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) errors.lat = "Latitude must be a number between -90 and 90.";
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) errors.lng = "Longitude must be a number between -180 and 180.";
  return Object.keys(errors).length ? { ok: false, errors }
    : { ok: true, value: { location_lat: lat, location_lng: lng, ...(label && { location_label: label }) } };
}
