import { useState } from "react";
import { Link } from "react-router-dom";
import { Clock, Film, Info, MapPin, ShieldAlert, Target, TriangleAlert } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
import { SampleBadge } from "@/components/live/SourceBadge";
import { PeakHoursBar } from "@/components/charts/PeakHoursBar";
import { SeverityDonut } from "@/components/charts/SeverityDonut";
import { IncidentsOverTimeBar } from "@/components/charts/IncidentsOverTimeBar";
import { CategoryBarChart, type CategoryBarDatum } from "@/components/charts/CategoryBarChart";
import {
  useAnalyticsSummary,
  useDistributions,
  useEvaluation,
  useHotspots,
  usePeakHours,
  useTimeseries,
} from "@/hooks/useAnalytics";
import { useFeatureFlags } from "@/hooks/useFeatureFlags";
import { cn } from "@/lib/cn";

const selectCls =
  "h-9 rounded-sm border border-line-strong bg-card px-2.5 text-sm text-fg focus:border-primary focus:outline-none";

function Kpi({ label, value, hint, icon: Icon }: { label: string; value: string; hint?: string; icon: LucideIcon }) {
  const missing = value === "Not available";
  return (
    <Card>
      <div className="flex items-start justify-between">
        <span className="text-sm text-fg-2">{label}</span>
        <Icon className="size-4 text-muted" aria-hidden="true" />
      </div>
      <p className={cn("numeric mt-2 font-semibold", missing ? "text-base text-muted" : "text-2xl text-fg")}>
        {value}
      </p>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </Card>
  );
}

function MetricTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-line bg-elevated p-4 text-center">
      <p className="numeric text-2xl font-semibold text-fg">{value}</p>
      <p className="mt-1 text-xs text-fg-2">{label}</p>
    </div>
  );
}

function ConfusionCell({ label, value, tone }: { label: string; value: number; tone: "good" | "bad" }) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center rounded-md border p-4",
        tone === "good" ? "border-success/30 bg-success/10" : "border-danger/30 bg-danger/10"
      )}
    >
      <span className="numeric text-xl font-semibold text-fg">{value}</span>
      <span className="mt-1 text-xs text-fg-2">{label}</span>
    </div>
  );
}

function describeSeries(name: string, xs: { label: string; count: number }[]): string {
  const total = xs.reduce((a, b) => a + b.count, 0);
  if (!total) return `${name}: no incidents.`;
  const top = xs.reduce((a, b) => (b.count > a.count ? b : a));
  return `${name}: ${total} incidents in total, peaking at ${top.label} (${top.count}).`;
}

