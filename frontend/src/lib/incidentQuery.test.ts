import { describe, expect, it } from "vitest";
import { DEFAULT_QUERY, IncidentQuery, dateRangeError, isFiltered, localDayEndUtc, localDayStartUtc, nextSort, parseQuery, toApiParams, toSearchParams } from "./incidentQuery";

const sp = (s: string) => new URLSearchParams(s);
const q = (o: Partial<IncidentQuery> = {}): IncidentQuery => ({ ...DEFAULT_QUERY, ...o });

describe("parseQuery", () => {
  it("an empty URL is the default view", () => expect(parseQuery(sp(""))).toEqual(DEFAULT_QUERY));
  it("reads every filter", () => expect(parseQuery(sp("q=ashram&severity=High&status=unverified&from=2026-12-01&to=2026-12-10&upload=abc-1&near_miss=only&sort=confidence&dir=asc&page=3&size=25")))
    .toEqual({ q: "ashram", severity: "High", status: "unverified", from: "2026-12-01", to: "2026-12-10", upload: "abc-1", near_miss: "only", sort: "confidence", dir: "asc", page: 3, size: 25 }));
  it.each(["severity=Critical", "status=banana", "sort=password", "dir=sideways", "page=0", "page=-2", "page=abc", "page=1.5", "size=7", "size=100000", "from=yesterday", "from=2026-13-45", "to=2026-12-1"])(
    "a bad value (%s) falls back to the default instead of failing", (bad) => expect(parseQuery(sp(bad))).toEqual(DEFAULT_QUERY));
  it("strips anything odd from the upload id and limits the search length", () => {
    expect(parseQuery(sp("upload=" + encodeURIComponent("a/../b;DROP"))).upload).toBe("abDROP");
    expect(parseQuery(sp("q=" + "x".repeat(500))).q).toHaveLength(100);
  });
});

describe("toSearchParams", () => {
  it("the default view has a clean address", () => expect(toSearchParams(DEFAULT_QUERY).toString()).toBe(""));
  it("only differences are written, and the round trip is lossless", () => {
    const full = q({ q: "road", severity: "Medium", status: "confirmed", from: "2026-12-01", to: "2026-12-02", sort: "severity", dir: "asc", page: 2, size: 50, upload: "u1" });
    expect(parseQuery(toSearchParams(full))).toEqual(full);
    expect(toSearchParams(q({ page: 2 })).toString()).toBe("page=2");
  });
  it("keeps the open drawer (?open=) while filters change", () => expect(toSearchParams(q({ severity: "High" }), sp("open=inc1&x=y")).get("open")).toBe("inc1"));
});

describe("toApiParams", () => {
  it("maps names to the API's (page_size, sort_by, sort_dir, search, upload_id)", () => {
    const p = toApiParams(q({ q: " crash ", severity: "High", status: "pending_review", upload: "u1", sort: "location", dir: "asc", page: 2, size: 25 }));
    expect(Object.fromEntries(p)).toEqual({ page: "2", page_size: "25", sort_by: "location", sort_dir: "asc", search: "crash", severity: "High", status: "pending_review", upload_id: "u1" });
  });
  it("sends no empty filters", () => expect([...toApiParams(DEFAULT_QUERY).keys()].sort()).toEqual(["page", "page_size", "sort_by", "sort_dir"]));
  it("a date is a whole LOCAL day converted to UTC (tests run at UTC+5:30)", () => {
    expect(localDayStartUtc("2026-12-10")).toBe("2026-12-09T18:30:00.000Z");
    expect(localDayEndUtc("2026-12-10")).toBe("2026-12-10T18:29:59.999Z");
    const p = toApiParams(q({ from: "2026-12-10", to: "2026-12-10" }));
    expect(p.get("date_from")).toBe("2026-12-09T18:30:00.000Z"); expect(p.get("date_to")).toBe("2026-12-10T18:29:59.999Z");
  });
});

describe("helpers", () => {
  it("date range validation", () => {
    expect(dateRangeError(q({ from: "2026-12-10", to: "2026-12-01" }))).toBe("The start date is after the end date.");
    expect(dateRangeError(q({ from: "2026-12-10", to: "2026-12-10" }))).toBeNull();
    expect(dateRangeError(q({ from: "2026-12-10" }))).toBeNull();
  });
  it("isFiltered ignores sorting and paging", () => {
    expect(isFiltered(q({ sort: "severity", page: 4, size: 50 }))).toBe(false);
    expect(isFiltered(q({ upload: "u" }))).toBe(true); expect(isFiltered(q({ q: "x" }))).toBe(true);
  });
  it("sort cycling: numbers/time start descending, text ascending, same column flips, page resets", () => {
    expect(nextSort(q(), "severity")).toEqual({ sort: "severity", dir: "desc", page: 1 });
    expect(nextSort(q(), "location")).toEqual({ sort: "location", dir: "asc", page: 1 });
    expect(nextSort(q({ sort: "location", dir: "asc", page: 5 }), "location")).toEqual({ sort: "location", dir: "desc", page: 1 });
    expect(nextSort(q({ sort: "created_at", dir: "desc" }), "created_at").dir).toBe("asc");
  });
});
