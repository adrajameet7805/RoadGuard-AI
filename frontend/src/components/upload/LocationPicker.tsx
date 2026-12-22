import { lazy, Suspense } from "react";
import type { LocationInput } from "@/lib/alerts";
import type { Camera } from "@/lib/types";

const LocationMap = lazy(() => import("./LocationMap"));        // Leaflet is only downloaded when this card is shown

interface Props {
  value: LocationInput;
  onChange: (v: LocationInput) => void;
  cameras: Camera[];
  errors: Partial<Record<"camera" | "lat" | "lng", string>>;
  disabled?: boolean;
}

const field = "h-10 w-full rounded-sm border border-line-strong bg-card px-3 text-sm text-fg placeholder:text-muted focus:border-primary focus:outline-none disabled:opacity-60";

function parse(lat: string, lng: string): [number, number] | null {
  const a = Number(lat.trim()), b = Number(lng.trim());
  return lat.trim() && lng.trim() && Number.isFinite(a) && Number.isFinite(b) && Math.abs(a) <= 90 && Math.abs(b) <= 180 ? [a, b] : null;
}

/** WHERE was this recorded? A saved camera, or a point on the map, or typed latitude/longitude.
 * Required, and nothing is pre-selected: coordinates are never guessed. */
export function LocationPicker({ value, onChange, cameras, errors, disabled }: Props) {
  const set = (patch: Partial<LocationInput>) => onChange({ ...value, ...patch });
  const position = parse(value.lat, value.lng);
  const err = (id: string, msg?: string) => (msg ? <p id={id} role="alert" className="mt-1 text-xs text-danger-text">{msg}</p> : null);
  const cameraMode = value.mode === "camera" && cameras.length > 0;
  return (
    <div className="flex flex-col gap-4">
      {cameras.length > 0 && (
        <fieldset className="flex flex-wrap gap-5 text-sm" disabled={disabled}>
          <legend className="sr-only">How to give the location</legend>
          <label className="flex items-center gap-2"><input type="radio" name="loc-mode" checked={cameraMode} onChange={() => set({ mode: "camera" })} /> A saved camera</label>
          <label className="flex items-center gap-2"><input type="radio" name="loc-mode" checked={!cameraMode} onChange={() => set({ mode: "coords" })} /> Pick on the map or type coordinates</label>
        </fieldset>
      )}

      {cameraMode ? (
        <div>
          <label htmlFor="loc-camera" className="mb-1 block text-sm font-medium">Camera</label>
          <select id="loc-camera" className={field} value={value.cameraId} disabled={disabled} aria-invalid={!!errors.camera}
            aria-describedby={errors.camera ? "loc-camera-err" : undefined} onChange={(e) => set({ cameraId: e.target.value })}>
            <option value="">Choose a camera</option>
            {cameras.map((c) => <option key={c.id} value={c.id}>{c.name}{c.is_sample ? " (sample)" : ""}</option>)}
          </select>
          {err("loc-camera-err", errors.camera)}
        </div>
      ) : (
        <>
          <p className="text-xs text-muted">Click the map to drop a pin, or type the coordinates. Both stay in sync.</p>
          <div className="h-64 overflow-hidden rounded-md border border-line" role="application" aria-label="Map. Click to choose where the video was recorded. You can type coordinates instead.">
            <Suspense fallback={<div role="status" className="flex h-full items-center justify-center text-sm text-muted">Loading map...</div>}>
              <LocationMap position={position} onPick={(lat, lng) => set({ lat: String(lat), lng: String(lng) })} />
            </Suspense>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="loc-lat" className="mb-1 block text-sm font-medium">Latitude</label>
              <input id="loc-lat" inputMode="decimal" className={field} placeholder="e.g. 23.0225" value={value.lat} disabled={disabled}
                aria-invalid={!!errors.lat} aria-describedby={errors.lat ? "loc-lat-err" : undefined} onChange={(e) => set({ lat: e.target.value })} />
              {err("loc-lat-err", errors.lat)}
            </div>
            <div>
              <label htmlFor="loc-lng" className="mb-1 block text-sm font-medium">Longitude</label>
              <input id="loc-lng" inputMode="decimal" className={field} placeholder="e.g. 72.5714" value={value.lng} disabled={disabled}
                aria-invalid={!!errors.lng} aria-describedby={errors.lng ? "loc-lng-err" : undefined} onChange={(e) => set({ lng: e.target.value })} />
              {err("loc-lng-err", errors.lng)}
            </div>
          </div>
        </>
      )}

      <div>
        <label htmlFor="loc-label" className="mb-1 block text-sm font-medium">Place name <span className="font-normal text-muted">(optional)</span></label>
        <input id="loc-label" className={field} placeholder="e.g. Ashram Road junction" value={value.label} disabled={disabled} onChange={(e) => set({ label: e.target.value })} />
      </div>
    </div>
  );
}
