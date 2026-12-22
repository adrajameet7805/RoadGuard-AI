import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { Video, ScanSearch, GitBranch, Database, Radio, LayoutDashboard } from "lucide-react";

const pipeline = [
  { icon: Video, title: "Video input", desc: "Upload or webcam, frame-by-frame" },
  { icon: ScanSearch, title: "YOLOv8 detection", desc: "Car, bike, truck, bus, pedestrian" },
  { icon: GitBranch, title: "Centroid + IoU tracking", desc: "Per-object trajectory history" },
  { icon: Radio, title: "Rule-based inference", desc: "IoU spike, speed drop, direction change" },
  { icon: Database, title: "FastAPI + SQLite", desc: "Incident persisted with evidence" },
  { icon: LayoutDashboard, title: "React dashboard", desc: "Review, confirm, analyze" },
];

export function About() {
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold">About this project</h1>
        <p className="mt-1 text-sm text-text-secondary">
          RoadGuard AI — an explainable, 100% open-source road accident detection system.
        </p>
      </div>

      <Card>
        <CardHeader><CardTitle>Architecture</CardTitle></CardHeader>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {pipeline.map((step, i) => (
            <div key={step.title} className="rounded-md border border-ink-border bg-ink-700 p-3">
              <div className="flex items-center gap-2">
                <span className="flex size-6 items-center justify-center rounded-full bg-ink-600 text-xs text-text-secondary">
                  {i + 1}
                </span>
                <step.icon className="size-4 text-primary-text" />
              </div>
              <p className="mt-2 text-sm font-medium text-text-primary">{step.title}</p>
              <p className="text-xs text-text-muted">{step.desc}</p>
            </div>
          ))}
        </div>
      </Card>

      <Card>
        <CardHeader><CardTitle>Methodology</CardTitle></CardHeader>
        <div className="flex flex-col gap-3 text-sm text-text-secondary">
          <p>
            Vehicles and pedestrians are detected per-frame with a pretrained YOLOv8n model (COCO
            classes, no training data required). A custom centroid + IoU tracker assigns a stable
            ID to each object and records a short rolling history of its position, speed, and heading.
          </p>
          <p>
            An accident is inferred, not classified: four independent, named rules each contribute
            weighted points to a 0–100 confidence score — a sudden bounding-box overlap spike between
            two different tracks, a sudden speed drop, an abrupt heading change, and stopping after
            sustained high speed. This keeps every decision traceable back to specific frame data,
            which matters both for a viva and for genuinely reducing false positives over time.
          </p>
          <p>
            Every detection still passes through a human-in-the-loop confirm/false-alarm step before
            being treated as a confirmed incident — the system flags, a person decides.
          </p>
        </div>
      </Card>

      <Card>
        <CardHeader><CardTitle>Known limitations</CardTitle></CardHeader>
        <ul className="list-disc space-y-1.5 pl-5 text-sm text-text-secondary">
          <li>Rule-based detection can false-positive on hard braking, sharp legal turns, or heavy occlusion.</li>
          <li>Tracking quality depends on camera angle and frame rate; very low-FPS or low-light footage degrades accuracy.</li>
          <li>Accuracy/precision/recall figures (Analytics page) come from a controlled, hand-labeled evaluation set — not live, unverified traffic.</li>
        </ul>
      </Card>

      <Card>
        <CardHeader><CardTitle>Tech stack</CardTitle></CardHeader>
        <div className="flex flex-wrap gap-2">
          {["Python", "FastAPI", "SQLite", "OpenCV", "Ultralytics YOLOv8", "React", "Vite", "Tailwind CSS", "Leaflet", "Recharts"].map((t) => (
            <span key={t} className="rounded-full border border-ink-border bg-ink-700 px-3 py-1 text-xs text-text-secondary">
              {t}
            </span>
          ))}
        </div>
      </Card>
    </div>
  );
}
