import { forwardRef, KeyboardEvent, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Loader2, Maximize2, Minimize2, Pause, Play, TriangleAlert } from "lucide-react";
import { TrackOverlay, OverlayHandle } from "./TrackOverlay";
import { boxesAt, formatClock, TrackFrame } from "@/lib/live";
import { useFullscreen } from "@/hooks/useFullscreen";
import { cn } from "@/lib/cn";
import type { Severity } from "@/lib/types";

export interface PlayerHandle { seek: (t: number) => void; currentTime: () => number }
export interface Marker { id: string; t: number; severity: Severity; label: string }

interface Props {
  src: string;
  frames: TrackFrame[];
  ensure: (t: number) => void;
  markers?: Marker[];
  onMarkerClick?: (id: string) => void;
  onTime?: (t: number) => void;
  /** Smaller controls for the Overview panel. */
  compact?: boolean;
}

const SPEEDS = [0.5, 1, 1.5, 2];
const markerColor: Record<Severity, string> = { Low: "bg-success", Medium: "bg-warning", High: "bg-danger" };
const SEEK_STEP = 5;

/** Video + boxes drawn in step with the video's own clock + the controls an operator needs.
 * Keyboard (when the player has focus): Space play/pause, ←/→ ±5 s, F fullscreen. */
export const LivePlayer = forwardRef<PlayerHandle, Props>(function LivePlayer(
  { src, frames, ensure, markers = [], onMarkerClick, onTime, compact }, ref) {
  const box = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const overlay = useRef<OverlayHandle>(null);
  const framesRef = useRef(frames); framesRef.current = frames;
  const ensureRef = useRef(ensure); ensureRef.current = ensure;
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [rate, setRate] = useState(1);
  const [showBoxes, setShowBoxes] = useState(true);
  const [labels, setLabels] = useState(true);
  const showRef = useRef(true); showRef.current = showBoxes;
  const fs = useFullscreen(box);

  const seek = (t: number) => {
    const v = video.current;
    if (!v) return;
    const max = Number.isFinite(v.duration) ? v.duration : Infinity;     // duration is NaN until metadata has loaded
    v.currentTime = Math.min(Math.max(0, t), max);
    setTime(v.currentTime);
  };
  useImperativeHandle(ref, () => ({ seek, currentTime: () => video.current?.currentTime ?? 0 }));

  const toggle = () => { const v = video.current; if (!v) return; if (v.paused) void v.play().catch(() => undefined); else v.pause(); };

  // Draw loop: at every screen refresh, show the boxes that belong to the video's CURRENT time.
  useEffect(() => {
    let raf = 0, lastKey = "", lastEnsure = -Infinity;    // -Infinity: the first request goes out immediately
    const loop = () => {
      const v = video.current;
      if (v) {
        const key = `${v.currentTime.toFixed(3)}|${framesRef.current.length}|${showRef.current}`;
        if (key !== lastKey) {
          lastKey = key;
          overlay.current?.draw(showRef.current ? boxesAt(framesRef.current, v.currentTime) : null);
        }
        const now = performance.now();
        if (now - lastEnsure > 500) { lastEnsure = now; ensureRef.current(v.currentTime); }   // load boxes ahead of playback
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== box.current && e.target !== video.current) return;      // buttons/sliders keep their own keys
    if (e.key === " ") { e.preventDefault(); toggle(); }
    else if (e.key === "ArrowRight") { e.preventDefault(); seek((video.current?.currentTime ?? 0) + SEEK_STEP); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); seek((video.current?.currentTime ?? 0) - SEEK_STEP); }
    else if (e.key.toLowerCase() === "f") { e.preventDefault(); void fs.toggle(); }
  };

  const btn = "flex size-8 items-center justify-center rounded-sm text-white hover:bg-white/15 disabled:opacity-40";
  const chip = (on: boolean) => cn("rounded-sm px-2 py-1 text-xs font-medium", on ? "bg-white/25 text-white" : "text-white/80 hover:bg-white/15");

  return (
    <div
      ref={box}
      tabIndex={0}
      role="group"
      aria-label="Video player. Space plays or pauses, left and right arrows skip 5 seconds, F toggles full screen."
      onKeyDown={onKeyDown}
      className={cn("group relative overflow-hidden bg-black", fs.active ? "h-screen w-screen" : compact ? "aspect-video rounded-md" : "aspect-video rounded-md")}
    >
      <video
        ref={video}
        src={src}
        preload="metadata"
        playsInline
        className="absolute inset-0 h-full w-full object-contain"
        onLoadedMetadata={(e) => { setDuration(e.currentTarget.duration); setReady(true); ensureRef.current(0); }}
        onTimeUpdate={(e) => { setTime(e.currentTarget.currentTime); onTime?.(e.currentTarget.currentTime); }}
        onSeeked={(e) => { setTime(e.currentTarget.currentTime); onTime?.(e.currentTarget.currentTime); }}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onError={() => setFailed(true)}
      />
      <TrackOverlay ref={overlay} labels={labels} />

      {!ready && !failed && (
        <div role="status" className="absolute inset-0 flex items-center justify-center gap-2 text-sm text-white/80">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Loading video...
        </div>
      )}
      {failed && (
        <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/80 px-6 text-center text-sm text-white">
          <TriangleAlert className="size-6 text-warning" aria-hidden="true" />
          <p className="font-medium">This browser cannot play this video.</p>
          <p className="max-w-md text-white/80">The file may use a codec browsers do not support (H.264 MP4 or WebM are safest) or may have been removed from the server. The analysis results below are still valid.</p>
        </div>
      )}

      <div className={cn("absolute inset-x-0 bottom-0 flex flex-col gap-1 bg-gradient-to-t from-black/80 to-transparent px-3 pb-2 pt-8 transition-opacity",
        playing && "md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100")}>
        <div className="relative h-5">
          {duration > 0 && markers.map((m) => (
            <button key={m.id} type="button" onClick={() => { seek(Math.max(0, m.t - 1)); onMarkerClick?.(m.id); }}
              aria-label={`Jump to ${m.severity} severity incident at ${formatClock(m.t)}: ${m.label}`}
              title={`${m.severity} · ${formatClock(m.t)}`}
              style={{ left: `${Math.min(100, (m.t / duration) * 100)}%` }}
              className={cn("absolute top-0 z-10 h-2 w-1.5 -translate-x-1/2 rounded-full ring-1 ring-black/60", markerColor[m.severity])} />
          ))}
          <input
            type="range" min={0} max={duration || 0} step={0.05} value={Math.min(time, duration || 0)}
            onChange={(e) => seek(Number(e.target.value))}
            aria-label="Seek"
            aria-valuetext={`${formatClock(time)} of ${formatClock(duration)}`}
            disabled={!ready}
            className="absolute inset-x-0 top-2 h-2 w-full cursor-pointer accent-white"
          />
        </div>
        <div className="flex items-center gap-1.5">
          <button type="button" onClick={toggle} disabled={!ready} aria-label={playing ? "Pause" : "Play"} className={btn}>
            {playing ? <Pause className="size-4" aria-hidden="true" /> : <Play className="size-4" aria-hidden="true" />}
          </button>
          <span className="numeric px-1 text-xs text-white" aria-hidden="true">{formatClock(time)} / {formatClock(duration)}</span>
          <span className="ml-auto flex items-center gap-1">
            {!compact && (
              <>
                <button type="button" aria-pressed={showBoxes} onClick={() => setShowBoxes((v) => !v)} className={chip(showBoxes)}>Boxes</button>
                <button type="button" aria-pressed={labels} onClick={() => setLabels((v) => !v)} className={chip(labels)} disabled={!showBoxes}>Labels</button>
                <label className="sr-only" htmlFor="player-speed">Playback speed</label>
                <select id="player-speed" value={rate} onChange={(e) => { const r = Number(e.target.value); setRate(r); if (video.current) video.current.playbackRate = r; }}
                  className="rounded-sm bg-white/15 px-1.5 py-1 text-xs text-white focus:outline-none">
                  {SPEEDS.map((s) => <option key={s} value={s} className="text-black">{s}×</option>)}
                </select>
              </>
            )}
            <button type="button" onClick={() => void fs.toggle()} disabled={!fs.supported} className={btn}
              aria-label={fs.active ? "Exit full screen" : "Full screen"} title={fs.supported ? undefined : "Full screen is not available in this browser"}>
              {fs.active ? <Minimize2 className="size-4" aria-hidden="true" /> : <Maximize2 className="size-4" aria-hidden="true" />}
            </button>
          </span>
        </div>
      </div>
    </div>
  );
});
