import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, ExternalLink, MapPin, RefreshCw, ShieldAlert } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { DataTable, type DataColumn } from "@/components/ui/DataTable";
import { ErrorState } from "@/components/ui/ErrorState";
import { HonestLabel } from "@/components/ui/HonestLabel";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatCard } from "@/components/ui/StatCard";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { SampleBadge } from "@/components/live/SourceBadge";
import { useFeatureFlags } from "@/hooks/useFeatureFlags";
import { fromIncident } from "@/lib/alerts";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { timeAgo } from "@/lib/time";
import type { Incident, IncidentListResponse, Severity } from "@/lib/types";

export function NearMisses() {
  const { flags, loaded: flagsLoaded } = useFeatureFlags();
  const flagExplicitOff = flagsLoaded && Object.keys(flags).length > 0 && flags.near_miss?.enabled === false;

  const [severity, setSeverity] = useState<"" | Severity>("");
  const [items, setItems] = useState<Incident[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const sevParam = severity ? `&severity=${encodeURIComponent(severity)}` : "";
      const res = await api.get<IncidentListResponse>(
        `/api/incidents?near_miss=only&sort_by=created_at&sort_dir=desc&page_size=50${sevParam}`
      );
      setItems(res.items ?? []);
      setTotal(res.total ?? 0);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load near-miss events.");
    } finally {
      setLoading(false);
    }
  }, [severity]);

  useEffect(() => {
    void load();
  }, [load]);

  const locatedCount = items.filter((i) => i.location_lat != null && i.location_lng != null).length;
  const avgScore = items.length
    ? Math.round(items.reduce((acc, i) => acc + i.confidence, 0) / items.length)
    : null;

  const columns: DataColumn<Incident>[] = [
    {
      key: "id",
      header: "Near-miss",
      sortValue: (r) => r.id,
      render: (r) => (
        <div>
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusBadge kind="near_miss" />
            {r.is_sample && <SampleBadge className="!px-1.5 !py-0" />}
          </div>
          <p className="mt-1 text-xs font-medium text-fg">{fromIncident(r).shortLabel}</p>
          <p className="text-xs text-muted numeric">{r.id.slice(0, 8)}</p>
        </div>
      ),
    },
    {
      key: "severity",
      header: "Severity",
      sortValue: (r) => (r.severity === "High" ? 3 : r.severity === "Medium" ? 2 : 1),
      render: (r) => <Badge severity={r.severity} />,
    },
    {
      key: "confidence",
      header: "Rule score",
      sortValue: (r) => r.confidence,
      render: (r) => <span className="numeric text-fg">{r.confidence.toFixed(0)}%</span>,
    },
    {
      key: "location",
      header: "Location",
      sortValue: (r) => r.location_label ?? "",
      render: (r) => (
        <span className="text-xs text-fg-2">
          {r.location_label ?? (r.location_lat != null ? `${r.location_lat.toFixed(4)}, ${r.location_lng?.toFixed(4)}` : "Not on the map")}
        </span>
      ),
    },
    {
      key: "created_at",
      header: "Detected",
      sortValue: (r) => r.created_at,
      render: (r) => <span className="text-xs text-muted">{timeAgo(r.created_at)}</span>,
    },
    {
      key: "open",
      header: "Inspect",
      align: "right",
      render: (r) => (
        <Link
          to={`/incidents?open=${encodeURIComponent(r.id)}`}
          className="inline-flex items-center gap-1 text-xs text-primary-text hover:underline"
        >
          Open <ExternalLink className="size-3" aria-hidden="true" />
        </Link>
      ),
    },
  ];

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <PageHeader
        title="Near-Misses"
        description="Sub-accident close calls kept strictly separate from confirmed accident counts, analytics, and emergency alerts."
        breadcrumbs={[{ label: "Review" }, { label: "Near-Misses" }]}
        badge={<StatusBadge kind="near_miss" label="Not counted in confirmed accidents" />}
        actions={
          <Button variant="secondary" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={cn("size-3.5", loading && "animate-spin")} aria-hidden="true" />
            Refresh
          </Button>
        }
      />

      <HonestLabel variant="near_miss_separate" />

      {flagExplicitOff && (
        <Card className="border-warning/35 bg-warning/10">
          <p className="text-sm font-medium text-warning-text">Near-miss detection is currently disabled</p>
          <p className="mt-1 text-xs text-fg-2">
            Enable <code>ROADGUARD_FLAG_NEAR_MISS=true</code> in <code>backend/.env</code> and restart the server to log new sub-accident close calls during analysis. Previously logged entries (if any) are still shown below.
          </p>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard label="Logged near-misses" value={loading ? undefined : total} icon={AlertTriangle} tone="warning" loading={loading} />
        <StatCard label="Located on map" value={loading ? undefined : locatedCount} icon={MapPin} loading={loading} />
        <StatCard
          label="Avg rule score"
          value={loading ? undefined : avgScore}
          suffix="%"
          icon={ShieldAlert}
          loading={loading}
          unavailableReason="No near-miss records returned."
        />
      </div>

      <div className="flex items-center justify-between">
        <label className="flex items-center gap-2 text-xs text-fg-2">
          <span>Severity filter</span>
          <select
            aria-label="Filter near-misses by severity"
            value={severity}
            onChange={(e) => setSeverity(e.target.value as "" | Severity)}
            className="h-9 rounded-sm border border-line-strong bg-card px-2.5 text-sm text-fg focus:border-primary focus:outline-none"
          >
            <option value="">All severities</option>
            <option value="High">High</option>
            <option value="Medium">Medium</option>
            <option value="Low">Low</option>
          </select>
        </label>
      </div>

      {error ? (
        <ErrorState title="Could not load near-misses" reason={error} onRetry={() => void load()} />
      ) : (
        <DataTable
          rows={items}
          columns={columns}
          rowKey={(r) => r.id}
          caption="Near-miss events (not counted in confirmed accidents)"
          loading={loading}
          defaultSortKey="created_at"
          emptyTitle="No near-misses recorded"
          emptyDescription="No sub-accident close calls match your filter. Near-misses are never counted in confirmed totals."
          mobileCard={(r) => (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <StatusBadge kind="near_miss" />
                <Badge severity={r.severity} />
              </div>
              <p className="text-sm font-medium text-fg">{fromIncident(r).shortLabel}</p>
              <div className="flex items-center justify-between text-xs text-muted">
                <span>{r.location_label ?? "Not on the map"}</span>
                <Link to={`/incidents?open=${encodeURIComponent(r.id)}`} className="text-primary-text hover:underline">
                  Inspect
                </Link>
              </div>
            </div>
          )}
        />
      )}
    </div>
  );
}
