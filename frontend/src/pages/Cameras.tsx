import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Camera as CameraIcon, CheckCircle2, Gauge, RefreshCw, Settings as SettingsIcon } from "lucide-react";
import { CameraManager } from "@/components/settings/CameraManager";
import { SampleBadge } from "@/components/live/SourceBadge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { DataTable, type DataColumn } from "@/components/ui/DataTable";
import { ErrorState } from "@/components/ui/ErrorState";
import { HonestLabel } from "@/components/ui/HonestLabel";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatCard } from "@/components/ui/StatCard";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { useFeatureFlags } from "@/hooks/useFeatureFlags";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import type { Camera } from "@/lib/types";

export function Cameras() {
  const { flags, loaded: flagsLoaded } = useFeatureFlags();
  const speedFlagOff = flagsLoaded && Object.keys(flags).length > 0 && flags.speed_calibration?.enabled === false;

  const [cameras, setCameras] = useState<Camera[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setCameras(await api.get<Camera[]>("/api/cameras"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load camera inventory.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const calibratedCount = cameras.filter((c) => c.calibrated).length;
  const uncalibratedCount = cameras.length - calibratedCount;

  const columns: DataColumn<Camera>[] = [
    {
      key: "name",
      header: "Camera / Source",
      sortValue: (c) => c.name,
      render: (c) => (
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-fg">{c.name}</span>
          {c.is_sample && <SampleBadge className="!px-1.5 !py-0" />}
        </div>
      ),
    },
    {
      key: "source_type",
      header: "Source type",
      sortValue: (c) => c.source_type,
      render: (c) => <span className="text-xs text-fg-2">{c.source_type}</span>,
    },
    {
      key: "coords",
      header: "Coordinates",
      render: (c) => (
        <span className="numeric text-xs text-muted">
          {c.latitude.toFixed(4)}, {c.longitude.toFixed(4)}
        </span>
      ),
    },
    {
      key: "calibrated",
      header: "Speed calibration",
      sortValue: (c) => (c.calibrated ? 1 : 0),
      render: (c) =>
        c.calibrated ? (
          <StatusBadge kind="estimated" label={`Calibrated (${c.calibration?.mode ?? "homography"})`} />
        ) : (
          <StatusBadge kind="flag_off" label="Not calibrated" />
        ),
    },
    {
      key: "link",
      header: "Action",
      align: "right",
      render: () => (
        <Link to="/settings#cameras" className="inline-flex items-center gap-1 text-xs text-primary-text hover:underline">
          <SettingsIcon className="size-3" aria-hidden="true" /> Wizard
        </Link>
      ),
    },
  ];

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <PageHeader
        title="Cameras & Speed Calibration"
        description="Registered camera locations and per-camera geometric calibration for speed estimation."
        breadcrumbs={[{ label: "Manage" }, { label: "Cameras" }]}
        actions={
          <div className="flex flex-wrap gap-2">
            <Link
              to="/settings#cameras"
              className="inline-flex h-8 items-center gap-1.5 rounded-sm border border-line bg-ink-700 px-3 text-sm font-medium text-text-primary hover:bg-ink-600"
            >
              <SettingsIcon className="size-3.5" aria-hidden="true" /> Calibration wizard
            </Link>
            <Button variant="secondary" size="sm" onClick={() => void load()} disabled={loading}>
              <RefreshCw className={cn("size-3.5", loading && "animate-spin")} aria-hidden="true" /> Refresh
            </Button>
          </div>
        }
      />

      <HonestLabel variant="estimated" />

      {speedFlagOff && (
        <Card className="border-warning/35 bg-warning/10">
          <p className="text-sm font-medium text-warning-text">Speed calibration flag is OFF</p>
          <p className="mt-1 text-xs text-fg-2">
            Enable <code>ROADGUARD_FLAG_SPEED_CALIBRATION=true</code> in <code>backend/.env</code> to compute estimated km/h during analysis. Uncalibrated cameras always report <code>Not calibrated</code> / <code>Not available</code>.
          </p>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard label="Registered cameras" value={loading ? undefined : cameras.length} icon={CameraIcon} loading={loading} />
        <StatCard label="Calibrated" value={loading ? undefined : calibratedCount} icon={CheckCircle2} tone="success" loading={loading} />
        <StatCard label="Not calibrated" value={loading ? undefined : uncalibratedCount} icon={Gauge} loading={loading} />
      </div>

      {error ? (
        <ErrorState title="Could not load cameras" reason={error} onRetry={() => void load()} />
      ) : (
        <DataTable
          rows={cameras}
          columns={columns}
          rowKey={(c) => c.id}
          caption="Registered cameras and speed calibration status"
          loading={loading}
          emptyTitle="No cameras registered"
          emptyDescription="Add a camera below or in Settings so uploads can be tied to fixed coordinates and optional speed calibration."
          mobileCard={(c) => (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-fg">{c.name}</span>
                <StatusBadge kind={c.calibrated ? "estimated" : "flag_off"} label={c.calibrated ? "Calibrated" : "Not calibrated"} />
              </div>
              <p className="numeric text-xs text-muted">{c.latitude.toFixed(4)}, {c.longitude.toFixed(4)}</p>
            </div>
          )}
        />
      )}

      <CameraManager />
    </div>
  );
}
