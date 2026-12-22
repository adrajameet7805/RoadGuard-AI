import { Link } from "react-router-dom";
import {
  ShieldCheck, ScanSearch, Radio, LayoutDashboard, MapPinned, Send, FileBarChart,
  UploadCloud, ArrowRight, CheckCircle2,
} from "lucide-react";
import { useAnalyticsSummary } from "@/hooks/useAnalytics";

const features = [
  { icon: ScanSearch, title: "Real-time detection", desc: "YOLOv8 spots cars, bikes, trucks, buses and pedestrians frame by frame, on a normal CPU." },
  { icon: Radio, title: "Explainable rules", desc: "Every alert traces back to a named trigger — collision overlap, speed drop, direction change — never a black box." },
  { icon: CheckCircle2, title: "Confirm or cancel", desc: "A human reviews every flagged event before it counts as a confirmed incident, cutting false alarms." },
  { icon: MapPinned, title: "Incident mapping", desc: "See accident-prone zones on a live map with clustering and heatmaps, built on free OpenStreetMap data." },
  { icon: Send, title: "Free Telegram alerts", desc: "Push a photo and location to your phone the moment something is confirmed — no paid SMS gateway." },
  { icon: FileBarChart, title: "Full analytics", desc: "Peak hours, hotspots, and exportable CSV/PDF reports for every incident logged." },
];

const steps = [
  { title: "Upload footage", desc: "Drop in a dashcam or CCTV clip — no live camera required." },
  { title: "Detect and track", desc: "YOLOv8 plus a lightweight tracker follows every vehicle's trajectory." },
  { title: "Review and act", desc: "Confirm real incidents, dismiss false alarms, and see them on the map instantly." },
];

const faqs = [
  { q: "Does this need a GPU or paid API?", a: "No. It runs on a normal laptop CPU using YOLOv8n, and every tool in the stack — FastAPI, SQLite, OpenCV, React, Leaflet — is free and open-source." },
  { q: "Can it work without live CCTV?", a: "Yes — it's built around uploaded dashcam or sample footage, which is exactly how this project is meant to be demoed." },
  { q: "How accurate is the detection?", a: "Detection uses explainable, rule-based logic rather than a trained classifier, so it can produce false positives on hard braking or sharp turns — which is why every alert goes through a human confirm/cancel step before being logged as a real incident." },
  { q: "Can I get alerts on my phone?", a: "Yes, via a free Telegram bot you create yourself through BotFather — no SMS costs, no vendor lock-in." },
];

