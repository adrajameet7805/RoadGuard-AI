import { Link } from "react-router-dom";
import { ArrowRight, ClipboardCheck, Film, ShieldAlert, Siren, Target, UploadCloud } from "lucide-react";
import { useState } from "react";
import type { LucideIcon } from "lucide-react";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { ErrorState } from "@/components/ui/ErrorState";
import { PageHeader } from "@/components/ui/PageHeader";
import { Skeleton } from "@/components/ui/Skeleton";
import { SeverityDonut } from "@/components/charts/SeverityDonut";
import { IncidentsTimeline } from "@/components/charts/IncidentsTimeline";
import { PeakHoursBar } from "@/components/charts/PeakHoursBar";
import { OverviewLivePanel } from "@/components/live/OverviewLivePanel";
import { SampleBadge } from "@/components/live/SourceBadge";
import { useOverview } from "@/hooks/useOverview";
import { useSystemHealth } from "@/hooks/useSystemHealth";
import { useWebSocketHealth } from "@/hooks/useAppConfig";
import { timeAgo } from "@/lib/time";
import { fromIncident } from "@/lib/alerts";
import type { OverviewResponse } from "@/lib/overview";
import { cn } from "@/lib/cn";

function Kpi({ label, value, hint, icon: Icon, tone }: { label: string; value: string; hint?: string; icon: LucideIcon; tone?: "danger" | "success" }) {
  const missing = value === "Not available";
  return (
    <Card className="transition-colors duration-150 hover:border-line-strong">
      <div className="flex items-start justify-between">
        <span className="text-sm text-fg-2">{label}</span>
        <Icon className="size-4 text-muted" aria-hidden="true" />
      </div>
      <p className={cn("numeric tabular-nums mt-2 font-semibold", missing ? "text-base text-muted" : "text-2xl", !missing && tone === "danger" && "text-danger-text", !missing && tone === "success" && "text-success-text")}>{value}</p>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </Card>
  );
}

const dot = { ok: "bg-success", warn: "bg-warning", bad: "bg-danger", na: "bg-muted" } as const;

