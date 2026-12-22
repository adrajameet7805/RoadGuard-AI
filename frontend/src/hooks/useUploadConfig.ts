import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { UploadConfig } from "@/lib/upload";

/** Allowed formats and the size limit, from Settings (never hard-coded in the page). */
export function useUploadConfig() {
  const [config, setConfig] = useState<UploadConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    api.get<UploadConfig>("/api/uploads/config").then((c) => alive && setConfig(c)).catch((e) => alive && setError(e.message || "Could not load the upload limits."));
    return () => { alive = false; };
  }, []);
  return { config, error };
}
