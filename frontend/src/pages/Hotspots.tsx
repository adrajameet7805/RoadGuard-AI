import { useState } from "react";
import { Link } from "react-router-dom";
import { Layers, MapPin, MapPinOff, Radar, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { DataTable, type DataColumn } from "@/components/ui/DataTable";
import { ErrorState } from "@/components/ui/ErrorState";
import { HonestLabel } from "@/components/ui/HonestLabel";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatCard } from "@/components/ui/StatCard";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { useHotspots } from "@/hooks/useAnalytics";
import { useFeatureFlags } from "@/hooks/useFeatureFlags";
import { cn } from "@/lib/cn";
import type { HotspotLocation } from "@/lib/types";

export function Hotspots() {
  const { flags, loaded: flagsLoaded } = useFeatureFlags();
  const [includeSample, setIncludeSample] = useState(true);
  const [includeNearMisses, setIncludeNearMisses] = useState(false);

  const canToggleNearMisses = Boolean(flags.dbscan_clustering?.enabled || flags.near_miss?.enabled);
  const dbscanOff = flagsLoaded && Object.keys(flags).length > 0 && flags.dbscan_clustering?.enabled === false;
  const { data, loading, error, refetch } = useHotspots(15, includeSample, includeNearMisses);

  const clusters = data.locations ?? [];
  const noise = data.noise ?? [];
  const method = data.clustering_method ?? (dbscanOff ? "grid" : undefined);

  const columns: DataColumn<HotspotLocation>[] = [
    {
      key: "cluster",
      header: "Cluster",
      sortValue: (r) => r.cluster_id ?? 0,
      render: (r) => (
        <span className="font-mono text-xs text-fg">
          {r.cluster_id != null ? `Cluster #${r.cluster_id}` : "Grid cell"}
        </span>
      ),
    },
    {
      key: "label",
      header: "Area / Centroid",
      sortValue: (r) => r.label ?? "",
      render: (r) => (
        <div>
          <p className="text-sm font-medium text-fg">{r.label ?? "Unnamed zone"}</p>
          <p className="numeric text-xs text-muted">{r.lat.toFixed(5)}, {r.lng.toFixed(5)}</p>
        </div>
      ),
    },
    {
      key: "count",
      header: "Incidents",
      align: "right",
      sortValue: (r) => r.count,
      render: (r) => <span className="numeric font-semibold text-fg">{r.count}</span>,
    },
  ];

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <PageHeader
        title="Hotspots"
        description="Spatial clustering of incidents with real coordinates. Unlocated incidents are kept separate and never guessed."
        breadcrumbs={[{ label: "Analyze" }, { label: "Hotspots" }]}
        badge={
          <StatusBadge
            kind={method === "dbscan" ? "flag_on" : "flag_off"}
            label={method === "dbscan" ? "DBSCAN active" : method === "grid_fallback" ? "Grid fallback" : "Grid mode"}
          />
        }
        actions={
          <Button variant="secondary" size="sm" onClick={() => void refetch()} disabled={loading}>
            <RefreshCw className={cn("size-3.5", loading && "animate-spin")} aria-hidden="true" />
            Refresh
          </Button>
        }
      />

      <HonestLabel variant="statistical_grouping" />

      {dbscanOff && (
        <Card className="border-warning/35 bg-warning/10">
          <p className="text-sm font-medium text-warning-text">Haversine DBSCAN clustering flag is OFF</p>
          <p className="mt-1 text-xs text-fg-2">
            Showing coarse lat/lng grid grouping. Enable <code>ROADGUARD_FLAG_DBSCAN_CLUSTERING=true</code> in <code>backend/.env</code> to run Haversine DBSCAN clustering with outlier noise separation.
          </p>
        </Card>
      )}

      {data.fallback_reason && (
        <Card className="border-line bg-elevated/70">
          <p className="text-xs text-fg-2">{data.fallback_reason}</p>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Clusters found" value={loading ? undefined : clusters.length} icon={Layers} loading={loading} />
        <StatCard label="Noise / outliers" value={loading ? undefined : (data.noise_count ?? noise.length)} icon={Radar} loading={loading} />
        <StatCard label="Unlocated (excluded)" value={loading ? undefined : (data.unlocated_count ?? 0)} icon={MapPinOff} loading={loading} />
        <StatCard
          label="DBSCAN radius (eps)"
          value={loading ? undefined : (data.eps_meters ?? null)}
          suffix=" m"
          icon={MapPin}
          loading={loading}
          hint={data.min_samples ? `min_samples: ${data.min_samples}` : undefined}
          unavailableReason="Configured only when DBSCAN clustering is active."
        />
      </div>

      <Card className="flex flex-wrap items-center gap-5 py-3 text-sm">
        <label className="flex items-center gap-2 text-fg-2">
          <input
            type="checkbox"
            checked={includeSample}
            onChange={(e) => setIncludeSample(e.target.checked)}
          />
          <span>Include sample data</span>
        </label>
        <label className={cn("flex items-center gap-2", canToggleNearMisses ? "text-fg-2" : "text-muted opacity-60")}>
          <input
            type="checkbox"
            disabled={!canToggleNearMisses}
            checked={includeNearMisses}
            onChange={(e) => setIncludeNearMisses(e.target.checked)}
          />
          <span>Include near-misses {!canToggleNearMisses && "(requires near_miss/dbscan flag)"}</span>
        </label>
      </Card>

      {error ? (
        <ErrorState title="Could not load hotspots" reason={error} onRetry={() => void refetch()} />
      ) : (
        <>
          <DataTable
            rows={clusters}
            columns={columns}
            rowKey={(r, ) => `${r.cluster_id ?? "g"}-${r.lat}-${r.lng}`}
            caption="Incident hotspot clusters (statistical groupings, not confirmed dangerous locations)"
            loading={loading}
            defaultSortKey="count"
            emptyTitle="No hotspot clusters yet"
            emptyDescription="Located incidents are required before hotspot clusters can be computed."
            mobileCard={(r) => (
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-medium text-fg">{r.label ?? "Unnamed zone"}</p>
                  <p className="numeric text-xs text-muted">{r.lat.toFixed(5)}, {r.lng.toFixed(5)}</p>
                </div>
                <span className="numeric text-sm font-semibold text-fg">{r.count} incidents</span>
              </div>
            )}
          />

          <Card>
            <CardHeader>
              <CardTitle>Isolated / Noise Points ({noise.length})</CardTitle>
            </CardHeader>
            {noise.length === 0 ? (
              <p className="text-sm text-muted">No unclustered noise points in the current selection.</p>
            ) : (
              <ul className="divide-y divide-line text-sm">
                {noise.map((n, idx) => (
                  <li key={`${n.incident_id ?? idx}`} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <div>
                      <span className="font-medium text-fg">{n.label ?? "Unnamed coordinate"}</span>
                      <span className="ml-2 numeric text-xs text-muted">{n.lat.toFixed(5)}, {n.lng.toFixed(5)}</span>
                    </div>
                    {n.incident_id && (
                      <Link
                        to={`/incidents?open=${encodeURIComponent(n.incident_id)}`}
                        className="text-xs text-primary-text hover:underline"
                      >
                        Inspect {n.incident_id.slice(0, 8)}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