export function Landing() {
  const { data: summary } = useAnalyticsSummary();

  return (
    <div className="min-h-screen bg-ink-900">
      <header className="sticky top-0 z-30 border-b border-ink-border bg-ink-900/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-6">
          <div className="flex items-center gap-2">
            <div className="flex size-7 items-center justify-center rounded-md bg-primary-solid">
              <ShieldCheck className="size-4 text-white" />
            </div>
            <span className="text-sm font-semibold">RoadGuard AI</span>
          </div>
          <nav className="hidden items-center gap-6 text-sm text-text-secondary sm:flex" aria-label="Primary">
            <a href="#how-it-works" className="hover:text-text-primary">How it works</a>
            <a href="#features" className="hover:text-text-primary">Features</a>
            <a href="#faq" className="hover:text-text-primary">FAQ</a>
            <Link to="/about" className="hover:text-text-primary">Help &amp; Docs</Link>
          </nav>
          <Link
            to="/upload"
            className="inline-flex h-9 items-center gap-1.5 rounded-sm bg-primary-solid px-4 text-sm font-medium text-white hover:bg-primary-solid-hover"
          >
            Get started
          </Link>
        </div>
      </header>

      <main>
        {/* HERO */}
        <section className="mx-auto max-w-6xl px-6 py-20 text-center sm:py-28">
          <h1 className="mx-auto max-w-3xl text-3xl font-semibold tracking-tight text-text-primary sm:text-4xl">
            Catch road accidents the moment they happen — not after someone reports them
          </h1>
          <p className="mx-auto mt-5 max-w-xl text-base text-text-secondary">
            RoadGuard AI watches dashcam or CCTV footage, tracks every vehicle, and flags likely
            accidents with an explainable confidence score — built entirely on free, open-source tools.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link
              to="/upload"
              className="inline-flex h-11 items-center gap-2 rounded-sm bg-primary-solid px-5 text-sm font-medium text-white hover:bg-primary-solid-hover"
            >
              <UploadCloud className="size-4" /> Try it with a sample video
            </Link>
            <Link
              to="/dashboard"
              className="inline-flex h-11 items-center gap-2 rounded-sm border border-ink-border px-5 text-sm font-medium text-text-primary hover:bg-ink-700"
            >
              View live dashboard <ArrowRight className="size-4" />
            </Link>
          </div>
        </section>

        {/* LIVE STATS */}
        <section aria-label="Live statistics" className="border-y border-ink-border bg-ink-800">
          <div className="mx-auto grid max-w-6xl grid-cols-3 gap-4 px-6 py-8 text-center">
            <div>
              <p className="numeric text-2xl font-semibold text-text-primary">{summary.total_incidents}</p>
              <p className="text-xs text-text-secondary">Incidents logged</p>
            </div>
            <div>
              <p className="numeric text-2xl font-semibold text-text-primary">
                {summary.average_confidence == null ? "Not available" : `${Math.round(summary.average_confidence)}%`}
              </p>
              <p className="text-xs text-text-secondary">Avg. rule score</p>
            </div>
            <div>
              <p className="numeric text-2xl font-semibold text-text-primary">{summary.active_sources}</p>
              <p className="text-xs text-text-secondary">Sources analyzed</p>
            </div>
          </div>
          {(summary.sample_incidents ?? 0) > 0 && (
            <p className="border-t border-ink-border px-6 py-2 text-center text-xs text-warning-text">
              Includes {summary.sample_incidents} Sample data incident(s) from simulated demos.
            </p>
          )}
        </section>

        {/* PROBLEM STATEMENT */}
        <section className="mx-auto max-w-4xl px-6 py-20 text-center">
          <h2 className="text-xl font-semibold text-text-primary">Most accidents still rely on someone noticing</h2>
          <p className="mt-4 text-sm leading-relaxed text-text-secondary">
            Traffic police and control rooms can't watch every camera feed at once, and in most
            towns there's no CCTV at all. By the time an accident is reported by phone, minutes —
            sometimes the minutes that matter most for emergency response — have already passed.
            RoadGuard AI is built to close that gap using hardware most people already have: a
            laptop and a video file.
          </p>
        </section>

        {/* HOW IT WORKS */}
        <section id="how-it-works" className="border-t border-ink-border bg-ink-800 py-20">
          <div className="mx-auto max-w-5xl px-6">
            <h2 className="text-center text-xl font-semibold text-text-primary">How it works</h2>
            <div className="mt-10 grid grid-cols-1 gap-6 sm:grid-cols-3">
              {steps.map((step, i) => (
                <div key={step.title} className="rounded-md border border-ink-border bg-ink-900 p-6 text-center">
                  <div className="mx-auto flex size-9 items-center justify-center rounded-full bg-signal-blue/15 text-primary-text font-semibold">
                    {i + 1}
                  </div>
                  <h3 className="mt-4 text-base font-medium text-text-primary">{step.title}</h3>
                  <p className="mt-1.5 text-sm text-text-secondary">{step.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* FEATURES */}
        <section id="features" className="mx-auto max-w-6xl px-6 py-20">
          <h2 className="text-center text-xl font-semibold text-text-primary">Everything a monitoring system needs</h2>
          <div className="mt-10 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {features.map((f) => (
              <div key={f.title} className="rounded-md border border-ink-border bg-ink-800 p-5">
                <f.icon className="size-5 text-primary-text" aria-hidden="true" />
                <h3 className="mt-3 text-sm font-medium text-text-primary">{f.title}</h3>
                <p className="mt-1.5 text-sm text-text-secondary">{f.desc}</p>
              </div>
            ))}
          </div>
        </section>

        {/* TECH STACK */}
        <section className="border-t border-ink-border bg-ink-800 py-16">
          <div className="mx-auto max-w-4xl px-6 text-center">
            <h2 className="text-lg font-semibold text-text-primary">Built entirely on free, open-source tools</h2>
            <div className="mt-6 flex flex-wrap justify-center gap-2">
              {["Python", "FastAPI", "SQLite", "OpenCV", "Ultralytics YOLOv8", "React", "Vite", "Tailwind CSS", "Leaflet", "Recharts", "Telegram Bot API"].map((t) => (
                <span key={t} className="rounded-full border border-ink-border bg-ink-900 px-3 py-1 text-xs text-text-secondary">
                  {t}
                </span>
              ))}
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="mx-auto max-w-3xl px-6 py-20">
          <h2 className="text-center text-xl font-semibold text-text-primary">Frequently asked questions</h2>
          <div className="mt-8 flex flex-col gap-3">
            {faqs.map((item) => (
              <details key={item.q} className="group rounded-md border border-ink-border bg-ink-800 p-4">
                <summary className="cursor-pointer list-none text-sm font-medium text-text-primary marker:content-none">
                  {item.q}
                </summary>
                <p className="mt-2 text-sm text-text-secondary">{item.a}</p>
              </details>
            ))}
          </div>
        </section>

        {/* CTA */}
        <section className="border-t border-ink-border bg-ink-800 py-20 text-center">
          <h2 className="text-xl font-semibold text-text-primary">See it detect an accident in under a minute</h2>
          <p className="mt-2 text-sm text-text-secondary">No signup, no API key — just a sample video.</p>
          <Link
            to="/upload"
            className="mt-6 inline-flex h-11 items-center gap-2 rounded-sm bg-primary-solid px-5 text-sm font-medium text-white hover:bg-primary-solid-hover"
          >
            <UploadCloud className="size-4" /> Upload a sample clip
          </Link>
        </section>
      </main>

      <footer className="border-t border-ink-border px-6 py-10">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 text-xs text-text-muted sm:flex-row">
          <span>RoadGuard AI — a final-year project, built with 100% free and open-source tools.</span>
          <div className="flex gap-4">
            <Link to="/about" className="hover:text-text-secondary">Help &amp; Docs</Link>
            <Link to="/dashboard" className="hover:text-text-secondary">Dashboard</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
