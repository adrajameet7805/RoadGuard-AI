import { DragEvent, useEffect, useId, useState } from "react";
import { Film, TriangleAlert, UploadCloud, X } from "lucide-react";
import { formatClock } from "@/lib/live";
import { formatMB, UploadConfig, validateVideoFile } from "@/lib/upload";
import { cn } from "@/lib/cn";

interface Props {
  file: File | null;
  onFile: (file: File | null) => void;
  config: UploadConfig | null;
  /** Problem found when the form was submitted (e.g. no file chosen). */
  error?: string | null;
  disabled?: boolean;
}

function Preview({ file }: { file: File }) {
  const [url, setUrl] = useState<string | null>(null);
  const [meta, setMeta] = useState<{ duration: number; width: number; height: number } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const u = URL.createObjectURL(file);
    setUrl(u); setMeta(null); setFailed(false);
    return () => URL.revokeObjectURL(u);                      // never leak the in-memory copy of a large video
  }, [file]);
  return (
    <div>
      <div className="overflow-hidden rounded-md border border-line bg-black">
        {url && !failed && (
          <video src={url} controls muted preload="metadata" aria-label={`Preview of ${file.name}`} className="mx-auto max-h-64 w-full object-contain"
            onLoadedMetadata={(e) => setMeta({ duration: e.currentTarget.duration, width: e.currentTarget.videoWidth, height: e.currentTarget.videoHeight })}
            onError={() => setFailed(true)} />
        )}
        {failed && (
          <p role="note" className="px-4 py-10 text-center text-sm text-white/80">
            Your browser cannot preview this format. The file can still be analysed.
          </p>
        )}
      </div>
      <dl className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-xs text-fg-2">
        <div className="flex gap-1.5"><dt className="text-muted">Size</dt><dd className="numeric">{formatMB(file.size)}</dd></div>
        <div className="flex gap-1.5"><dt className="text-muted">Length</dt><dd className="numeric">{meta ? formatClock(meta.duration) : failed ? "Not available" : "..."}</dd></div>
        <div className="flex gap-1.5"><dt className="text-muted">Resolution</dt><dd className="numeric">{meta ? `${meta.width}×${meta.height}` : failed ? "Not available" : "..."}</dd></div>
      </dl>
    </div>
  );
}

/** Drag & drop OR click/keyboard to browse. Wrong type, wrong size or an empty file is refused
 * immediately with the server's own wording, before any upload starts. */
export function UploadDropzone({ file, onFile, config, error, disabled }: Props) {
  const [dragging, setDragging] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const hintId = useId(), errId = useId();

  const choose = (files: FileList | File[] | null | undefined) => {
    const list = files ? Array.from(files) : [];
    if (list.length === 0) return;
    const first = list[0];
    setNotice(list.length > 1 ? `Only one video is analysed at a time, so “${first.name}” was chosen.` : null);
    const why = validateVideoFile(first, config);
    setProblem(why);
    onFile(why ? null : first);
  };
  const onDrop = (e: DragEvent) => { e.preventDefault(); setDragging(false); if (!disabled) choose(e.dataTransfer.files); };
  const shown = problem ?? error ?? null;

  if (file) {
    return (
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-3 rounded-md border border-line bg-elevated p-3">
          <Film className="size-5 shrink-0 text-primary-text" aria-hidden="true" />
          <p className="min-w-0 flex-1 truncate text-sm text-fg">{file.name}</p>
          {!disabled && (
            <button type="button" onClick={() => { onFile(null); setProblem(null); setNotice(null); }}
              className="flex items-center gap-1 rounded-sm px-2 py-1 text-xs text-fg-2 hover:bg-hover hover:text-fg">
              <X className="size-3.5" aria-hidden="true" /> Choose a different video
            </button>
          )}
        </div>
        <Preview file={file} />
        {notice && <p role="note" className="text-xs text-fg-2">{notice}</p>}
      </div>
    );
  }

  const exts = config?.allowed_extensions.join(", ");
  return (
    <div>
      <label
        onDragOver={(e) => { e.preventDefault(); if (!disabled) setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={cn(
          "flex cursor-pointer flex-col items-center justify-center rounded-md border-2 border-dashed px-4 py-12 text-center transition-colors",
          "focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primary",
          dragging ? "border-primary bg-primary/5" : shown ? "border-danger" : "border-line-strong hover:bg-hover",
          disabled && "pointer-events-none opacity-60")}
      >
        <UploadCloud className="size-8 text-muted" aria-hidden="true" />
        <span className="mt-3 text-sm font-medium text-fg">{dragging ? "Drop the video to choose it" : "Drag and drop a video here, or click to browse"}</span>
        <span id={hintId} className="mt-1 text-xs text-muted">
          {config ? `Allowed: ${exts}. Up to ${config.max_upload_mb} MB.` : "The allowed formats and size limit are checked by the server."}
        </span>
        <input
          type="file" className="sr-only" accept={config?.allowed_extensions.join(",")} disabled={disabled}
          aria-label="Choose a video file" aria-describedby={`${hintId}${shown ? " " + errId : ""}`} aria-invalid={!!shown}
          onChange={(e) => { choose(e.target.files); e.target.value = ""; }}
        />
      </label>
      {notice && <p role="note" className="mt-2 text-xs text-fg-2">{notice}</p>}
      {shown && (
        <p id={errId} role="alert" className="mt-2 flex items-start gap-2 text-sm text-danger-text">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> {shown}
        </p>
      )}
    </div>
  );
}
