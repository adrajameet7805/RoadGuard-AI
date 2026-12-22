import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  Database,
  GitBranch,
  Keyboard,
  LayoutDashboard,
  Radio,
  ScanSearch,
  Video,
} from "lucide-react";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { api } from "@/lib/api";
import { SHORTCUTS } from "@/lib/shortcuts";

const PIPELINE = [
  { icon: Video, title: "1. Video input", desc: "Uploaded clip, webcam stream, or labelled simulated demo" },
  { icon: ScanSearch, title: "2. YOLOv8n detection", desc: "Finds cars, motorcycles, buses, trucks, bicycles, pedestrians" },
  { icon: GitBranch, title: "3. Centroid + IoU tracking", desc: "Assigns track IDs and keeps rolling position, speed, heading" },
  { icon: Radio, title: "4. Multi-signal rules", desc: "4 named rules + persistence N frames + place/track cooldown" },
  { icon: Database, title: "5. FastAPI + SQLite", desc: "Saves incident, plain explanation, snapshot, and ~10s H.264 clip" },
  { icon: LayoutDashboard, title: "6. Human review", desc: "Operator confirms or marks false alarm; expiry -> Unverified" },
];

const RULES = [
  {
    name: "collision_overlap",
    label: "Sudden overlap onset",
    weight: 45,
    threshold: "IoU >= 0.15 after recent separation (< 60% of threshold)",
  },
  {
    name: "sudden_speed_drop",
    label: "Sudden speed drop",
    weight: 25,
    threshold: "Speed falls < 35% of recent baseline (min baseline >= 6 px/frame)",
  },
  {
    name: "stopped_after_high_speed",
    label: "Stopped after high speed",
    weight: 25,
    threshold: "Speed <= 5 px/frame shortly after >= 10 px/frame",
  },
  {
    name: "abrupt_direction_change",
    label: "Abrupt direction change",
    weight: 15,
    threshold: "Heading shifts >= 55 degrees between tracking steps",
  },
];

const LIMITATIONS = [
  "Night and low-light footage: headlights, glare, and dark silhouettes degrade bounding-box stability and tracking.",
  "Rain, fog, and lens water: weather noise causes missed detections and flickering box boundaries.",
  "Heavy occlusion: vehicles hiding behind trucks or bridges can split tracks or create false IoU overlap.",
  "Camera angle and perspective: steep side or overhead angles distort pixel speeds compared to flat road views.",
  "Low resolution or low frame rate: very short impacts can happen between sampled frames when resolution or FPS drops.",
  "Rule-based false positives: hard emergency braking, reversing, or sharp legal turns can trigger rules—which is why human review is mandatory and expired alerts become Unverified, never auto-confirmed.",
  "Camera speed calibration: 2-point / 4-point estimates include an error margin and are valid only near the calibrated road region; camera movement invalidates calibration.",
  "ANPR / OCR (optional flag): license-plate reading runs only on confirmed incidents and falls back to 'Not available' under motion blur, small/angled plates, or when optional OCR dependencies are not installed.",
  "Training on CPU: fine-tuning custom YOLO weights in training/ requires a GPU (e.g. free Google Colab or Kaggle notebook); CPU training is impractical for full epochs.",
];

const OPTIONAL_FEATURES = [
  {
    name: "Frame & signal inspection",
    env: "ROADGUARD_FLAG_INSPECT_MODE",
    desc: "Records per-frame normalized speeds, track IoUs, rule candidates, and cooldown blocks during analysis.",
  },
  {
    name: "Probable cause & near-miss",
    env: "ROADGUARD_FLAG_PROBABLE_CAUSE / ROADGUARD_FLAG_NEAR_MISS",
    desc: "Deterministic collision-pattern lookup table (with 'Undetermined' fallback) plus separate near-miss logging excluded from confirmed totals and alerts.",
  },
  {
    name: "DBSCAN hotspot clustering",
    env: "ROADGUARD_FLAG_DBSCAN_CLUSTERING",
    desc: "Haversine eps (meters) and min_samples spatial clustering for real-coordinate incidents, separating noise and falling back to grid clustering below minimum counts.",
  },
  {
    name: "Discord + Telegram webhooks",
    env: "ROADGUARD_FLAG_DISCORD_ALERTS",
    desc: "Independent queued webhook notifications alongside Telegram with timeouts, 429 retries, and masked secrets.",
  },
  {
    name: "Dual-detector fusion",
    env: "ROADGUARD_FLAG_DUAL_DETECTOR",
    desc: "Optionally loads a local fine-tuned YOLO weights file alongside YOLOv8n when present on disk, falling back cleanly if missing or corrupt.",
  },
  {
    name: "Per-camera speed calibration",
    env: "ROADGUARD_FLAG_SPEED_CALIBRATION",
    desc: "2-point scale or 4-point homography converting pixel motion to estimated km/h (+/- error) inside the calibrated road zone.",
  },
  {
    name: "ANPR & privacy controls",
    env: "ROADGUARD_FLAG_ANPR_PRIVACY",
    desc: "Confirmed-incidents-only Indian plate normalization/OCR with confidence cutoff, instant purge, retention auto-purge, masked exports, and audit log.",
  },
];

