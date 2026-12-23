import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { FileText, ShieldQuestion, Table2, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Drawer } from "@/components/ui/Drawer";
import { EmptyState } from "@/components/ui/EmptyState";
import { Skeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import { IncidentFilters } from "@/components/incidents/IncidentFilters";
import { IncidentsTable } from "@/components/incidents/IncidentsTable";
import { IncidentDetail } from "@/components/incidents/IncidentDetail";
import { useIncidentDetail, useIncidentList } from "@/hooks/useIncidentList";
import { useUpload } from "@/hooks/useUploadJob";
import { api, downloadUrl } from "@/lib/api";
import { DEFAULT_QUERY, IncidentQuery, dateRangeError, isFiltered, nextSort, parseQuery, SortKey, toSearchParams } from "@/lib/incidentQuery";
import type { IncidentStatus } from "@/lib/types";

const SEARCH_DELAY = 300;

export function Incidents() {
  const [sp, setSp] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const query = useMemo(() => parseQuery(sp), [sp]);
  const openId = sp.get("open");
  const rangeError = dateRangeError(query);

  const { data, loading, refreshing, error, refetch } = useIncidentList(query, !rangeError);
  const [searchText, setSearchText] = useState(query.q);
  const [detailKey, setDetailKey] = useState(0);
  const detail = useIncidentDetail(openId, detailKey);
  const { upload } = useUpload(query.upload || null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const update = (patch: Partial<IncidentQuery>, opts: { keepPage?: boolean; replace?: boolean } = {}) =>
    setSp(toSearchParams({ ...query, ...patch, page: opts.keepPage ? (patch.page ?? query.page) : 1 }, sp), { replace: opts.replace });

  // Search waits for a pause in typing (one request, not one per key) and does not fill the Back history.
  useEffect(() => {
    if (searchText.trim() === query.q.trim()) return;
    const t = window.setTimeout(() => update({ q: searchText }, { replace: true }), SEARCH_DELAY);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchText]);
  useEffect(() => setSearchText(query.q), [query.q]);                    // "Clear filters" or Back changes the URL: follow it

  // A shared link may point past the last page: go to the last one instead of showing an empty table.
  const totalPages = data ? Math.max(1, Math.ceil(data.total / query.size)) : 1;
  useEffect(() => { if (data && data.items.length === 0 && data.total > 0 && query.page > totalPages) update({ page: totalPages }, { keepPage: true, replace: true }); },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, totalPages]);

  const decide = async (id: string, status: Exclude<IncidentStatus, "unverified">, from: "row" | "drawer") => {
    setBusyId(id);
    if (from === "drawer") setActionError(null);
    try {
      await api.patch(`/api/incidents/${id}/status`, { status });
      toast.push({ tone: status === "confirmed" ? "danger" : "info", title: status === "confirmed" ? "Incident confirmed" : status === "false_alarm" ? "Marked as a false alarm" : "Reopened for review", description: "Saved to the incident's history." });
      setDetailKey((k) => k + 1);
      void refetch();
    } catch (e) {
      const msg = `Your decision could not be saved: ${e instanceof Error ? e.message : "request failed"}. Please try again.`;
      if (from === "drawer") setActionError(msg); else toast.push({ tone: "danger", title: "Not saved", description: msg });
    } finally { setBusyId(null); }
  };

  const purgePlate = async (id: string) => {
    setBusyId(id);
    setActionError(null);
    try {
      await api.delete(`/api/incidents/${id}/plate`);
      toast.push({ tone: "info", title: "Plate purged", description: "Removed license plate data from incident." });
      setDetailKey((k) => k + 1);
      void refetch();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Could not purge plate.");
    } finally {
      setBusyId(null);
    }
  };

  const open = (id: string) => { setActionError(null); setSp(new URLSearchParams([...sp.entries(), ...(sp.has("open") ? [] : [])].filter(([k]) => k !== "open").concat([["open", id]])), { replace: false }); };
  const close = () => { const n = new URLSearchParams(sp); n.delete("open"); setSp(n, { replace: true }); };

  const header = (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold">Incidents</h1>
        <p className="mt-1 text-sm text-fg-2">Every detection, with the reason it was flagged and what was decided.</p>
      </div>
      <div className="flex gap-2">
        <Button variant="secondary" size="sm" onClick={() => window.open(downloadUrl("/api/incidents/export/csv"), "_blank")}><Table2 className="size-4" aria-hidden="true" /> CSV</Button>
        <Button variant="secondary" size="sm" onClick={() => window.open(downloadUrl("/api/incidents/export/pdf"), "_blank")}><FileText className="size-4" aria-hidden="true" /> PDF report</Button>
      </div>
    </div>
  );

  const clear = () => setSp(toSearchParams({ ...DEFAULT_QUERY, sort: query.sort, dir: query.dir, size: query.size }, sp));
  const from = data && data.total ? (query.page - 1) * query.size + 1 : 0;
  const to = data ? Math.min(data.total, query.page * query.size) : 0;

  let body;
  if (rangeError) body = <p className="py-12 text-center text-sm text-muted">Fix the date range to see incidents.</p>;
  else if (loading && !data) body = <div aria-busy="true" aria-label="Loading incidents" className="flex flex-col gap-2">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-14" />)}</div>;
  else if (error && !data) {
    body = (
      <div role="alert" className="flex flex-col items-center gap-3 py-12 text-center">
        <TriangleAlert className="size-6 text-danger-text" aria-hidden="true" />
        <p className="text-sm font-medium">The incidents could not be loaded</p>
        <p className="max-w-md text-sm text-fg-2">{error}. Check that the backend is running on port 8000.</p>
        <Button onClick={() => void refetch()}>Try again</Button>
      </div>
    );
  } else if (data && data.total === 0) {
    body = isFiltered(query)
      ? <EmptyState icon={ShieldQuestion} title="No incidents match these filters" description="Try a different search, widen the dates, or clear the filters." actionLabel="Clear filters" onAction={clear} />
      : <EmptyState icon={ShieldQuestion} title="No incidents yet" description="Incidents appear here when an analysed video, the webcam or the simulated demo shows an accident." actionLabel="Upload a video" onAction={() => navigate("/upload")} />;
  } else if (data) {
    body = (
      <>
        {error && <p role="alert" className="mb-3 rounded-sm border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger-text">The list could not be refreshed ({error}). Showing the last loaded results. <button className="underline" onClick={() => void refetch()}>Try again</button></p>}
        <div className={refreshing ? "opacity-60 transition-opacity" : "transition-opacity"} aria-busy={refreshing}>
          <IncidentsTable items={data.items} query={query} busyId={busyId} onSort={(k: SortKey) => update(nextSort(query, k), { keepPage: true })} onOpen={open} onDecide={(id, s) => decide(id, s, "row")} />
        </div>
      </>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {header}
      <Card><IncidentFilters query={query} searchText={searchText} onSearchText={setSearchText} onChange={update} onClear={clear} uploadName={upload?.original_filename ?? null} /></Card>
      <Card className="p-0">{body}</Card>

      {data && data.total > 0 && (
        <nav aria-label="Pagination" className="flex flex-wrap items-center justify-between gap-3 text-sm text-fg-2">
          <p role="status" className="numeric">Showing {from}–{to} of {data.total.toLocaleString()}</p>
          <div className="flex items-center gap-3">
            <span className="numeric">Page {Math.min(query.page, totalPages)} of {totalPages}</span>
            <Button variant="secondary" size="sm" disabled={query.page <= 1} onClick={() => update({ page: query.page - 1 }, { keepPage: true })}>Previous</Button>
            <Button variant="secondary" size="sm" disabled={query.page >= totalPages} onClick={() => update({ page: query.page + 1 }, { keepPage: true })}>Next</Button>
          </div>
        </nav>
      )}

      <Drawer open={!!openId} onClose={close} title={detail.incident ? `Incident ${detail.incident.id.slice(0, 8)}` : "Incident"}>
        <IncidentDetail incident={detail.incident} history={detail.history} loading={detail.loading} error={detail.error} historyError={detail.historyError}
          busy={busyId === openId} actionError={actionError} onRetry={detail.retry} onDecide={(s) => openId && decide(openId, s, "drawer")} onPurgePlate={openId ? () => void purgePlate(openId) : undefined} />
      </Drawer>
    </div>
  );
}
