import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { Camera as CameraIcon, Pencil, Plus, Trash2 } from "lucide-react";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Modal } from "@/components/ui/Modal";
import { Skeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import { SampleBadge } from "@/components/live/SourceBadge";
import { api } from "@/lib/api";
import { extractErrorMessage } from "@/hooks/useConfigSettings";
import type { Camera } from "@/lib/types";

const LocationMap = lazy(() => import("@/components/upload/LocationMap"));

const field =
  "h-10 rounded-sm border border-line-strong bg-card px-3 text-sm text-fg placeholder:text-muted focus:border-primary focus:outline-none";

interface CameraDraft {
  id: string | null;
  name: string;
  latitude: string;
  longitude: string;
  source_type: Camera["source_type"];
  notes: string;
}

const emptyDraft: CameraDraft = {
  id: null,
  name: "",
  latitude: "",
  longitude: "",
  source_type: "webcam",
  notes: "",
};

function validCoords(latStr: string, lngStr: string): [number, number] | null {
  const lat = Number(latStr);
  const lng = Number(lngStr);
  if (
    latStr.trim() === "" ||
    lngStr.trim() === "" ||
    Number.isNaN(lat) ||
    Number.isNaN(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return null;
  }
  return [lat, lng];
}

export function CameraManager() {
  const toast = useToast();
  const [cameras, setCameras] = useState<Camera[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [draft, setDraft] = useState<CameraDraft>(emptyDraft);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyDeleteId, setBusyDeleteId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setCameras(await api.get<Camera[]>("/api/cameras"));
    } catch (e) {
      setError(extractErrorMessage(e, "Could not load cameras"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openCreate = () => {
    setDraft(emptyDraft);
    setFormError(null);
    setModalOpen(true);
  };

  const openEdit = (cam: Camera) => {
    setDraft({
      id: cam.id,
      name: cam.name,
      latitude: String(cam.latitude),
      longitude: String(cam.longitude),
      source_type: cam.source_type,
      notes: cam.notes ?? "",
    });
    setFormError(null);
    setModalOpen(true);
  };

  const saveCamera = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!draft.name.trim()) {
      setFormError("Camera name is required.");
      return;
    }
    const coords = validCoords(draft.latitude, draft.longitude);
    if (!coords) {
      setFormError("Enter valid coordinates (latitude -90..90, longitude -180..180) or pick a point on the map.");
      return;
    }
    setSaving(true);
    const payload = {
      name: draft.name.trim(),
      latitude: coords[0],
      longitude: coords[1],
      source_type: draft.source_type,
      notes: draft.notes.trim() || null,
    };
    try {
      if (draft.id) {
        await api.put<Camera>(`/api/cameras/${draft.id}`, payload);
        toast.push({ tone: "success", title: "Camera updated", description: payload.name });
      } else {
        await api.post<Camera>("/api/cameras", payload);
        toast.push({ tone: "success", title: "Camera added", description: payload.name });
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      setFormError(extractErrorMessage(err, "Could not save camera"));
    } finally {
      setSaving(false);
    }
  };

  const removeCamera = async (cam: Camera) => {
    setBusyDeleteId(cam.id);
    setDeleteError(null);
    try {
      await api.delete(`/api/cameras/${cam.id}`);
      toast.push({ tone: "info", title: "Camera deleted", description: cam.name });
      await load();
    } catch (err) {
      setDeleteError(extractErrorMessage(err, "Could not delete camera"));
    } finally {
      setBusyDeleteId(null);
    }
  };

  const mapPosition = validCoords(draft.latitude, draft.longitude);

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Saved cameras</CardTitle>
          <p className="mt-0.5 text-xs text-muted">
            Named locations used by Live Monitoring, Upload &amp; Analyze, and Incident Map.
          </p>
        </div>
        <Button size="sm" onClick={openCreate}>
          <Plus className="size-4" aria-hidden="true" /> Add camera
        </Button>
      </CardHeader>

      {deleteError && (
        <p role="alert" className="mb-3 rounded-sm border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger-text">
          {deleteError}
        </p>
      )}

      {loading ? (
        <Skeleton className="h-24" />
      ) : error ? (
        <div role="alert" className="flex items-center justify-between gap-3 text-sm text-danger-text">
          <span>Could not load cameras ({error}).</span>
          <Button variant="secondary" size="sm" onClick={() => void load()}>
            Try again
          </Button>
        </div>
      ) : cameras.length === 0 ? (
        <EmptyState
          icon={CameraIcon}
          title="No saved cameras yet"
          description="Save a junction or dashcam profile with real map coordinates so operators can pick it in one click."
          actionLabel="Add camera"
          onAction={openCreate}
        />
      ) : (
        <ul className="divide-y divide-line">
          {cameras.map((cam) => (
            <li key={cam.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium text-fg">{cam.name}</span>
                  <span className="rounded bg-elevated px-1.5 py-0.5 text-[11px] text-fg-2">
                    {cam.source_type.replace(/_/g, " ")}
                  </span>
                  {cam.is_sample && <SampleBadge />}
                </div>
                <p className="mt-0.5 font-mono text-xs text-muted">
                  {cam.latitude.toFixed(5)}, {cam.longitude.toFixed(5)}
                  {cam.notes ? ` · ${cam.notes}` : ""}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button variant="secondary" size="sm" onClick={() => openEdit(cam)} aria-label={`Edit ${cam.name}`}>
                  <Pencil className="size-3.5" aria-hidden="true" /> Edit
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busyDeleteId === cam.id}
                  onClick={() => void removeCamera(cam)}
                  aria-label={`Delete ${cam.name}`}
                >
                  <Trash2 className="size-3.5 text-danger-text" aria-hidden="true" />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={draft.id ? "Edit camera" : "Add camera"}
        className="max-w-xl"
      >
        <form onSubmit={saveCamera} className="flex flex-col gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="cam-name" className="mb-1 block text-xs text-muted">
                Camera name
              </label>
              <input
                id="cam-name"
                type="text"
                className={`${field} w-full`}
                value={draft.name}
                onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                placeholder="e.g. Ashram Road North"
              />
            </div>
            <div>
              <label htmlFor="cam-source" className="mb-1 block text-xs text-muted">
                Source type
              </label>
              <select
                id="cam-source"
                className={`${field} w-full`}
                value={draft.source_type}
                onChange={(e) => setDraft((d) => ({ ...d, source_type: e.target.value as Camera["source_type"] }))}
              >
                <option value="webcam">Webcam</option>
                <option value="uploaded_video">Uploaded video</option>
                <option value="simulated_demo">Simulated demo</option>
              </select>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="cam-lat" className="mb-1 block text-xs text-muted">
                Latitude
              </label>
              <input
                id="cam-lat"
                type="text"
                inputMode="decimal"
                className={`${field} w-full`}
                value={draft.latitude}
                onChange={(e) => setDraft((d) => ({ ...d, latitude: e.target.value }))}
                placeholder="Click map or enter (-90..90)"
              />
            </div>
            <div>
              <label htmlFor="cam-lng" className="mb-1 block text-xs text-muted">
                Longitude
              </label>
              <input
                id="cam-lng"
                type="text"
                inputMode="decimal"
                className={`${field} w-full`}
                value={draft.longitude}
                onChange={(e) => setDraft((d) => ({ ...d, longitude: e.target.value }))}
                placeholder="Click map or enter (-180..180)"
              />
            </div>
          </div>

          <div className="h-52 overflow-hidden rounded-sm border border-line-strong">
            <Suspense fallback={<Skeleton className="h-full w-full" />}>
              <LocationMap
                position={mapPosition}
                onPick={(lat, lng) =>
                  setDraft((d) => ({ ...d, latitude: String(lat), longitude: String(lng) }))
                }
              />
            </Suspense>
          </div>

          <div>
            <label htmlFor="cam-notes" className="mb-1 block text-xs text-muted">
              Notes (optional)
            </label>
            <input
              id="cam-notes"
              type="text"
              className={`${field} w-full`}
              value={draft.notes}
              onChange={(e) => setDraft((d) => ({ ...d, notes: e.target.value }))}
              placeholder="Junction orientation, lane notes, etc."
            />
          </div>

          {formError && (
            <p role="alert" className="text-sm text-danger-text">
              {formError}
            </p>
          )}

          <div className="mt-2 flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Saving..." : draft.id ? "Update camera" : "Save camera"}
            </Button>
          </div>
        </form>
      </Modal>
    </Card>
  );
}
