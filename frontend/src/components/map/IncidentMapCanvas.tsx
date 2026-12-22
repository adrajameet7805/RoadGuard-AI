import { useEffect, useMemo, useRef } from "react";
import { Link } from "react-router-dom";
import { MapContainer, TileLayer, Marker, Popup, useMap } from "react-leaflet";
import MarkerClusterGroup from "react-leaflet-cluster";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { Badge } from "@/components/ui/Badge";
import { SampleBadge } from "@/components/live/SourceBadge";
import { HeatmapLayer } from "@/components/map/HeatmapLayer";
import type { Camera, Incident, Severity } from "@/lib/types";

const SEVERITY_COLOR: Record<Severity, string> = {
  Low: "#10B981",
  Medium: "#F59E0B",
  High: "#EF4444",
};

function severityIcon(severity: Severity) {
  return L.divIcon({
    className: "",
    html: `<span style="display:block;width:14px;height:14px;border-radius:50%;background:${SEVERITY_COLOR[severity]};border:2px solid #FFFFFF;box-shadow:0 0 0 2px ${SEVERITY_COLOR[severity]}55"></span>`,
    iconSize: [14, 14],
    iconAnchor: [7, 7],
  });
}

function cameraIcon(focused: boolean) {
  const ring = focused ? "0 0 0 4px rgba(59,130,246,0.45)" : "0 1px 4px rgba(0,0,0,0.45)";
  const size = focused ? 20 : 16;
  return L.divIcon({
    className: "",
    html: `<span style="display:flex;align-items:center;justify-content:center;width:${size}px;height:${size}px;border-radius:4px;background:#2563EB;border:2px solid #FFFFFF;box-shadow:${ring}"></span>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
}

function MapViewport({
  located,
  cameras,
  focusedCamera,
}: {
  located: Incident[];
  cameras: Camera[];
  focusedCamera: Camera | null;
}) {
  const map = useMap();
  const lastFocusRef = useRef<string | null>(null);

  useEffect(() => {
    if (focusedCamera) {
      map.setView([focusedCamera.latitude, focusedCamera.longitude], 15);
      lastFocusRef.current = focusedCamera.id;
      return;
    }
    const pts: [number, number][] = [
      ...located.map((i) => [i.location_lat as number, i.location_lng as number] as [number, number]),
      ...cameras.map((c) => [c.latitude, c.longitude] as [number, number]),
    ];
    if (pts.length === 1) {
      map.setView(pts[0], 13);
    } else if (pts.length > 1) {
      map.fitBounds(L.latLngBounds(pts), { padding: [40, 40], maxZoom: 14 });
    }
    lastFocusRef.current = null;
  }, [map, focusedCamera, located, cameras]);

  return null;
}

export interface IncidentMapCanvasProps {
  located: Incident[];
  cameras: Camera[];
  focusedCamera: Camera | null;
  showHeatmap: boolean;
  showCameras: boolean;
  onFilterCamera: (cameraId: string) => void;
}

export default function IncidentMapCanvas({
  located,
  cameras,
  focusedCamera,
  showHeatmap,
  showCameras,
  onFilterCamera,
}: IncidentMapCanvasProps) {
  const heatPoints = useMemo<Array<[number, number, number]>>(
    () => located.map((i) => [i.location_lat as number, i.location_lng as number, Math.max(0.2, i.confidence / 100)]),
    [located]
  );

  const visibleCameras = showCameras ? cameras : [];
  const initialCenter: [number, number] = focusedCamera
    ? [focusedCamera.latitude, focusedCamera.longitude]
    : [20, 0];
  const initialZoom = focusedCamera ? 15 : 2;

  return (
    <MapContainer
      center={initialCenter}
      zoom={initialZoom}
      minZoom={2}
      worldCopyJump
      className="h-full w-full"
      style={{ background: "rgb(var(--c-bg))" }}
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <MapViewport located={located} cameras={visibleCameras} focusedCamera={focusedCamera} />

      {showHeatmap ? (
        <HeatmapLayer points={heatPoints} />
      ) : (
        <MarkerClusterGroup chunkedLoading>
          {located.map((incident) => (
            <Marker
              key={incident.id}
              position={[incident.location_lat as number, incident.location_lng as number]}
              icon={severityIcon(incident.severity)}
            >
              <Popup>
                <div className="flex min-w-44 flex-col gap-1.5 text-xs text-slate-800">
                  <div className="flex flex-wrap items-center gap-1">
                    <Badge severity={incident.severity}>{incident.severity}</Badge>
                    <Badge status={incident.status} />
                    {incident.is_sample && <SampleBadge />}
                  </div>
                  <strong className="text-sm font-semibold">{incident.location_label || "Recorded coordinates"}</strong>
                  {incident.short_label && <span className="text-slate-600">{incident.short_label}</span>}
                  <span>{new Date(incident.created_at).toLocaleString()}</span>
                  <span>{Math.round(incident.confidence)}% rule score</span>
                  <Link
                    to={`/incidents?open=${incident.id}`}
                    className="mt-1 inline-block font-medium text-blue-700 underline"
                  >
                    Open incident
                  </Link>
                </div>
              </Popup>
            </Marker>
          ))}
        </MarkerClusterGroup>
      )}

      {visibleCameras.map((cam) => {
        const isFocused = focusedCamera?.id === cam.id;
        return (
          <Marker
            key={`cam-${cam.id}`}
            position={[cam.latitude, cam.longitude]}
            icon={cameraIcon(isFocused)}
          >
            <Popup>
              <div className="flex min-w-44 flex-col gap-1.5 text-xs text-slate-800">
                <div className="flex flex-wrap items-center gap-1">
                  <span className="rounded bg-blue-100 px-1.5 py-0.5 text-[11px] font-medium text-blue-800">
                    Camera
                  </span>
                  {cam.is_sample && <SampleBadge />}
                </div>
                <strong className="text-sm font-semibold">{cam.name}</strong>
                <span>Source: {cam.source_type.replace(/_/g, " ")}</span>
                <span className="font-mono text-[11px]">
                  {cam.latitude.toFixed(5)}, {cam.longitude.toFixed(5)}
                </span>
                {cam.notes && <span className="text-slate-600">{cam.notes}</span>}
                <div className="mt-1 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => onFilterCamera(cam.id)}
                    className="font-medium text-blue-700 underline"
                  >
                    Filter to this camera
                  </button>
                  <Link to={`/live?camera=${cam.id}`} className="font-medium text-blue-700 underline">
                    Live view
                  </Link>
                </div>
              </div>
            </Popup>
          </Marker>
        );
      })}
    </MapContainer>
  );
}
