import { useCallback, useEffect, useState } from "react";
import { Cpu, Database, Flag, HardDrive, Layers, MemoryStick, RefreshCw, Server } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { DataTable, type DataColumn } from "@/components/ui/DataTable";
import { ErrorState } from "@/components/ui/ErrorState";
import { PageHeader } from "@/components/ui/PageHeader";
import { SkeletonCard } from "@/components/ui/Skeleton";
import { StatCard } from "@/components/ui/StatCard";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { useFeatureFlags, type FeatureFlagInfo } from "@/hooks/useFeatureFlags";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import type { HealthPayload } from "@/lib/health";

interface ExtendedHealthPayload extends HealthPayload {
  secondary_model?: {
    enabled?: boolean;
    loaded?: boolean;
    mode?: string;
    path?: string | null;
    error?: string | null;
  };
}

interface TelemetryPayload {
  cpu: { available: boolean; percent?: number; reason?: string };
  memory: { available: boolean; total_mb?: number; used_mb?: number; percent?: number; reason?: string };
  disk: { free_gb: number; total_gb: number; used_percent?: number | null };
  db_size_mb: number | null;
  queues: { active_job: string | null; queued_count: number };
}

export function SystemHealth() {
  const { flags } = useFeatureFlags();
  const [health, setHealth] = useState<ExtendedHealthPayload | null>(null);
  const [telemetry, setTelemetry] = useState<TelemetryPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [h, t] = await Promise.all([
        api.get<ExtendedHealthPayload>("/api/system/health"),
        api.get<TelemetryPayload>("/api/ops/telemetry"),
      ]);
      setHealth(h);
      setTelemetry(t);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not reach backend health endpoints.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const flagRows = Object.values(flags);
  const flagCols: DataColumn<FeatureFlagInfo>[] = [
    { key: "label", header: "Feature", sortValue: (f) => f.label, render: (f) => <span className="font-medium text-fg">{f.label}</span> },
    { key: "env_var", header: "Environment variable", render: (f) => <code className="text-xs text-fg-2">{f.env_var}</code> },
    { key: "source", header: "Source", render: (f) => <span className="text-xs text-muted">{f.source}</span> },
    { key: "enabled", header: "State", align: "right", render: (f) => <StatusBadge kind={f.enabled ? "flag_on" : "flag_off"} label={f.enabled ? "ON" : "OFF"} /> },
  ];

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <PageHeader
        title="System Health"
        description="Live backend diagnostics, CPU & memory utilization, queue depth, storage footprint, and feature flags."
        breadcrumbs={[{ label: "Manage" }, { label: "System Health" }]}
        actions={
          <Button variant="secondary" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={cn("size-3.5", loading && "animate-spin")} aria-hidden="true" /> Refresh
          </Button>
        }
      />

      {loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4" aria-busy="true">
          <SkeletonCard /><SkeletonCard /><SkeletonCard /><SkeletonCard />
        </div>
      ) : error ? (
        <ErrorState title="Backend health check failed" reason={error} onRetry={() => void load()} />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="CPU usage"
              value={telemetry?.cpu.available ? telemetry.cpu.percent : null}
              suffix="%"
              icon={Cpu}
              unavailableReason={telemetry?.cpu.reason ?? "CPU sensor unavailable."}
            />
            <StatCard
              label="Memory usage"
              value={telemetry?.memory.available ? telemetry.memory.percent : null}
              suffix="%"
              icon={MemoryStick}
              hint={telemetry?.memory.available ? `${telemetry.memory.used_mb} / ${telemetry.memory.total_mb} MB` : undefined}
              unavailableReason={telemetry?.memory.reason ?? "Memory telemetry unavailable."}
            />
            <StatCard
              label="Disk free"
              value={telemetry?.disk.free_gb ?? health?.disk.free_gb ?? null}
              suffix=" GB"
              icon={HardDrive}
              tone={health?.disk.low ? "warning" : "neutral"}
              hint={telemetry?.disk.total_gb ? `of ${telemetry.disk.total_gb} GB total` : undefined}
            />
            <StatCard
              label="Queued jobs"
              value={telemetry?.queues.queued_count ?? health?.processing.queued_jobs ?? 0}
              icon={Layers}
              hint={health?.processing.active_job ? `Active: ${health.processing.active_job.slice(0, 8)}` : "Pipeline idle"}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2"><Server className="size-4 text-primary-text" aria-hidden="true" /> Model & Processing</CardTitle>
              </CardHeader>
              <dl className="space-y-2.5 text-sm">
                <div className="flex justify-between gap-2">
                  <dt className="text-muted">Primary detector</dt>
                  <dd className="text-fg">{health?.model.loaded ? `${health.model.name ?? "yolov8n"} (loaded)` : (health?.model.error ?? "Not loaded / loading")}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted">Dual detector</dt>
                  <dd className="text-fg">{health?.secondary_model?.loaded ? "Fine-tuned model loaded" : (health?.secondary_model?.mode ?? "Disabled / fallback")}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted">Last processing FPS</dt>
                  <dd className="numeric text-fg">{health?.processing.last_fps != null ? `${health.processing.last_fps.toFixed(1)} FPS` : (health?.processing.last_fps_note ?? "Not available")}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted">Clip encoder (ffmpeg)</dt>
                  <dd className="text-fg">{health?.clips_playable_in_browser.available ? "Available" : "Unavailable"}</dd>
                </div>
              </dl>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2"><Database className="size-4 text-success-text" aria-hidden="true" /> Storage & Database</CardTitle>
              </CardHeader>
              <dl className="space-y-2.5 text-sm">
                <div className="flex justify-between gap-2">
                  <dt className="text-muted">Database link</dt>
                  <dd className="text-fg">{health?.database.ok ? "Connected" : (health?.database.error ?? "Error")}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted">Local SQLite DB size</dt>
                  <dd className="numeric text-fg">{telemetry?.db_size_mb != null ? `${telemetry.db_size_mb} MB` : "Not available"}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-muted">Active feature flags</dt>
                  <dd className="inline-flex items-center gap-1 text-fg"><Flag className="size-3.5 text-muted" aria-hidden="true" /> {flagRows.filter((f) => f.enabled).length} / {flagRows.length} ON</dd>
                </div>
              </dl>
            </Card>
          </div>

          <DataTable
            rows={flagRows}
            columns={flagCols}
            rowKey={(f) => f.key}
            caption="Runtime feature flags"
            emptyTitle="No flags returned"
            emptyDescription="Enable /api/flags on the backend."
          />
        </>
      )}
    </div>
  );
}
