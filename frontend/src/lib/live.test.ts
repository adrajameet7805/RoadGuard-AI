import { describe, expect, it } from "vitest";
import { boxesAt, confidenceText, fitRect, formatClock, frameIndexAt, remainingSeconds, TrackFrame } from "./live";

const frame = (t: number, rows: TrackFrame["k"]): TrackFrame => ({ t, f: Math.round(t * 30), w: 640, h: 360, k: rows });
const car = (id: number, x: number, flagged: 0 | 1 = 0): TrackFrame["k"][number] => [id, "car", 0.9, x, 100, x + 60, 130, flagged];
const frames = [frame(0, [car(1, 0)]), frame(0.2, [car(1, 20)]), frame(0.4, [car(1, 40), car(2, 300, 1)]), frame(1.5, [car(1, 300)])];

describe("frameIndexAt (binary search)", () => {
  it.each([[-1, -1], [0, 0], [0.1, 0], [0.2, 1], [0.39, 1], [0.4, 2], [1.49, 2], [1.5, 3], [99, 3]])("t=%s -> %s", (t, i) =>
    expect(frameIndexAt(frames, t)).toBe(i));
  it("empty list", () => expect(frameIndexAt([], 1)).toBe(-1));
});

describe("boxesAt", () => {
  it("returns the frame's boxes and its size", () => {
    const r = boxesAt(frames, 0.2)!;
    expect(r.boxes.map((b) => b.id)).toEqual([1]);
    expect([r.frameW, r.frameH]).toEqual([640, 360]);
  });
  it("interpolates a track that exists in both neighbouring frames (smooth, not jumpy)", () => {
    const r = boxesAt(frames, 0.3)!;                      // halfway between x=20 and x=40
    expect(r.boxes[0].x1).toBeCloseTo(30, 5);
    expect(r.boxes[0].x2).toBeCloseTo(90, 5);
  });
  it("holds a track that has no match in the next frame instead of inventing movement", () => {
    const r = boxesAt([frame(0, [car(7, 50)]), frame(0.2, [])], 0.1)!;
    expect(r.boxes[0].x1).toBe(50);
  });
  it("never draws STALE boxes: after a gap the answer is 'nothing', not the last position", () => {
    expect(boxesAt(frames, 0.4 + 0.30)).not.toBeNull();   // 0.30 s old: still fine
    expect(boxesAt(frames, 0.4 + 0.5)).toBeNull();        // 0.5 s old: dropped
    expect(boxesAt(frames, 1.45)).toBeNull();
  });
  it("is null before the first analysed frame and with no frames", () => {
    expect(boxesAt([frame(2, [car(1, 0)])], 1)).toBeNull();
    expect(boxesAt([], 0)).toBeNull();
  });
  it("keeps the flagged state (red box) and a null confidence for the simulated demo", () => {
    const r = boxesAt([frame(0, [[3, "truck", null, 1, 2, 3, 4, 1]])], 0)!;
    expect(r.boxes[0]).toMatchObject({ flagged: true, confidence: null, cls: "truck" });
  });
  it("does not mutate the stored frames while interpolating", () => {
    const before = JSON.stringify(frames); boxesAt(frames, 0.3); expect(JSON.stringify(frames)).toBe(before);
  });
});

describe("fitRect (object-fit: contain)", () => {
  it("pillarboxes a 16:9 picture in a squarer box", () => {
    const r = fitRect(800, 600, 640, 360);
    expect(r.width).toBe(800); expect(r.height).toBe(450); expect(r.x).toBe(0); expect(r.y).toBe(75); expect(r.scale).toBe(1.25);
  });
  it("letterboxes in a wider box", () => {
    const r = fitRect(1000, 300, 640, 360);
    expect(r.height).toBe(300); expect(r.width).toBeCloseTo(533.333, 2); expect(r.x).toBeCloseTo(233.333, 2); expect(r.y).toBe(0);
  });
  it("degenerate sizes give an empty rect (a canvas that is not laid out yet)", () => {
    expect(fitRect(0, 100, 640, 360).scale).toBe(0);
    expect(fitRect(100, 100, 0, 0).width).toBe(0);
  });
});

describe("formatting and countdown", () => {
  it.each([[0, "0:00"], [5.9, "0:05"], [65, "1:05"], [600, "10:00"], [3725, "1:02:05"], [NaN, "0:00"], [-3, "0:00"]])("clock %s -> %s", (s, out) =>
    expect(formatClock(s)).toBe(out));
  it("remainingSeconds rounds up and floors at zero", () => {
    expect(remainingSeconds(10_000, 0)).toBe(10); expect(remainingSeconds(10_000, 9_001)).toBe(1);
    expect(remainingSeconds(10_000, 10_000)).toBe(0); expect(remainingSeconds(10_000, 99_999)).toBe(0);
  });
  it("confidence is a number or an explicit 'Not available'", () => {
    expect(confidenceText(0.924)).toBe("92%"); expect(confidenceText(null)).toBe("Not available"); expect(confidenceText(undefined)).toBe("Not available");
  });
});
