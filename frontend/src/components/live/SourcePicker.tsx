import { Link } from "react-router-dom";
import { FlaskConical, Video, Webcam } from "lucide-react";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { SampleBadge, SourceBadge } from "./SourceBadge";
import { useRecentUploads } from "@/hooks/useUploadIncidents";
import { timeAgo } from "@/lib/time";

const STATUS: Record<string, string> = { queued: "Queued", processing: "Analysing", completed: "Completed", failed: "Failed", cancelled: "Cancelled" };

/** Shown when nothing is being watched. Three honest ways to start, plus recent analyses to reopen. */
export function SourcePicker({ onWebcam, onDemo }: { onWebcam: () => void; onDemo: () => void }) {
  const { items, error } = useRecentUploads(5);
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold">Live Monitoring</h1>
        <p className="mt-1 text-sm text-fg-2">Watch a video being analysed, with detections drawn in step with the picture and every alert explained.</p>
      </div>

      <Card className="flex flex-col items-center gap-4 py-12 text-center">
        <span className="flex size-12 items-center justify-center rounded-full bg-elevated"><Video className="size-5 text-fg-2" aria-hidden="true" /></span>
        <div>
          <h2 className="text-base font-semibold">Nothing is being monitored</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-fg-2">Choose a source to start. Every source needs a location, so incidents can be placed on the map.</p>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <Link to="/upload" className="inline-flex h-10 items-center gap-2 rounded-sm bg-primary-solid px-4 text-base text-on-solid hover:bg-primary-solid-hover">
            <Video className="size-4" aria-hidden="true" /> Upload a video
          </Link>
          <Button variant="secondary" onClick={onWebcam}><Webcam className="size-4" aria-hidden="true" /> Use webcam</Button>
          <Button variant="secondary" onClick={onDemo}><FlaskConical className="size-4" aria-hidden="true" /> Run simulated demo</Button>
        </div>
        <p className="max-w-md text-xs text-muted">The simulated demo is a computer-drawn scenario, not real footage. Its results are always labelled as sample data.</p>
      </Card>

      <Card>
        <CardHeader><CardTitle>Recent analyses</CardTitle></CardHeader>
        {error ? <p role="alert" className="text-sm text-danger-text">{error}</p>
          : items == null ? <p role="status" className="text-sm text-muted">Loading...</p>
          : items.length === 0 ? <p className="text-sm text-muted">No videos have been analysed yet.</p>
          : (
            <ul className="divide-y divide-line">
              {items.map((u) => (
                <li key={u.id}>
                  <Link to={`/live?job=${u.id}`} className="flex flex-wrap items-center gap-3 py-3 hover:bg-hover">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm text-fg">{u.original_filename}</span>
                      <span className="text-xs text-muted">{u.location_label ?? "No place name"} · {timeAgo(u.created_at)}</span>
                    </span>
                    <SourceBadge source={u.source_type ?? "uploaded_video"} />
                    {u.is_sample && <SampleBadge />}
                    <span className="w-24 text-right text-xs text-fg-2">{STATUS[u.status] ?? u.status}{u.status === "completed" ? ` · ${u.incidents_found ?? 0} incident(s)` : ""}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
      </Card>
    </div>
  );
}
