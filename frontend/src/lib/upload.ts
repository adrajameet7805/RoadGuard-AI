import { apiUrl } from "./api";
import { getAccessToken } from "./auth";
import type { LocationPayload } from "./alerts";
import type { UploadView } from "./overview";

export interface UploadConfig { max_upload_mb: number; allowed_extensions: string[] }
export interface UploadResult { job_id: string; ws_url: string; upload: UploadView }

export class UploadFailure extends Error {
  constructor(message: string, public status: number | null, public aborted = false) { super(message); }
}

const MB = 1024 * 1024;
export const formatMB = (bytes: number) => `${(bytes / MB).toFixed(bytes >= 10 * MB ? 0 : 1)} MB`;

/** The same three checks the server makes (and with the same words), run BEFORE a large file is sent.
 * The server stays the authority: it re-checks everything, including the file's real contents. */
export function validateVideoFile(file: File, cfg: UploadConfig | null): string | null {
  if (file.size === 0) return "The file is empty.";
  if (!cfg) return null;                                   // limits unknown (config unreachable): let the server decide
  const dot = file.name.lastIndexOf(".");
  const ext = dot >= 0 ? file.name.slice(dot).toLowerCase() : "";
  if (!cfg.allowed_extensions.includes(ext))
    return `Unsupported file type '${ext || "none"}'. Allowed formats: ${cfg.allowed_extensions.join(", ")}.`;
  if (file.size > cfg.max_upload_mb * MB)
    return `This file is too large (${formatMB(file.size)}). The maximum allowed size is ${cfg.max_upload_mb} MB (change it in Settings).`;
  return null;
}

/** FastAPI errors are {"detail": "text"} or {"detail": [{"msg": ...}]}; anything else is shown as-is. */
export function errorMessage(status: number, body: string): string {
  try {
    const d = JSON.parse(body)?.detail;
    if (typeof d === "string") return d;
    if (Array.isArray(d) && d.length) return d.map((x) => x.msg ?? String(x)).join(" ");
    if (d && typeof d === "object" && d.errors) return Object.values(d.errors).join(" ");
  } catch { /* not JSON */ }
  const text = body.trim();
  return text && text.length < 300 ? text : `The server refused the upload (error ${status}).`;
}

/** XHR rather than fetch: fetch cannot report how many bytes of an UPLOAD have been sent. Progress is real. */
export function uploadVideo(
  file: File, loc: LocationPayload, onProgress: (loaded: number, total: number) => void,
): { promise: Promise<UploadResult>; abort: () => void } {
  const xhr = new XMLHttpRequest();
  const promise = new Promise<UploadResult>((resolve, reject) => {
    const form = new FormData();
    form.append("file", file);
    if ("camera_id" in loc) form.append("camera_id", loc.camera_id);
    else { form.append("location_lat", String(loc.location_lat)); form.append("location_lng", String(loc.location_lng)); }
    if (loc.location_label) form.append("location_label", loc.location_label);

    xhr.open("POST", apiUrl("/api/uploads"));
    const token = getAccessToken();
    if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded, e.total); };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try { resolve(JSON.parse(xhr.responseText)); }
        catch { reject(new UploadFailure("The server's answer could not be read.", xhr.status)); }
      } else reject(new UploadFailure(errorMessage(xhr.status, xhr.responseText), xhr.status));
    };
    xhr.onerror = () => reject(new UploadFailure("Could not reach the server. Check that the backend is running, then try again.", null));
    xhr.onabort = () => reject(new UploadFailure("The upload was cancelled.", null, true));
    xhr.send(form);
  });
  return { promise, abort: () => xhr.abort() };
}