const FAQS = [
  {
    q: "Is the 0–100 confidence score a statistical probability?",
    a: "No. It is a deterministic weighted sum of the four named rules (clamped to 100), not a trained classifier probability. Severity maps from that score: Low (0–44), Medium (45–74), High (75–100).",
  },
  {
    q: "Why does RoadGuard AI require at least 2 agreeing signals and persistence N?",
    a: "A single noisy frame (e.g. one tracking jump or legal brake) should not page an operator. Requiring >= 2 signals across N consecutive analysed frames (default 8) and applying a 15-second cooldown cuts repetitive false alarms.",
  },
  {
    q: "Why does Detection Accuracy show 'Not available' on a fresh install?",
    a: "Precision, recall, and F1 cannot be measured from ordinary unlabelled uploads. They appear only after running backend/evaluate.py against a labelled dataset of accident and normal clips.",
  },
  {
    q: "Where are my videos, plates, and alert credentials stored?",
    a: "Locally by default using SQLite and local disk storage (or an operator-configured DATABASE_URL). Bot tokens and webhook URLs live in environment variables or server-side encrypted/masked storage and are never returned unmasked to the browser. ANPR plates are excluded from alerts by default and can be purged on demand.",
  },
];

export function About() {
  const [formats, setFormats] = useState<string[]>([".mp4", ".avi", ".mov", ".mkv"]);
  const [maxMb, setMaxMb] = useState<number>(500);
  const [frameSkip, setFrameSkip] = useState<number>(2);
  const [resizeWidth, setResizeWidth] = useState<number>(640);
  const [configLoaded, setConfigLoaded] = useState(false);

  useEffect(() => {
    api
      .get<{
        values: {
          allowed_extensions?: string[];
          max_upload_mb?: number;
          process_every_nth_frame?: number;
          resize_width?: number;
        };
      }>("/api/config")
      .then((res) => {
        if (Array.isArray(res.values.allowed_extensions)) setFormats(res.values.allowed_extensions);
        if (typeof res.values.max_upload_mb === "number") setMaxMb(res.values.max_upload_mb);
        if (typeof res.values.process_every_nth_frame === "number") setFrameSkip(res.values.process_every_nth_frame);
        if (typeof res.values.resize_width === "number") setResizeWidth(res.values.resize_width);
        setConfigLoaded(true);
      })
      .catch(() => setConfigLoaded(false));
  }, []);

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold">Help &amp; Documentation</h1>
        <p className="mt-1 text-sm text-fg-2">
          How RoadGuard AI detects accidents, its rules and thresholds, honest limitations, supported formats, and keyboard shortcuts.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Architecture &amp; pipeline</CardTitle>
        </CardHeader>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {PIPELINE.map((step) => (
            <div key={step.title} className="rounded-md border border-line bg-elevated p-3">
              <step.icon className="size-4 text-primary-text" aria-hidden="true" />
              <p className="mt-2 text-sm font-medium text-fg">{step.title}</p>
              <p className="mt-0.5 text-xs text-fg-2">{step.desc}</p>
            </div>
          ))}
        </div>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>How detection works (rules &amp; thresholds)</CardTitle>
        </CardHeader>
        <div className="flex flex-col gap-4 text-sm text-fg-2">
          <p>
            Pretrained YOLOv8n detects road-relevant COCO classes (<code className="text-fg">car</code>,{" "}
            <code className="text-fg">motorcycle</code>, <code className="text-fg">bus</code>,{" "}
            <code className="text-fg">truck</code>, <code className="text-fg">bicycle</code>,{" "}
            <code className="text-fg">person</code>). A custom centroid + IoU tracker follows each object and normalises speed to a 640px reference frame width.
          </p>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line text-muted">
                <tr>
                  <th className="py-2 pr-3">Rule</th>
                  <th className="py-2 pr-3">Weight</th>
                  <th className="py-2">Default trigger condition (at sensitivity 1.0x)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {RULES.map((r) => (
                  <tr key={r.name}>
                    <td className="py-2 pr-3">
                      <span className="font-medium text-fg">{r.label}</span>{" "}
                      <code className="text-[11px] text-muted">({r.name})</code>
                    </td>
                    <td className="numeric py-2 pr-3 font-semibold text-fg">{r.weight}</td>
                    <td className="py-2 text-fg-2">{r.threshold}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="rounded-sm border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning-text">
            <strong>Score note:</strong> The 0–100 score is a deterministic weighted rule score, <strong>NOT a probability</strong>. By default, at least 2 signals must agree for 8 consecutive analysed frames, with a 15-second cooldown per location/track group.
          </p>
        </div>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Optional capabilities (feature-flagged, OFF by default)</CardTitle>
          <Link to="/settings" className="text-xs text-primary-text hover:underline">
            View active flags
          </Link>
        </CardHeader>
        <p className="mb-3 text-xs text-fg-2">
          All advanced capabilities sit behind environment-variable flags so baseline behavior stays unchanged unless explicitly enabled.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          {OPTIONAL_FEATURES.map((f) => (
            <div key={f.name} className="rounded-sm border border-line bg-elevated/50 p-3">
              <p className="text-sm font-medium text-fg">{f.name}</p>
              <p className="mt-0.5 font-mono text-[11px] text-muted">{f.env}</p>
              <p className="mt-1.5 text-xs text-fg-2">{f.desc}</p>
            </div>
          ))}
        </div>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <AlertTriangle className="size-4 text-warning-text" aria-hidden="true" />
            <CardTitle>Known limitations</CardTitle>
          </div>
        </CardHeader>
        <ul className="list-disc space-y-2 pl-5 text-sm text-fg-2">
          {LIMITATIONS.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Supported formats &amp; limits</CardTitle>
            <Link to="/settings" className="text-xs text-primary-text hover:underline">
              Adjust in Settings
            </Link>
          </CardHeader>
          <dl className="grid gap-3 text-sm">
            <div>
              <dt className="text-xs text-muted">Allowed video formats</dt>
              <dd className="mt-1 flex flex-wrap gap-1.5">
                {formats.map((f) => (
                  <span key={f} className="rounded bg-elevated px-2 py-0.5 font-mono text-xs text-fg">
                    {f}
                  </span>
                ))}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Maximum upload size</dt>
              <dd className="numeric text-fg">{maxMb} MB</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Default CPU sampling</dt>
              <dd className="text-fg">Every {frameSkip} frame(s) at {resizeWidth}px width</dd>
            </div>
          </dl>
          {!configLoaded && (
            <p className="mt-3 text-xs text-muted">
              Showing default specs (connect the backend to read live Settings overrides).
            </p>
          )}
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Keyboard className="size-4 text-primary-text" aria-hidden="true" />
              <CardTitle>Keyboard shortcuts</CardTitle>
            </div>
          </CardHeader>
          <ul className="divide-y divide-line text-xs">
            {SHORTCUTS.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-3 py-1.5">
                <span className="text-fg-2">{s.description}</span>
                <kbd className="shrink-0 rounded border border-line-strong bg-elevated px-1.5 py-0.5 font-mono text-[11px] text-fg">
                  {s.keys}
                </kbd>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Methodology &amp; tech stack</CardTitle>
        </CardHeader>
        <p className="mb-4 text-sm text-fg-2">
          RoadGuard AI runs 100% locally on a laptop CPU with no paid APIs or cloud dependencies. Every incident preserves its snapshot, ~10s H.264 clip, triggered rules, and full operator action history.
        </p>
        <div className="flex flex-wrap gap-2">
          {[
            "Python",
            "FastAPI",
            "SQLite / SQLAlchemy",
            "OpenCV",
            "Ultralytics YOLOv8n",
            "ReportLab",
            "React",
            "TypeScript",
            "Vite",
            "Tailwind CSS",
            "Leaflet",
            "Recharts",
            "Telegram & Discord Webhooks",
          ].map((t) => (
            <span key={t} className="rounded-full border border-line bg-elevated px-3 py-1 text-xs text-fg-2">
              {t}
            </span>
          ))}
        </div>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Frequently asked questions</CardTitle>
        </CardHeader>
        <div className="flex flex-col gap-2">
          {FAQS.map((item) => (
            <details key={item.q} className="rounded-sm border border-line bg-elevated/50 p-3">
              <summary className="cursor-pointer text-sm font-medium text-fg">{item.q}</summary>
              <p className="mt-2 text-sm text-fg-2">{item.a}</p>
            </details>
          ))}
        </div>
      </Card>
    </div>
  );
}
