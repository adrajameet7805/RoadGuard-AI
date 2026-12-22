import { FormEvent, useEffect, useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { api } from "@/lib/api";
import { LocationInput, LocationPayload, validateLocation } from "@/lib/alerts";
import type { Camera } from "@/lib/types";

interface Props {
  open: boolean;
  onClose: () => void;
  title: string;
  description: string;
  submitLabel: string;
  /** Called with a VALIDATED location; may throw an Error whose message is shown in the dialog. */
  onSubmit: (loc: LocationPayload) => Promise<void>;
}

const field = "h-10 w-full rounded-sm border border-line-strong bg-card px-3 text-sm text-fg placeholder:text-muted focus:border-primary focus:outline-none";

/** Asks WHERE the footage was recorded: a camera or typed coordinates. Required, never guessed. */
export function SourceDialog({ open, onClose, title, description, submitLabel, onSubmit }: Props) {
  const [cameras, setCameras] = useState<Camera[] | null>(null);
  const [camError, setCamError] = useState<string | null>(null);
  const [v, setV] = useState<LocationInput>({ mode: "coords", cameraId: "", lat: "", lng: "", label: "" });
  const [errors, setErrors] = useState<Partial<Record<"camera" | "lat" | "lng", string>>>({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setFailure(null); setErrors({});
    api.get<Camera[]>("/api/cameras")
      .then((c) => { setCameras(c); setCamError(null); setV((x) => (c.length && x.mode === "coords" && !x.lat && !x.lng ? { ...x, mode: "camera", cameraId: c[0].id } : x)); })
      .catch((e) => { setCameras([]); setCamError(e.message || "Could not load cameras."); });
  }, [open]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const r = validateLocation(v);
    if (!r.ok) { setErrors(r.errors); return; }
    setErrors({}); setBusy(true); setFailure(null);
    try { await onSubmit(r.value); onClose(); }
    catch (err) { setFailure(err instanceof Error ? err.message : "Something went wrong."); }
    finally { setBusy(false); }
  };

  const err = (id: string, msg?: string) => (msg ? <p id={id} role="alert" className="mt-1 text-xs text-danger-text">{msg}</p> : null);
  const hasCameras = !!cameras && cameras.length > 0;
  return (
    <Modal open={open} onClose={onClose} title={title}>
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <p className="text-sm text-fg-2">{description}</p>

        {hasCameras && (
          <fieldset className="flex gap-4 text-sm">
            <legend className="sr-only">How to give the location</legend>
            <label className="flex items-center gap-2"><input type="radio" name="loc-mode" checked={v.mode === "camera"} onChange={() => setV({ ...v, mode: "camera" })} /> A saved camera</label>
            <label className="flex items-center gap-2"><input type="radio" name="loc-mode" checked={v.mode === "coords"} onChange={() => setV({ ...v, mode: "coords" })} /> Type coordinates</label>
          </fieldset>
        )}
        {camError && <p role="alert" className="text-xs text-danger-text">Saved cameras could not be loaded ({camError}). You can still type coordinates.</p>}

        {v.mode === "camera" && hasCameras ? (
          <div>
            <label htmlFor="src-camera" className="mb-1 block text-sm font-medium">Camera</label>
            <select id="src-camera" className={field} value={v.cameraId} aria-invalid={!!errors.camera} aria-describedby={errors.camera ? "src-camera-err" : undefined}
              onChange={(e) => setV({ ...v, cameraId: e.target.value })}>
              <option value="">Choose a camera</option>
              {cameras!.map((c) => <option key={c.id} value={c.id}>{c.name}{c.is_sample ? " (sample)" : ""}</option>)}
            </select>
            {err("src-camera-err", errors.camera)}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="src-lat" className="mb-1 block text-sm font-medium">Latitude</label>
              <input id="src-lat" inputMode="decimal" className={field} placeholder="e.g. 23.0225" value={v.lat} aria-invalid={!!errors.lat}
                aria-describedby={errors.lat ? "src-lat-err" : undefined} onChange={(e) => setV({ ...v, lat: e.target.value })} />
              {err("src-lat-err", errors.lat)}
            </div>
            <div>
              <label htmlFor="src-lng" className="mb-1 block text-sm font-medium">Longitude</label>
              <input id="src-lng" inputMode="decimal" className={field} placeholder="e.g. 72.5714" value={v.lng} aria-invalid={!!errors.lng}
                aria-describedby={errors.lng ? "src-lng-err" : undefined} onChange={(e) => setV({ ...v, lng: e.target.value })} />
              {err("src-lng-err", errors.lng)}
            </div>
          </div>
        )}
        <div>
          <label htmlFor="src-label" className="mb-1 block text-sm font-medium">Place name <span className="font-normal text-muted">(optional)</span></label>
          <input id="src-label" className={field} placeholder="e.g. Ashram Road junction" value={v.label} onChange={(e) => setV({ ...v, label: e.target.value })} />
        </div>

        {failure && <p role="alert" className="rounded-sm border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger-text">{failure}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy}>{submitLabel}</Button>
        </div>
      </form>
    </Modal>
  );
}