export function Analytics() {
  const [days, setDays] = useState(14);
  const [includeSample, setIncludeSample] = useState(true);
  const [includeNearMissesHotspots, setIncludeNearMissesHotspots] = useState(false);
  const { flags } = useFeatureFlags();
  const canToggleNearMisses = Boolean(flags.dbscan_clustering?.enabled || flags.near_miss?.enabled);

  const summary = useAnalyticsSummary(includeSample);
  const timeseries = useTimeseries(days, includeSample);
  const peakHours = usePeakHours(includeSample);
  const hotspots = useHotspots(8, includeSample, includeNearMissesHotspots);
  const distributions = useDistributions(includeSample);
  const evaluation = useEvaluation();

  const initialLoading =
    summary.loading || timeseries.loading || peakHours.loading || hotspots.loading || distributions.loading;
  const firstError =
    summary.error || timeseries.error || peakHours.error || hotspots.error || distributions.error;

  const refetchAll = () => {
    void summary.refetch();
    void timeseries.refetch();
    void peakHours.refetch();
    void hotspots.refetch();
    void distributions.refetch();
    void evaluation.refetch();
  };

  const s = summary.data;
  const sampleCount = s.sample_incidents ?? 0;

  const header = (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold">Analytics</h1>
        <p className="mt-1 text-sm text-fg-2">
          Patterns across detected incidents, plus offline evaluation results when available.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2">
          <label htmlFor="analytics-days" className="text-xs text-muted">
            Time window
          </label>
          <select
            id="analytics-days"
            className={selectCls}
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
          >
            <option value={7}>Last 7 days</option>
            <option value={14}>Last 14 days</option>
            <option value={30}>Last 30 days</option>
          </select>
        </div>
        {sampleCount > 0 && (
          <label className="flex cursor-pointer items-center gap-2 text-sm text-fg-2">
            <input
              type="checkbox"
              className="size-4"
              checked={!includeSample}
              onChange={(e) => setIncludeSample(!e.target.checked)}
            />
            Hide sample data
          </label>
        )}
      </div>
    </div>
  );

  if (initialLoading && s.total_incidents === 0 && !firstError) {
    return (
      <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading analytics">
        {header}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
        <div className="grid gap-4 lg:grid-cols-3">
          <Skeleton className="h-72 lg:col-span-2" />
          <Skeleton className="h-72" />
        </div>
      </div>
    );
  }

  if (firstError) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <Card role="alert" className="flex flex-col items-center gap-3 py-12 text-center">
          <TriangleAlert className="size-6 text-danger-text" aria-hidden="true" />
          <h2 className="text-base font-semibold">Analytics could not be loaded</h2>
          <p className="max-w-md text-sm text-fg-2">
            {firstError}. Check that the backend is running on port 8000.
          </p>
          <Button onClick={refetchAll}>Try again</Button>
        </Card>
      </div>
    );
  }

  const empty = s.total_incidents === 0;
  const trendDesc = describeSeries(
    "Incidents per day",
    timeseries.data.days.map((d) => ({ label: d.date, count: d.count }))
  );
  const hourDesc = describeSeries(
    "Incidents by detection hour",
    peakHours.data.hours.map((h) => ({ label: `${String(h.hour).padStart(2, "0")}:00`, count: h.count }))
  );

  const statusBars: CategoryBarDatum[] = [
    { label: "Pending", count: s.by_status.pending_review ?? 0, tone: "warning" },
    { label: "Confirmed", count: s.by_status.confirmed ?? 0, tone: "danger" },
    { label: "False alarm", count: s.by_status.false_alarm ?? 0, tone: "success" },
    { label: "Unverified", count: s.by_status.unverified ?? 0, tone: "muted" },
  ];
  const statusDesc = statusBars.map((b) => `${b.label}: ${b.count}`).join(", ");

  const confidenceBars: CategoryBarDatum[] = distributions.data.confidence_buckets.map((b) => ({
    label: b.range,
    count: b.count,
    tone: b.range === "80-100" ? "danger" : b.range === "60-79" ? "warning" : "primary",
  }));
  const confidenceDesc = describeSeries("Rule score distribution", confidenceBars);

  const classBars: CategoryBarDatum[] = distributions.data.vehicle_classes.map((v) => ({
    label: v.name,
    count: v.count,
    tone: "primary",
  }));
  const classDesc = describeSeries("Detected vehicle classes", classBars);

  const evalData = evaluation.data;
  const evalDate = evalData.run_date || evalData.evaluated_at;

  return (
    <div className="flex flex-col gap-6">
      {header}

      {includeSample && sampleCount > 0 && (
        <p
          role="note"
          className="flex flex-wrap items-center gap-2 rounded-sm border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning-text"
        >
          <SampleBadge /> These charts include {sampleCount} sample incident{sampleCount === 1 ? "" : "s"} from simulated demos. Tick &ldquo;Hide sample data&rdquo; to inspect only real detections.
        </p>
      )}
      {!includeSample && sampleCount > 0 && (
        <p role="note" className="rounded-sm border border-line bg-elevated px-3 py-2 text-sm text-fg-2">
          Sample data is hidden ({sampleCount} sample incident{sampleCount === 1 ? "" : "s"} excluded).
        </p>
      )}

      <section aria-label="Analytics summary" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi label="Total incidents" value={s.total_incidents.toLocaleString()} icon={ShieldAlert} />
        <Kpi
          label="Avg. confidence score"
          value={s.average_confidence == null ? "Not available" : `${s.average_confidence.toFixed(1)}%`}
          hint={s.average_confidence == null ? "No incidents yet." : "Rule score (0-100), not a probability."}
          icon={Target}
        />
        <Kpi
          label="Avg. review time"
          value={
            s.average_response_time_seconds == null
              ? "Not available"
              : `${s.average_response_time_seconds.toFixed(1)}s`
          }
          hint={
            s.average_response_time_seconds == null
              ? "No incidents have been reviewed yet."
              : "From detection to human decision."
          }
          icon={Clock}
        />
        <Kpi label="Active video sources" value={s.active_sources.toLocaleString()} icon={Film} />
      </section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Incidents over time</CardTitle>
            <span className="text-xs text-muted">Last {days} days, your local time</span>
          </CardHeader>
          {empty ? (
            <p className="py-16 text-center text-sm text-muted">No incidents in this period.</p>
          ) : (
            <figure aria-label={trendDesc}>
              <IncidentsOverTimeBar data={timeseries.data.days} />
              <figcaption className="mt-2 text-xs text-muted">
                {trendDesc} {timeseries.data.basis ?? ""}
              </figcaption>
            </figure>
          )}
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Severity breakdown</CardTitle>
          </CardHeader>
          {empty ? (
            <p className="py-16 text-center text-sm text-muted">No incidents yet.</p>
          ) : (
            <figure aria-label={`Severity breakdown: ${s.by_severity.High} high, ${s.by_severity.Medium} medium, ${s.by_severity.Low} low.`}>
              <SeverityDonut data={s.by_severity} />
              <figcaption className="mt-4 flex flex-wrap items-center justify-center gap-4 text-xs text-fg-2">
                <span className="flex items-center gap-1.5">
                  <Badge severity="Low" /> {s.by_severity.Low}
                </span>
                <span className="flex items-center gap-1.5">
                  <Badge severity="Medium" /> {s.by_severity.Medium}
                </span>
                <span className="flex items-center gap-1.5">
                  <Badge severity="High" /> {s.by_severity.High}
                </span>
              </figcaption>
            </figure>
          )}
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Hourly detection activity</CardTitle>
          </CardHeader>
          {empty ? (
            <p className="py-16 text-center text-sm text-muted">No incidents yet.</p>
          ) : (
            <figure aria-label={hourDesc}>
              <PeakHoursBar data={peakHours.data.hours} />
              <figcaption className="mt-2 text-xs text-muted">
                {hourDesc}{" "}
                {peakHours.data.basis ??
                  "Hour of day (your local time) when each incident was DETECTED, not when the footage was recorded."}
              </figcaption>
            </figure>
          )}
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Incidents by review status</CardTitle>
          </CardHeader>
          {empty ? (
            <p className="py-16 text-center text-sm text-muted">No incidents yet.</p>
          ) : (
            <figure aria-label={`Review status breakdown: ${statusDesc}.`}>
              <CategoryBarChart data={statusBars} />
              <figcaption className="mt-2 text-xs text-muted">
                {statusDesc}. Unverified means the review countdown expired without an operator decision (never auto-confirmed).
              </figcaption>
            </figure>
          )}
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Confidence score distribution</CardTitle>
          </CardHeader>
          {empty ? (
            <p className="py-16 text-center text-sm text-muted">No incidents yet.</p>
          ) : (
            <figure aria-label={confidenceDesc}>
              <CategoryBarChart data={confidenceBars} />
              <figcaption className="mt-2 text-xs text-muted">
                {confidenceDesc} {distributions.data.confidence_note}
              </figcaption>
            </figure>
          )}
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Involved vehicle classes</CardTitle>
          </CardHeader>
          {classBars.length === 0 ? (
            <p className="py-16 text-center text-sm text-muted">
              No vehicle class labels recorded yet.
            </p>
          ) : (
            <figure aria-label={classDesc}>
              <CategoryBarChart data={classBars} unitLabel="Incidents" />
              <figcaption className="mt-2 text-xs text-muted">
                {classDesc} {distributions.data.vehicle_classes_basis}
              </figcaption>
            </figure>
          )}
        </Card>
      </div>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle>Top hotspot locations</CardTitle>
            {hotspots.data.clustering_method === "dbscan" && (
              <span className="rounded-sm border border-primary/30 bg-primary/10 px-2 py-0.5 text-xs text-primary-text">
                DBSCAN ({hotspots.data.eps_meters ?? 200}m, min {hotspots.data.min_samples ?? 3})
              </span>
            )}
            {hotspots.data.clustering_method === "grid_fallback" && (
              <span className="rounded-sm border border-line bg-elevated px-2 py-0.5 text-xs text-fg-2">
                Grid fallback
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {canToggleNearMisses && (
              <label className="flex cursor-pointer items-center gap-1.5 text-xs text-fg-2">
                <input
                  type="checkbox"
                  className="size-3.5"
                  checked={includeNearMissesHotspots}
                  onChange={(e) => setIncludeNearMissesHotspots(e.target.checked)}
                />
                Include near-misses
              </label>
            )}
            <Link to="/map" className="text-sm text-primary-text hover:underline">
              Open incident map
            </Link>
          </div>
        </CardHeader>
        {hotspots.data.fallback_reason && (
          <p className="mb-3 text-xs text-muted">{hotspots.data.fallback_reason}</p>
        )}
        {hotspots.data.locations.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted">
            {(hotspots.data.noise_count ?? 0) > 0
              ? `No dense DBSCAN hotspot clusters formed (${hotspots.data.noise_count} isolated point${hotspots.data.noise_count === 1 ? "" : "s"} treated as noise).`
              : "No located incidents yet. Coordinates are recorded from saved cameras or upload forms."}
          </p>
        ) : (
          <div className="flex flex-col gap-3">
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {hotspots.data.locations.map((loc, i) => (
                <li
                  key={`${loc.lat}-${loc.lng}-${loc.cluster_id ?? i}`}
                  className="flex items-center gap-3 rounded-sm border border-line bg-elevated/50 px-3 py-2"
                >
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-elevated text-xs text-fg-2">
                    {i + 1}
                  </span>
                  <MapPin className="size-3.5 shrink-0 text-muted" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-fg">{loc.label || "Recorded coordinates"}</p>
                    <p className="font-mono text-[11px] text-muted">
                      {loc.lat.toFixed(3)}, {loc.lng.toFixed(3)}
                    </p>
                  </div>
                  <span className="numeric text-sm font-semibold text-fg">{loc.count}</span>
                </li>
              ))}
            </ul>
            {(hotspots.data.noise_count ?? 0) > 0 && (
              <p className="text-xs text-muted">
                {hotspots.data.noise_count} isolated incident{hotspots.data.noise_count === 1 ? "" : "s"} classified as DBSCAN noise (not merged into clusters).
              </p>
            )}
            {(hotspots.data.unlocated_count ?? 0) > 0 && (
              <p className="text-xs text-muted">
                {hotspots.data.unlocated_count} incident{hotspots.data.unlocated_count === 1 ? " has" : "s have"} no coordinates and {hotspots.data.unlocated_count === 1 ? "is" : "are"} excluded from hotspots.
              </p>
            )}
          </div>
        )}
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Detection accuracy (offline evaluation)</CardTitle>
          {evalData.available && (
            <span className="text-xs text-muted">
              {evalData.dataset_name ? `Dataset: ${evalData.dataset_name}` : "Labelled evaluation"}
              {evalDate ? ` · Run ${new Date(evalDate).toLocaleDateString()}` : ""}
            </span>
          )}
        </CardHeader>

        {evaluation.loading ? (
          <Skeleton className="h-36" />
        ) : evaluation.error ? (
          <p role="alert" className="text-sm text-danger-text">
            Could not check offline evaluation results ({evaluation.error}).
          </p>
        ) : !evalData.available ? (
          <div className="flex items-start gap-3 rounded-md border border-dashed border-line p-5 text-sm text-fg-2">
            <Info className="mt-0.5 size-4 shrink-0 text-warning-text" aria-hidden="true" />
            <div>
              <p className="font-medium text-fg">Not available</p>
              <p className="mt-1">
                {evalData.reason ||
                  evalData.message ||
                  "No evaluation has been run. Precision, recall and F1 are only reported from evaluate.py run on a labelled test set."}
              </p>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-5">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-5">
              <MetricTile
                label="Accuracy"
                value={evalData.accuracy != null ? `${evalData.accuracy}%` : "Not available"}
              />
              <MetricTile
                label="Precision"
                value={evalData.precision != null ? `${evalData.precision}%` : "Not available"}
              />
              <MetricTile
                label="Recall"
                value={evalData.recall != null ? `${evalData.recall}%` : "Not available"}
              />
              <MetricTile
                label="F1 score"
                value={evalData.f1_score != null ? `${evalData.f1_score}%` : "Not available"}
              />
              {evalData.false_alarms_per_hour != null && (
                <MetricTile label="False alarms / hr" value={String(evalData.false_alarms_per_hour)} />
              )}
            </div>

            {evalData.confusion_matrix && (
              <div>
                <p className="mb-2 text-xs font-medium text-muted">
                  Confusion matrix{evalData.sample_size != null ? ` (n = ${evalData.sample_size})` : ""}
                </p>
                <div className="grid max-w-sm grid-cols-2 gap-2">
                  <ConfusionCell label="True positive" value={evalData.confusion_matrix.tp} tone="good" />
                  <ConfusionCell label="False positive" value={evalData.confusion_matrix.fp} tone="bad" />
                  <ConfusionCell label="False negative" value={evalData.confusion_matrix.fn} tone="bad" />
                  <ConfusionCell label="True negative" value={evalData.confusion_matrix.tn} tone="good" />
                </div>
              </div>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}
