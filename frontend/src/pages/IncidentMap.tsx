import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Camera as CameraIcon, Flame, MapPin, MapPinOff, TriangleAlert, X } from "lucide-react";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Skeleton } from "@/components/ui/Skeleton";
import { SampleBadge } from "@/components/live/SourceBadge";
import { mapDateRangeError, type MapFiltersState, useIncidentMap } from "@/hooks/useIncidentMap";
import { useFeatureFlags } from "@/hooks/useFeatureFlags";
import type { IncidentStatus, Severity } from "@/lib/types";

const IncidentMapCanvas = lazy(() => import("@/components/map/IncidentMapCanvas"));

const field =
  "h-10 rounded-sm border border-line-strong bg-card px-3 text-sm text-fg placeholder:text-muted focus:border-primary focus:outline-none";

const SEARCH_DELAY = 300;

export function IncidentMap() {
  const [sp, setSp] = useSearchParams();
  const navigate = useNavigate();
  const cameraParam = (sp.get("camera") ?? "").trim();

  const [showHeatmap, setShowHeatmap] = useState(false);
  const [showCameras, setShowCameras] = useState(true);
  const [locationText, setLocationText] = useState("");
  const { flags } = useFeatureFlags();
  const canToggleNearMisses = Boolean(flags.dbscan_clustering?.enabled || flags.near_miss?.enabled);
  const [filters, setFilters] = useState<MapFiltersState>({
    location: "",
    severity: "",
    status: "",
    cameraId: "",
    from: "",
    to: "",
    includeSample: true,
    includeNearMisses: false,
  });

  // Debounce location text so typing does not fire one request per keystroke.
  useEffect(() => {
    if (locationText.trim() === filters.location.trim()) return;
    const t = window.setTimeout(() => {
      setFilters((prev) => ({ ...prev, location: locationText }));
    }, SEARCH_DELAY);
    return () => window.clearTimeout(t);
  }, [locationText, filters.location]);

  const rangeError = mapDateRangeError(filters);
  const { data, cameras, loading, refreshing, error, camerasError, refetch } = useIncidentMap(filters, !rangeError);

  const focusedCamera = useMemo(
    () => (cameraParam ? cameras.find((c) => c.id === cameraParam) ?? null : null),
    [cameraParam, cameras]
  );
  const missingCamera = Boolean(cameraParam && !loading && !camerasError && !focusedCamera);

  const located = data?.located ?? [];
  const unlocated = data?.unlocated ?? [];
  const visibleCameras = useMemo(
    () => (filters.includeSample ? cameras : cameras.filter((c) => !c.is_sample)),
    [cameras, filters.includeSample]
  );

  const hasFilters = Boolean(
    filters.location.trim() ||
      filters.severity ||
      filters.status ||
      filters.cameraId ||
      filters.from ||
      filters.to ||
      !filters.includeSample ||
      filters.includeNearMisses
  );

  const clearFilters = () => {
    setLocationText("");
    setFilters({
      location: "",
      severity: "",
      status: "",
      cameraId: "",
      from: "",
      to: "",
      includeSample: true,
      includeNearMisses: false,
    });
  };

  const focusCamera = (cameraId: string, alsoFilter = false) => {
    const next = new URLSearchParams(sp);
    if (cameraId) next.set("camera", cameraId);
    else next.delete("camera");
    setSp(next, { replace: false });
    if (alsoFilter) {
      setFilters((prev) => ({ ...prev, cameraId }));
    }
  };

  const clearCameraFocus = () => {
    const next = new URLSearchParams(sp);
    next.delete("camera");
    setSp(next, { replace: true });
    if (filters.cameraId === cameraParam) {
      setFilters((prev) => ({ ...prev, cameraId: "" }));
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Incident map</h1>
          <p className="mt-1 text-sm text-fg-2">
            Located incidents and saved cameras. Coordinates come only from cameras or upload forms and are never guessed.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant={showCameras ? "secondary" : "ghost"}
            size="sm"
            onClick={() => setShowCameras((v) => !v)}
            aria-pressed={showCameras}
          >
            <CameraIcon className="size-4" aria-hidden="true" />
            {showCameras ? "Hide cameras" : "Show cameras"}
          </Button>
          <Button
            variant={showHeatmap ? "primary" : "secondary"}
            size="sm"
            onClick={() => setShowHeatmap((v) => !v)}
            aria-pressed={showHeatmap}
          >
            <Flame className="size-4" aria-hidden="true" />
            {showHeatmap ? "Show markers" : "Show heatmap"}
          </Button>
        </div>
      </div>

      <Card>
        <div role="search" aria-label="Filter incident map" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-48 flex-1">
              <label htmlFor="map-location" className="mb-1 block text-xs text-muted">
                Location or source
              </label>
              <input
                id="map-location"
                type="search"
                value={locationText}
                onChange={(e) => setLocationText(e.target.value)}
                placeholder="Filter by place or video name"
                className={`${field} w-full`}
              />
            </div>

            <div>
              <label htmlFor="map-severity" className="mb-1 block text-xs text-muted">
                Severity
              </label>
              <select
                id="map-severity"
                className={field}
                value={filters.severity}
                onChange={(e) => setFilters((p) => ({ ...p, severity: e.target.value as "" | Severity }))}
              >
                <option value="">All severities</option>
                <option value="High">High</option>
                <option value="Medium">Medium</option>
                <option value="Low">Low</option>
              </select>
            </div>

            <div>
              <label htmlFor="map-status" className="mb-1 block text-xs text-muted">
                Status
              </label>
              <select
                id="map-status"
                className={field}
                value={filters.status}
                onChange={(e) => setFilters((p) => ({ ...p, status: e.target.value as "" | IncidentStatus }))}
              >
                <option value="">All statuses</option>
                <option value="pending_review">Pending review</option>
                <option value="confirmed">Confirmed</option>
                <option value="false_alarm">False alarm</option>
                <option value="unverified">Unverified</option>
              </select>
            </div>

            <div>
              <label htmlFor="map-camera" className="mb-1 block text-xs text-muted">
                Camera
              </label>
              <select
                id="map-camera"
                className={field}
                value={filters.cameraId}
                onChange={(e) => {
                  const id = e.target.value;
                  setFilters((p) => ({ ...p, cameraId: id }));
                  if (id) focusCamera(id, false);
                  else clearCameraFocus();
                }}
              >
                <option value="">All cameras</option>
                {cameras.map((cam) => (
                  <option key={cam.id} value={cam.id}>
                    {cam.name}
                    {cam.is_sample ? " (sample)" : ""}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="map-from" className="mb-1 block text-xs text-muted">
                From
              </label>
              <input
                id="map-from"
                type="date"
                className={field}
                value={filters.from}
                max={filters.to || undefined}
                onChange={(e) => setFilters((p) => ({ ...p, from: e.target.value }))}
              />
            </div>

            <div>
              <label htmlFor="map-to" className="mb-1 block text-xs text-muted">
                To
              </label>
              <input
                id="map-to"
                type="date"
                className={field}
                value={filters.to}
                min={filters.from || undefined}
                onChange={(e) => setFilters((p) => ({ ...p, to: e.target.value }))}
              />
            </div>

            <label className="flex h-10 cursor-pointer items-center gap-2 px-1 text-sm text-fg-2">
              <input
                type="checkbox"
                className="size-4"
                checked={!filters.includeSample}
                onChange={(e) => setFilters((p) => ({ ...p, includeSample: !e.target.checked }))}
              />
              Hide sample data
            </label>

            {canToggleNearMisses && (
              <label className="flex h-10 cursor-pointer items-center gap-2 px-1 text-sm text-fg-2">
                <input
                  type="checkbox"
                  className="size-4"
                  checked={Boolean(filters.includeNearMisses)}
                  onChange={(e) => setFilters((p) => ({ ...p, includeNearMisses: e.target.checked }))}
                />
                Include near-misses
              </label>
            )}

            {hasFilters && (
              <Button variant="ghost" onClick={clearFilters}>
                Clear filters
              </Button>
            )}
          </div>

          {rangeError && (
            <p role="alert" className="text-sm text-danger-text">
              {rangeError} Swap them to see results.
            </p>
          )}
        </div>
      </Card>

      {focusedCamera && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-primary/40 bg-primary/10 px-4 py-2.5 text-sm"
        >
          <div className="flex flex-wrap items-center gap-2">
            <CameraIcon className="size-4 text-primary-text" aria-hidden="true" />
            <span className="font-medium text-fg">Focused on camera: {focusedCamera.name}</span>
            {focusedCamera.is_sample && <SampleBadge />}
            <span className="font-mono text-xs text-fg-2">
              ({focusedCamera.latitude.toFixed(4)}, {focusedCamera.longitude.toFixed(4)})
            </span>
          </div>
          <div className="flex items-center gap-2">
            {filters.cameraId !== focusedCamera.id ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setFilters((p) => ({ ...p, cameraId: focusedCamera.id }))}
              >
                Only this camera&apos;s incidents
              </Button>
            ) : (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setFilters((p) => ({ ...p, cameraId: "" }))}
              >
                Show all incidents nearby
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={clearCameraFocus} aria-label="Clear camera focus">
              <X className="size-4" aria-hidden="true" /> Clear focus
            </Button>
          </div>
        </div>
      )}

      {missingCamera && (
        <p role="alert" className="flex items-center justify-between gap-2 rounded-sm border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning-text">
          <span>Camera &ldquo;{cameraParam}&rdquo; was not found.</span>
          <button type="button" className="underline" onClick={clearCameraFocus}>
            Clear camera parameter
          </button>
        </p>
      )}

      {camerasError && (
        <p role="alert" className="rounded-sm border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning-text">
          Saved cameras could not be loaded ({camerasError}). Incident markers are still shown.
        </p>
      )}

      {data && (
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-fg-2">
          <div className="flex flex-wrap items-center gap-3">
            <span data-testid="map-counts" className="font-medium text-fg">
              {data.located_count} on map · {data.unlocated_count} not on the map · {visibleCameras.length}{" "}
              camera{visibleCameras.length === 1 ? "" : "s"}
            </span>
            {data.clustering_method === "dbscan" && (
              <span className="rounded-sm border border-primary/30 bg-primary/10 px-2 py-0.5 text-primary-text">
                DBSCAN hotspots: {data.hotspots.length} ({data.eps_meters ?? 200}m, min {data.min_samples ?? 3})
                {(data.noise_count ?? 0) > 0 ? ` · ${data.noise_count} isolated noise` : ""}
              </span>
            )}
            {data.clustering_method === "grid_fallback" && data.fallback_reason && (
              <span className="rounded-sm border border-line bg-elevated px-2 py-0.5 text-fg-2">
                Grid fallback: {data.fallback_reason}
              </span>
            )}
            {refreshing && <span className="text-muted">Updating…</span>}
          </div>
          <div className="flex flex-wrap items-center gap-4" aria-label="Map legend">
            <span className="flex items-center gap-1.5">
              <span className="inline-block size-2.5 rounded-full bg-danger" aria-hidden="true" /> High
            </span>
            <span className="flex items-center gap-1.5">
              <span className="inline-block size-2.5 rounded-full bg-warning" aria-hidden="true" /> Medium
            </span>
            <span className="flex items-center gap-1.5">
              <span className="inline-block size-2.5 rounded-full bg-success" aria-hidden="true" /> Low
            </span>
            <span className="flex items-center gap-1.5">
              <span className="inline-block size-2.5 rounded-[2px] bg-primary" aria-hidden="true" /> Camera
            </span>
          </div>
        </div>
      )}

      <Card className="h-[460px] overflow-hidden p-0 lg:h-[540px]">
        {rangeError ? (
          <div className="flex h-full items-center justify-center p-6 text-sm text-muted">
            Fix the date range above to load map incidents.
          </div>
        ) : loading && !data ? (
          <div aria-busy="true" aria-label="Loading incident map" className="h-full p-4">
            <Skeleton className="h-full w-full" />
          </div>
        ) : error && !data ? (
          <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
            <TriangleAlert className="size-6 text-danger-text" aria-hidden="true" />
            <p className="text-sm font-medium text-fg">The incident map could not be loaded</p>
            <p className="max-w-md text-sm text-fg-2">
              {error}. Check that the backend is running on port 8000.
            </p>
            <Button onClick={() => void refetch()}>Try again</Button>
          </div>
        ) : located.length === 0 && (!showCameras || visibleCameras.length === 0) ? (
          <div className="flex h-full items-center justify-center p-6">
            {hasFilters ? (
              <EmptyState
                icon={MapPin}
                title="No located incidents or cameras match these filters"
                description={
                  unlocated.length > 0
                    ? `${unlocated.length} matching incident(s) have no coordinates and are listed below under "Not on the map".`
                    : "Try widening your filters or clearing them."
                }
                actionLabel="Clear filters"
                onAction={clearFilters}
              />
            ) : (
              <EmptyState
                icon={MapPin}
                title="No located incidents or cameras yet"
                description={
                  unlocated.length > 0
                    ? `${unlocated.length} incident(s) were recorded without coordinates and are listed below. Add a location when uploading or saving a camera.`
                    : "Incidents appear on the map when you pick a location at upload time or link a saved camera."
                }
                actionLabel="Upload a video"
                onAction={() => navigate("/upload")}
              />
            )}
          </div>
        ) : (
          <div className="relative h-full w-full">
            {error && (
              <p
                role="alert"
                className="absolute left-3 right-3 top-3 z-[1000] rounded-sm border border-danger/40 bg-card/95 px-3 py-2 text-xs text-danger-text shadow-elevate"
              >
                Map refresh failed ({error}). Showing last loaded results.{" "}
                <button type="button" className="underline" onClick={() => void refetch()}>
                  Try again
                </button>
              </p>
            )}
            <Suspense fallback={<Skeleton className="h-full w-full" />}>
              <IncidentMapCanvas
                located={located}
                cameras={visibleCameras}
                focusedCamera={focusedCamera}
                showHeatmap={showHeatmap}
                showCameras={showCameras}
                onFilterCamera={(id) => focusCamera(id, true)}
              />
            </Suspense>
          </div>
        )}
      </Card>

      {(data?.noise?.length ?? 0) > 0 && (
        <Card role="region" aria-label="Isolated incidents (DBSCAN noise)">
          <CardHeader>
            <div className="flex items-center gap-2">
              <MapPin className="size-4 text-muted" aria-hidden="true" />
              <CardTitle>Isolated incidents (DBSCAN noise: {data?.noise?.length})</CardTitle>
            </div>
            <span className="text-xs text-muted">Shown separately from dense hotspot clusters</span>
          </CardHeader>
          <ul className="divide-y divide-line">
            {data?.noise?.map((pt, idx) => (
              <li key={pt.incident_id ?? `${pt.lat}-${pt.lng}-${idx}`} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm">
                <div>
                  <span className="font-medium text-fg">{pt.label || "Recorded coordinates"}</span>{" "}
                  <span className="font-mono text-xs text-muted">
                    ({pt.lat.toFixed(5)}, {pt.lng.toFixed(5)})
                  </span>
                </div>
                {pt.incident_id && (
                  <Link to={`/incidents?open=${pt.incident_id}`} className="text-sm font-medium text-primary-text hover:underline">
                    Open incident
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {unlocated.length > 0 && (
        <Card role="region" aria-label="Not on the map">
          <CardHeader>
            <div className="flex items-center gap-2">
              <MapPinOff className="size-4 text-warning-text" aria-hidden="true" />
              <CardTitle>Not on the map ({unlocated.length})</CardTitle>
            </div>
            <span className="text-xs text-muted">Coordinates are never guessed</span>
          </CardHeader>
          <p className="mb-3 text-sm text-fg-2">
            These matching incidents have no latitude/longitude from a camera record or upload form, so they are excluded from the map and heatmap.
          </p>
          <ul className="divide-y divide-line">
            {unlocated.map((inc) => (
              <li key={inc.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge severity={inc.severity}>{inc.severity}</Badge>
                    <Badge status={inc.status} />
                    {inc.is_sample && <SampleBadge />}
                    <span className="truncate text-sm font-medium text-fg">
                      {inc.short_label || inc.video_source || `Incident ${inc.id}`}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-muted">
                    {inc.location_label ? `${inc.location_label} (no coordinates) · ` : "No coordinates provided · "}
                    {new Date(inc.created_at).toLocaleString()} · {Math.round(inc.confidence)}% rule score
                  </p>
                </div>
                <Link
                  to={`/incidents?open=${inc.id}`}
                  className="text-sm font-medium text-primary-text hover:underline"
                >
                  Open incident
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
