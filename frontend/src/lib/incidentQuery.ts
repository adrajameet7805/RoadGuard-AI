import type { IncidentStatus, Severity } from "./types";

/** Everything the Incidents table can be filtered/sorted by. It lives in the URL, so a filtered view can be
 * shared, bookmarked, and survives the Back button and a reload. */
export type SortKey = "created_at" | "severity" | "confidence" | "status" | "location";
export type SortDir = "asc" | "desc";
export const PAGE_SIZES = [10, 25, 50] as const;

export interface IncidentQuery {
  q: string; severity: "" | Severity; status: "" | IncidentStatus;
  from: string; to: string;                       // YYYY-MM-DD, in the user's LOCAL time
  upload: string;                                 // only incidents found in this analysed video
  near_miss: "" | "include" | "only";
  sort: SortKey; dir: SortDir; page: number; size: number;
}

export const DEFAULT_QUERY: IncidentQuery = { q: "", severity: "", status: "", from: "", to: "", upload: "", near_miss: "", sort: "created_at", dir: "desc", page: 1, size: 10 };

const SORTS: SortKey[] = ["created_at", "severity", "confidence", "status", "location"];
const SEVERITIES: Severity[] = ["Low", "Medium", "High"];
const STATUSES: IncidentStatus[] = ["pending_review", "confirmed", "false_alarm", "unverified"];
const NEAR_MISS_MODES = ["include", "only"] as const;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Anything unexpected in the URL falls back to the default, never to an error. */
export function parseQuery(sp: URLSearchParams): IncidentQuery {
  const pick = <T extends string>(v: string | null, allowed: readonly T[], fallback: T): T => (allowed.includes(v as T) ? (v as T) : fallback);
  const int = (v: string | null, fallback: number) => { const n = Number(v); return Number.isInteger(n) && n >= 1 ? n : fallback; };
  const date = (v: string | null) => (v && DATE.test(v) && !Number.isNaN(Date.parse(v)) ? v : "");
  const size = int(sp.get("size"), DEFAULT_QUERY.size);
  return {
    q: (sp.get("q") ?? "").slice(0, 100), severity: pick(sp.get("severity"), SEVERITIES, "" as never), status: pick(sp.get("status"), STATUSES, "" as never),
    from: date(sp.get("from")), to: date(sp.get("to")), upload: (sp.get("upload") ?? "").replace(/[^a-zA-Z0-9-]/g, "").slice(0, 40),
    near_miss: pick(sp.get("near_miss"), NEAR_MISS_MODES, "" as never),
    sort: pick(sp.get("sort"), SORTS, "created_at"), dir: pick(sp.get("dir"), ["asc", "desc"] as const, "desc"),
    page: int(sp.get("page"), 1), size: (PAGE_SIZES as readonly number[]).includes(size) ? size : DEFAULT_QUERY.size,
  };
}

/** Only what differs from the defaults goes in the URL, so the default view has a clean address. */
export function toSearchParams(q: IncidentQuery, keep?: URLSearchParams): URLSearchParams {
  const sp = new URLSearchParams();
  if (keep?.get("open")) sp.set("open", keep.get("open")!);
  (Object.keys(DEFAULT_QUERY) as (keyof IncidentQuery)[]).forEach((k) => { if (q[k] !== DEFAULT_QUERY[k]) sp.set(k, String(q[k])); });
  return sp;
}

/** "2026-12-10" means a whole LOCAL day. In India that is 2026-12-09T18:30Z .. 2026-12-10T18:29:59.999Z. */
export function localDayStartUtc(day: string): string { const [y, m, d] = day.split("-").map(Number); return new Date(y, m - 1, d, 0, 0, 0, 0).toISOString(); }
export function localDayEndUtc(day: string): string { const [y, m, d] = day.split("-").map(Number); return new Date(y, m - 1, d, 23, 59, 59, 999).toISOString(); }

export function dateRangeError(q: IncidentQuery): string | null {
  return q.from && q.to && q.from > q.to ? "The start date is after the end date." : null;
}

export function toApiParams(q: IncidentQuery): URLSearchParams {
  const p = new URLSearchParams({ page: String(q.page), page_size: String(q.size), sort_by: q.sort, sort_dir: q.dir });
  if (q.q.trim()) p.set("search", q.q.trim());
  if (q.severity) p.set("severity", q.severity);
  if (q.status) p.set("status", q.status);
  if (q.upload) p.set("upload_id", q.upload);
  if (q.near_miss) p.set("near_miss", q.near_miss);
  if (q.from) p.set("date_from", localDayStartUtc(q.from));
  if (q.to) p.set("date_to", localDayEndUtc(q.to));
  return p;
}

export function isFiltered(q: IncidentQuery): boolean {
  return !!(q.q || q.severity || q.status || q.from || q.to || q.upload || q.near_miss);
}

/** First click on a column: newest/highest first for numbers and times, A-Z for text. Same column again: flip. */
export function nextSort(q: IncidentQuery, key: SortKey): Pick<IncidentQuery, "sort" | "dir" | "page"> {
  if (q.sort === key) return { sort: key, dir: q.dir === "asc" ? "desc" : "asc", page: 1 };
  return { sort: key, dir: key === "location" || key === "status" ? "asc" : "desc", page: 1 };
}
