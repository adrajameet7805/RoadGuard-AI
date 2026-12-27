import { RefObject, useEffect, useRef, useState } from "react";
import { Square, TriangleAlert, Loader2 } from "lucide-react";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { AlertCard } from "./AlertCard";
import { EventTimeline } from "./EventTimeline";
import { OverlayHandle, TrackOverlay } from "./TrackOverlay";
import { SourceBadge } from "./SourceBadge";
import { TrackedObjects } from "./TrackedObjects";
import type { WebcamState } from "@/hooks/useWebcam";
import { useReview } from "@/hooks/useReview";
import { useAlertCountdownSeconds } from "@/hooks/useAppConfig";
import { useFullscreen } from "@/hooks/useFullscreen";
import { fromLive, pickActive } from "@/lib/alerts";
import type { DrawBox } from "@/lib/live";
import { useToast } from "@/components/ui/Toast";
import { Maximize2, Minimize2 } from "lucide-react";

interface Props { state: WebcamState; videoRef: RefObject<HTMLVideoElement>; onStop: () => void }

/** The browser's camera, analysed live. Boxes come from the server a moment after each frame was sent. */
export function WebcamMonitor({ state, videoRef, onStop }: Props) {
  const toast = useToast();
  const overlay = useRef<OverlayHandle>(null);
  const box = useRef<HTMLDivElement>(null);
  const fs = useFullscreen(box);
  const seconds = useAlertCountdownSeconds();
  const review = useReview();
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    const d = state.detections;
    if (!d) { overlay.current?.draw(null); return; }
    const boxes: DrawBox[] = d.tracks.map((t) => ({ id: t.id, cls: t.class, confidence: t.confidence, x1: t.box[0], y1: t.box[1], x2: t.box[2], y2: t.box[3], flagged: t.flagged }));
    overlay.current?.draw({ boxes, frameW: d.width, frameH: d.height, age: 0 });
  }, [state.detections]);

  useEffect(() => {
    state.incidents.forEach((i) => { if (i.status === "pending_review") review.arm(i.id, i.receivedAt + seconds * 1000); });
    if (state.incidents[0]) setSelectedId(state.incidents[0].id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.incidents.length, seconds]);

  const alerts = state.incidents.map(fromLive);
  const active = alerts.find((a) => a.id === selectedId) ?? pickActive(alerts, review.statusOf);
  const decide = async (id: string, s: "confirmed" | "false_alarm") => {
    if (await review.decide(id, s)) toast.push({ tone: s === "confirmed" ? "danger" : "info", title: s === "confirmed" ? "Incident confirmed" : "Marked as a false alarm", description: "Saved to the incident's history." });
  };
  const rows = (state.detections?.tracks ?? []).map((t) => ({ id: t.id, cls: t.class, confidence: t.confidence, flagged: t.flagged }));
  const starting = state.status === "requesting" || state.status === "connecting";

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Live Monitoring</h1>
          <p className="mt-1 text-sm text-fg-2">Your webcam, analysed by the RoadGuard server on this computer. Nothing is uploaded elsewhere.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SourceBadge source="webcam" />
          <span role="status" className="inline-flex items-center gap-1.5 rounded-sm border border-line bg-elevated px-2 py-1 text-xs font-semibold text-fg-2">
            {starting && <Loader2 className="size-3 animate-spin" aria-hidden="true" />}
            {!starting && (
              <span
                className={`size-2 rounded-full ${state.status === "live" ? "bg-success" : "bg-danger"}`}
                aria-hidden="true"
              />
            )}
            {state.status === "live" ? "Live" : state.status === "error" ? "Stopped" : state.status === "requesting" ? "Waiting for camera permission" : "Connecting"}
          </span>
          <Button variant="secondary" size="sm" onClick={onStop}><Square className="size-3.5" aria-hidden="true" /> Stop webcam</Button>
        </div>
      </header>

      {state.error && (
        <p role="alert" className="flex items-start gap-2 rounded-sm border border-danger/40 bg-danger/10 px-3 py-2.5 text-sm text-danger-text">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> {state.error}
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="flex flex-col gap-6 lg:col-span-2">
          <Card className="overflow-hidden p-0">
            <div ref={box} className="relative aspect-video bg-black">
              <video ref={videoRef} muted playsInline aria-label="Live webcam picture" className="absolute inset-0 h-full w-full object-contain" />
              <TrackOverlay ref={overlay} labels />
              {state.status === "error" && <div className="absolute inset-0 flex items-center justify-center bg-black/70 text-sm text-white">The webcam is not running.</div>}
              <button type="button" onClick={() => void fs.toggle()} disabled={!fs.supported} aria-label={fs.active ? "Exit full screen" : "Full screen"}
                className="absolute bottom-2 right-2 flex size-8 items-center justify-center rounded-sm bg-black/60 text-white hover:bg-black/80 disabled:opacity-40">
                {fs.active ? <Minimize2 className="size-4" aria-hidden="true" /> : <Maximize2 className="size-4" aria-hidden="true" />}
              </button>
            </div>
            <div className="flex items-center justify-between border-t border-line px-4 py-2.5 text-xs text-fg-2">
              <span>Boxes appear a moment after each frame is analysed.</span>
              <span className="numeric">{state.fps != null ? `${state.fps.toFixed(1)} FPS` : "FPS: Not available yet"}</span>
            </div>
          </Card>
          <div className="grid gap-6 md:grid-cols-2">
            <Card><CardHeader><CardTitle>Tracked objects</CardTitle></CardHeader><TrackedObjects rows={rows} /></Card>
            <Card><CardHeader><CardTitle>Event timeline</CardTitle></CardHeader>
              <EventTimeline items={alerts} statusOf={review.statusOf} selectedId={active?.id ?? null} onSelect={(a) => setSelectedId(a.id)}
                emptyText="No incidents in this session yet." /></Card>
          </div>
        </div>
        <div>
          {active ? (
            <AlertCard key={active.id} alert={active} status={review.statusOf(active)} deadline={review.deadlines[active.id] ?? null} windowSeconds={seconds}
              busy={review.busy === active.id} error={review.errors[active.id] ?? null}
              onConfirm={() => decide(active.id, "confirmed")} onFalseAlarm={() => decide(active.id, "false_alarm")} />
          ) : (
            <Card className="py-10 text-center"><h2 className="text-base font-semibold">Watching</h2>
              <p className="mx-auto mt-1 max-w-xs text-sm text-fg-2">An alert appears here the moment something is detected.</p></Card>
          )}
        </div>
      </div>
    </div>
  );
}