function HealthCard() {
  const health = useSystemHealth();
  const ws = useWebSocketHealth();
  const want = ["backend", "processing", "fps", "cpu"];
  const rows = [
    ...health.rows.filter((r) => r.id === "backend"),
    { id: "ws", label: "WebSocket", state: ws === "connected" ? "ok" : ws === "unreachable" ? "bad" : "na", text: ws === "connected" ? "Connected (live updates work)" : ws === "unreachable" ? "Unreachable: live progress will use slower polling" : "Checking..." },
    ...health.rows.filter((r) => want.includes(r.id) && r.id !== "backend"),
  ] as { id: string; label: string; state: keyof typeof dot; text: string }[];
  return (
    <Card>
      <CardHeader><CardTitle>System health</CardTitle></CardHeader>
      {health.overall === "loading" ? <Skeleton className="h-32" /> : (
        <ul className="flex flex-col gap-3">
          {rows.map((r) => (
            <li key={r.id} className="flex items-start gap-3">
              <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", dot[r.state])} aria-hidden="true" />
              <div className="min-w-0"><p className="text-sm text-fg">{r.label}</p><p className="text-xs text-muted">{r.text}</p></div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Performance({ o }: { o: OverviewResponse }) {
  const p = o.performance;
  const row = (label: string, value: string, note?: string | null) => (
    <div key={label} className="min-w-0">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className={cn("numeric text-sm font-medium", value === "Not available" ? "text-muted" : "text-fg")}>{value}</dd>
      {note && <dd className="text-xs text-muted">{note}</dd>}
    </div>
  );
  return (
    <Card>
      <CardHeader><CardTitle>Detection performance</CardTitle></CardHeader>
      <dl className="grid grid-cols-2 gap-4 sm:grid-cols-5">
        {row("Videos analysed", p.videos_analysed.toLocaleString())}
        {row("Frames analysed", p.frames_analysed.toLocaleString())}
        {row("Detections", p.detections.toLocaleString())}
        {row("Average speed", p.avg_fps == null ? "Not available" : `${p.avg_fps.toFixed(1)} FPS`, p.avg_fps_note)}
        {row("Incidents per video", p.incidents_per_video == null ? "Not available" : p.incidents_per_video.toFixed(1))}
      </dl>
      <div className="mt-4 border-t border-line pt-4">
        <h3 className="text-xs font-medium text-muted">Accuracy (precision, recall, F1)</h3>
        {p.accuracy.available
          ? <p className="mt-1 text-sm text-fg-2">From the last evaluation run.</p>
          : <p className="mt-1 text-sm text-fg-2"><span className="font-medium text-muted">Not available.</span> {p.accuracy.reason}</p>}
      </div>
    </Card>
  );
}

function describeSeries(name: string, xs: { label: string; count: number }[]): string {
  const total = xs.reduce((a, b) => a + b.count, 0);
  if (!total) return `${name}: no incidents.`;
  const top = xs.reduce((a, b) => (b.count > a.count ? b : a));
  return `${name}: ${total} incidents in total, the most (${top.count}) at ${top.label}.`;
}

export function Dashboard() {
  const [includeSample, setIncludeSample] = useState(true);
  const { data: o, loading, error, refetch } = useOverview(includeSample);

  const header = (
    <PageHeader
      title="Overview"
      description="What RoadGuard AI has detected, how it is performing, and what needs review."
      actions={
        <div className="flex flex-wrap items-center gap-3">
          {o && o.sample.incidents + o.sample.uploads > 0 && (
            <label className="flex cursor-pointer items-center gap-2 text-sm text-fg-2">
              <input type="checkbox" checked={!includeSample} onChange={(e) => setIncludeSample(!e.target.checked)} className="size-4" />
              Hide sample data
            </label>
          )}
          <Link
            to="/review-queue"
            className="inline-flex h-8 items-center gap-1.5 rounded-sm border border-ink-border bg-ink-700 px-3 text-xs font-medium text-text-primary transition-colors hover:bg-ink-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <ClipboardCheck className="size-3.5" aria-hidden="true" /> Review queue
          </Link>
          <Link
            to="/upload"
            className="inline-flex h-8 items-center gap-1.5 rounded-sm bg-primary px-3 text-xs font-medium text-primary-fg transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <UploadCloud className="size-3.5" aria-hidden="true" /> Analyze clip
          </Link>
        </div>
      }
    />
  );

  if (loading && !o) {
    return (
      <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading overview">
        {header}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-28" />)}</div>
        <div className="grid gap-6 lg:grid-cols-3">
          <Skeleton className="h-72 lg:col-span-2" />
          <Skeleton className="h-72" />
        </div>
        <Skeleton className="h-64" />
      </div>
    );
  }
  if (error && !o) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <ErrorState
          title="The overview could not be loaded"
          reason={`${error}. Check that the backend is running on port 8000.`}
          onRetry={() => void refetch()}
          retryLabel="Try again"
        />
      </div>
    );
  }
  if (!o) return null;

  const k = o.kpis;
  const sampleHere = includeSample ? o.sample.incidents : 0;
  const trendDescription = describeSeries("Incidents per day", o.trend.map((d) => ({ label: d.date, count: d.count })));
  const hourDescription = describeSeries("Incidents by hour", o.hourly.map((h) => ({ label: `${String(h.hour).padStart(2, "0")}:00`, count: h.count })));
  const empty = k.total_incidents === 0;

  return (
    <div className="flex flex-col gap-6">
      {header}

      {sampleHere > 0 && (
        <p role="note" className="flex flex-wrap items-center gap-2 rounded-sm border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning-text">
          <SampleBadge /> These numbers include {sampleHere} sample incident{sampleHere === 1 ? "" : "s"} from simulated demos. Tick “Hide sample data” to see only real detections.
        </p>
      )}
      {!includeSample && o.sample.incidents > 0 && (
        <p role="note" className="rounded-sm border border-line bg-elevated px-3 py-2 text-sm text-fg-2">Sample data is hidden ({o.sample.incidents} sample incident{o.sample.incidents === 1 ? "" : "s"} not counted).</p>
      )}

      <section aria-label="Key figures" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Total incidents" value={k.total_incidents.toLocaleString()} icon={ShieldAlert} />
        <Kpi label="High severity" value={k.high_severity.toLocaleString()} icon={Siren} tone={k.high_severity ? "danger" : undefined} />
        <Kpi label="Videos processed" value={k.videos_processed.toLocaleString()} icon={Film} />
        <Kpi label="Avg. confidence score" value={k.avg_confidence == null ? "Not available" : `${k.avg_confidence.toFixed(0)}%`}
          hint={k.avg_confidence == null ? "No incidents yet." : "Rule score, not a probability."} icon={Target} />
      </section>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>Recent alerts</CardTitle>
            <Link to="/incidents" className="flex items-center gap-1 rounded-sm text-sm text-primary-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">View all <ArrowRight className="size-3.5" aria-hidden="true" /></Link>
          </CardHeader>
          {o.recent.length === 0 ? <p className="py-8 text-center text-sm text-muted">No incidents yet. Alerts appear here as soon as one is detected.</p> : (
            <ul className="divide-y divide-line">
              {o.recent.map((i) => {
                const a = fromIncident(i);
                return (
                  <li key={i.id}>
                    <Link to={`/incidents?open=${i.id}`} className="-mx-2 flex items-center gap-4 rounded-sm px-2 py-3 transition-colors hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                      {a.snapshotUrl
                        ? <img src={a.snapshotUrl} alt="" width={40} height={40} loading="lazy" className="size-10 shrink-0 rounded bg-elevated object-cover" />
                        : <span className="size-10 shrink-0 rounded bg-elevated" aria-hidden="true" />}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm text-fg">{a.shortLabel}</span>
                        <span className="block truncate text-xs text-muted">{i.location_label || i.video_source || "No location"} · {timeAgo(i.created_at)}</span>
                      </span>
                      {a.isSample && <SampleBadge className="hidden sm:inline-flex" />}
                      <Badge severity={i.severity}>{i.severity}</Badge>
                      <Badge status={i.status} className="hidden sm:inline-flex" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
        <HealthCard />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2"><OverviewLivePanel upload={o.latest_upload} /></div>
        <Card>
          <CardHeader><CardTitle>Severity distribution</CardTitle></CardHeader>
          {empty ? <p className="py-16 text-center text-sm text-muted">No incidents yet.</p> : (
            <figure aria-label={`Severity distribution: ${o.severity.High} high, ${o.severity.Medium} medium, ${o.severity.Low} low.`}>
              <SeverityDonut data={o.severity} />
              <figcaption className="mt-4 flex items-center justify-center gap-4 text-xs text-fg-2">
                <span className="flex items-center gap-1.5"><Badge severity="Low" />{o.severity.Low}</span>
                <span className="flex items-center gap-1.5"><Badge severity="Medium" />{o.severity.Medium}</span>
                <span className="flex items-center gap-1.5"><Badge severity="High" />{o.severity.High}</span>
              </figcaption>
            </figure>
          )}
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>Detection trends</CardTitle><span className="text-xs text-muted">Last {o.trend.length} days, your local time</span></CardHeader>
          {empty ? <p className="py-16 text-center text-sm text-muted">No incidents in this period.</p> : (
            <figure aria-label={trendDescription}><IncidentsTimeline data={o.trend} /></figure>
          )}
        </Card>
        <Card>
          <CardHeader><CardTitle>Hourly activity</CardTitle></CardHeader>
          {empty ? <p className="py-16 text-center text-sm text-muted">No incidents yet.</p> : (
            <figure aria-label={hourDescription}><PeakHoursBar data={o.hourly} /><figcaption className="mt-2 text-xs text-muted">{o.hourly_basis}</figcaption></figure>
          )}
        </Card>
      </div>

      <Performance o={o} />
    </div>
  );
}
