/**
 * live.ts — pure logic for the Live Monitoring player. No React, no DOM, so every rule
 * (which boxes belong to this video time, where they land on a letterboxed video, when
 * a countdown ends) is unit-tested.
 */

/** [trackId, class, confidence|null, x1, y1, x2, y2, flagged(0|1)] — boxes are in ANALYSIS-frame pixels. */
export type TrackRow = [number, string, number | null, number, number, number, number, 0 | 1];
export interface TrackFrame { t: number; f: number; w: number; h: number; k: TrackRow[] }

export interface DrawBox {
  id: number; cls: string;
  /** null when the source has no model confidence (the simulated demo): never shown as a number. */
  confidence: number | null;
  x1: number; y1: number; x2: number; y2: number;
  flagged: boolean;
}
export interface BoxesAtTime { boxes: DrawBox[]; frameW: number; frameH: number; age: number }

/** Boxes older than this (seconds) are NOT drawn: a stale box on a moving video would be a lie. */
export const MAX_BOX_AGE = 0.35;

/** Index of the last frame with frame.t <= t, or -1. `frames` must be sorted by t (binary search). */
export function frameIndexAt(frames: TrackFrame[], t: number): number {
  let lo = 0, hi = frames.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].t <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

const rowToBox = (r: TrackRow): DrawBox =>
  ({ id: r[0], cls: r[1], confidence: r[2], x1: r[3], y1: r[4], x2: r[5], y2: r[6], flagged: r[7] === 1 });

/** The boxes to draw at video time `t`. Between two analysed frames, boxes of the same track id are
 * interpolated so they glide instead of jumping. Returns null when there is nothing trustworthy to show. */
export function boxesAt(frames: TrackFrame[], t: number, maxAge = MAX_BOX_AGE): BoxesAtTime | null {
  const i = frameIndexAt(frames, t);
  if (i < 0) return null;
  const a = frames[i];
  const age = t - a.t;
  if (age > maxAge) return null;
  const next = frames[i + 1];
  const boxes = a.k.map(rowToBox);
  if (next && next.t > a.t && next.t - a.t <= maxAge * 2 && age > 0) {
    const k = age / (next.t - a.t);
    const later = new Map(next.k.map((r) => [r[0], r]));
    for (const b of boxes) {
      const n = later.get(b.id);
      if (!n) continue;                                   // track vanished: hold its last position
      b.x1 += (n[3] - b.x1) * k; b.y1 += (n[4] - b.y1) * k;
      b.x2 += (n[5] - b.x2) * k; b.y2 += (n[6] - b.y2) * k;
    }
  }
  return { boxes, frameW: a.w, frameH: a.h, age };
}

export interface FitRect { x: number; y: number; width: number; height: number; scale: number }

/** Where a `srcW x srcH` picture lands inside a `boxW x boxH` area with object-fit: contain. */
export function fitRect(boxW: number, boxH: number, srcW: number, srcH: number): FitRect {
  if (!(boxW > 0 && boxH > 0 && srcW > 0 && srcH > 0)) return { x: 0, y: 0, width: 0, height: 0, scale: 0 };
  const scale = Math.min(boxW / srcW, boxH / srcH);
  const width = srcW * scale, height = srcH * scale;
  return { x: (boxW - width) / 2, y: (boxH - height) / 2, width, height, scale };
}

export function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const mm = h ? String(m).padStart(2, "0") : String(m);
  return `${h ? h + ":" : ""}${mm}:${String(sec).padStart(2, "0")}`;
}

export type SourceType = "webcam" | "uploaded_video" | "simulated_demo";
export const SOURCE_LABEL: Record<SourceType, string> = {
  webcam: "WEBCAM", uploaded_video: "UPLOADED VIDEO", simulated_demo: "SIMULATED DEMO",
};

/** Whole seconds left until `deadline` (ms since epoch); 0 once it has passed. */
export function remainingSeconds(deadline: number, now: number): number {
  return Math.max(0, Math.ceil((deadline - now) / 1000));
}

/** A boolean-ish confidence label: a number, or an explicit reason (never a made-up value). */
export function confidenceText(c: number | null | undefined): string {
  return c == null ? "Not available" : `${Math.round(c * 100)}%`;
}
