import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef } from "react";
import { BoxesAtTime, fitRect } from "@/lib/live";
import { useChartColors } from "@/hooks/useChartColors";

export interface OverlayHandle { draw: (data: BoxesAtTime | null) => void }
interface Props { labels: boolean; className?: string }

/** Transparent canvas laid over a video / image. Boxes arrive in ANALYSIS-frame pixels and are mapped onto
 * wherever the picture really is inside the element (object-fit: contain leaves bars). Drawing is
 * imperative (called from the player's frame loop) so it never triggers a React re-render. */
export const TrackOverlay = forwardRef<OverlayHandle, Props>(function TrackOverlay({ labels, className }, ref) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const last = useRef<BoxesAtTime | null>(null);
  const colors = useChartColors();
  const colorRef = useRef(colors); colorRef.current = colors;
  const labelsRef = useRef(labels); labelsRef.current = labels;

  const paint = useCallback(() => {
    const c = canvas.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const w = c.clientWidth, h = c.clientHeight;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const data = last.current;
    if (!data) return;
    const fit = fitRect(w, h, data.frameW, data.frameH);
    ctx.font = "600 12px 'Inter Variable', system-ui, sans-serif";
    ctx.textBaseline = "middle";
    for (const b of data.boxes) {
      const x = fit.x + b.x1 * fit.scale, y = fit.y + b.y1 * fit.scale;
      const bw = (b.x2 - b.x1) * fit.scale, bh = (b.y2 - b.y1) * fit.scale;
      const color = b.flagged ? colorRef.current.danger : colorRef.current.success;     // red = danger, green = normal
      ctx.lineWidth = b.flagged ? 3 : 2;
      ctx.strokeStyle = color;
      ctx.strokeRect(x, y, bw, bh);
      if (!labelsRef.current) continue;
      const text = `#${b.id} ${b.cls}${b.confidence == null ? "" : ` ${Math.round(b.confidence * 100)}%`}`;
      const tw = ctx.measureText(text).width + 10;
      const ly = y - 20 < fit.y ? y : y - 20;                     // keep the label inside the picture
      ctx.fillStyle = color;
      ctx.fillRect(x - 1, ly, tw, 20);
      ctx.fillStyle = "#fff";
      ctx.fillText(text, x + 4, ly + 10);
    }
  }, []);

  useImperativeHandle(ref, () => ({ draw: (data) => { last.current = data; paint(); } }), [paint]);

  useEffect(() => {                                              // repaint when the element is resized or the theme flips
    const c = canvas.current;
    if (!c || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(paint);
    ro.observe(c);
    return () => ro.disconnect();
  }, [paint]);
  useEffect(paint, [colors, labels, paint]);

  return <canvas ref={canvas} aria-hidden="true" className={className ?? "pointer-events-none absolute inset-0 h-full w-full"} />;
});
