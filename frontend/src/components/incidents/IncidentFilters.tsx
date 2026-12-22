import { Search, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useFeatureFlags } from "@/hooks/useFeatureFlags";
import { IncidentQuery, PAGE_SIZES, dateRangeError, isFiltered } from "@/lib/incidentQuery";

const field = "h-10 rounded-sm border border-line-strong bg-card px-3 text-sm text-fg placeholder:text-muted focus:border-primary focus:outline-none";

interface Props {
  query: IncidentQuery;
  searchText: string;
  onSearchText: (v: string) => void;
  onChange: (patch: Partial<IncidentQuery>) => void;
  onClear: () => void;
  uploadName: string | null;
}

export function IncidentFilters({ query, searchText, onSearchText, onChange, onClear, uploadName }: Props) {
  const rangeError = dateRangeError(query);
  const { flags } = useFeatureFlags();
  const showNearMiss = Boolean(flags.near_miss?.enabled || query.near_miss);
  return (
    <div role="search" aria-label="Filter incidents" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-3">
        <div className="relative min-w-52 flex-1">
          <label htmlFor="inc-search" className="sr-only">Search incidents</label>
          <Search className="pointer-events-none absolute left-3 top-3 size-4 text-muted" aria-hidden="true" />
          <input id="inc-search" type="search" value={searchText} onChange={(e) => onSearchText(e.target.value)}
            placeholder="Search by place, file, ID or reason" className={`${field} w-full pl-9`} />
        </div>
        <div>
          <label htmlFor="inc-sev" className="mb-1 block text-xs text-muted">Severity</label>
          <select id="inc-sev" className={field} value={query.severity} onChange={(e) => onChange({ severity: e.target.value as IncidentQuery["severity"] })}>
            <option value="">All severities</option><option value="High">High</option><option value="Medium">Medium</option><option value="Low">Low</option>
          </select>
        </div>
        <div>
          <label htmlFor="inc-status" className="mb-1 block text-xs text-muted">Status</label>
          <select id="inc-status" className={field} value={query.status} onChange={(e) => onChange({ status: e.target.value as IncidentQuery["status"] })}>
            <option value="">All statuses</option><option value="pending_review">Pending review</option><option value="confirmed">Confirmed</option>
            <option value="false_alarm">False alarm</option><option value="unverified">Unverified</option>
          </select>
        </div>
        {showNearMiss && (
          <div>
            <label htmlFor="inc-near-miss" className="mb-1 block text-xs text-muted">Near-misses</label>
            <select id="inc-near-miss" className={field} value={query.near_miss} onChange={(e) => onChange({ near_miss: e.target.value as IncidentQuery["near_miss"] })}>
              <option value="">Accidents only</option>
              <option value="include">Include near-misses</option>
              <option value="only">Near-misses only</option>
            </select>
          </div>
        )}
        <div>
          <label htmlFor="inc-from" className="mb-1 block text-xs text-muted">From</label>
          <input id="inc-from" type="date" className={field} value={query.from} max={query.to || undefined} onChange={(e) => onChange({ from: e.target.value })} />
        </div>
        <div>
          <label htmlFor="inc-to" className="mb-1 block text-xs text-muted">To</label>
          <input id="inc-to" type="date" className={field} value={query.to} min={query.from || undefined} onChange={(e) => onChange({ to: e.target.value })} />
        </div>
        <div>
          <label htmlFor="inc-size" className="mb-1 block text-xs text-muted">Rows per page</label>
          <select id="inc-size" className={field} value={query.size} onChange={(e) => onChange({ size: Number(e.target.value) })}>
            {PAGE_SIZES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
        {isFiltered(query) && <Button variant="ghost" onClick={onClear}>Clear filters</Button>}
      </div>
      {rangeError && <p role="alert" className="text-sm text-danger-text">{rangeError} Swap them to see results.</p>}
      {query.upload && (
        <p className="flex items-center gap-2 text-sm text-fg-2">
          Only incidents from <strong className="font-medium text-fg">{uploadName ?? "one analysed video"}</strong>
          <button type="button" onClick={() => onChange({ upload: "" })} aria-label="Show incidents from all videos" className="rounded-sm p-1 text-muted hover:bg-hover hover:text-fg"><X className="size-3.5" aria-hidden="true" /></button>
        </p>
      )}
    </div>
  );
}
