import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { Incident, IncidentListResponse } from "@/lib/types";

/** All incidents found in one analysed video (loaded again when `refreshKey` changes, e.g. when the job finishes). */
export function useUploadIncidents(uploadId: string | null, refreshKey: unknown) {
  const [items, setItems] = useState<Incident[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!uploadId) { setItems([]); return; }
    let alive = true;
    setLoading(true); setError(null);
    api.get<IncidentListResponse>(`/api/incidents?upload_id=${encodeURIComponent(uploadId)}&page_size=100`)
      .then((r) => alive && setItems(r.items))
      .catch((e) => alive && setError(e.message || "Could not load the incidents of this video."))
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [uploadId, refreshKey]);
  return { items, loading, error };
}

export function useRecentUploads(limit = 5, refreshKey: unknown = 0) {
  const [items, setItems] = useState<import("@/lib/overview").UploadView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    api.get<{ items: import("@/lib/overview").UploadView[] }>(`/api/uploads?page_size=${limit}`)
      .then((r) => alive && setItems(r.items))
      .catch((e) => alive && setError(e.message || "Could not load recent analyses."));
    return () => { alive = false; };
  }, [limit, refreshKey]);
  return { items, error };
}
