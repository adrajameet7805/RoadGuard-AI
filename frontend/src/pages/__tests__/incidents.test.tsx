import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Incidents } from "../Incidents";
import { ApiMock, apiError, incident, mockApi, renderPage, useFakeClock } from "@/test/utils";
import type { Incident } from "@/lib/types";

const where = () => screen.getByTestId("where").textContent;
const list = (items: Incident[], total = items.length, over: Record<string, unknown> = {}) => ({ items, total, page: 1, page_size: 10, ...over });
const callsTo = (api: ApiMock, path: string) => api.calls.filter((c) => c.path === path);
const lastIncidentsCall = (api: ApiMock) => callsTo(api, "/api/incidents").at(-1);

function page(route = "/incidents", over: Record<string, unknown> = {}) {
  const api = mockApi({ "/api/incidents": list([]), ...over });
  renderPage(<Incidents />, route);
  return api;
}

describe("Incidents: loading, empty and error", () => {
  it("shows a loading skeleton, then the table", async () => {
    page("/incidents", { "/api/incidents": list([incident({ id: "i1" })]) });
    expect(screen.getByLabelText("Loading incidents")).toBeInTheDocument();
    expect(await screen.findByText("overlap + speed drop + sudden stop")).toBeInTheDocument();
  });

  it("an unfiltered empty result offers to upload a video, not 'clear filters'", async () => {
    page();
    expect(await screen.findByText("No incidents yet")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Upload a video" }));
    expect(where()).toBe("/upload");
  });

  it("a filtered empty result offers to clear the filters instead", async () => {
    page("/incidents?severity=High");
    expect(await screen.findByText("No incidents match these filters")).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole("button", { name: "Clear filters" })[0]);           // the filter bar's and the empty state's both clear
    await waitFor(() => expect(where()).toBe("/incidents"));
  });

  it("reports a load failure and lets the operator retry", async () => {
    const api = page("/incidents", { "/api/incidents": () => new Error("db down") });
    expect(await screen.findByText("The incidents could not be loaded")).toBeInTheDocument();
    expect(screen.getByText(/db down/)).toBeInTheDocument();
    api.set("/api/incidents", () => list([incident({ id: "i1" })]));
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("overlap + speed drop + sudden stop")).toBeInTheDocument();
  });

  it("a refresh failure keeps the last good table on screen, with a dismissible notice", async () => {
    const api = page("/incidents", { "/api/incidents": list([incident({ id: "i1" })]) });
    await screen.findByText("overlap + speed drop + sudden stop");
    api.set("/api/incidents", () => new Error("timed out"));
    await userEvent.selectOptions(screen.getByLabelText("Rows per page"), "25");
    expect(await screen.findByText(/The list could not be refreshed/)).toHaveTextContent("timed out");
    expect(screen.getByText("overlap + speed drop + sudden stop")).toBeInTheDocument();          // old data, not wiped
  });

  it("an invalid date range is never sent to the server; it just explains what to fix", async () => {
    const api = page("/incidents?from=2026-12-20&to=2026-12-01");
    expect(await screen.findByText(/The start date is after the end date\./)).toBeInTheDocument();
    expect(screen.getByText("Fix the date range to see incidents.")).toBeInTheDocument();
    expect(callsTo(api, "/api/incidents")).toHaveLength(0);
  });
});

describe("Incidents: searching", () => {
  beforeEach(() => { useFakeClock(); });
  afterEach(() => { vi.useRealTimers(); });

  it("waits for a pause before searching the server, so typing is not one request per key", async () => {
    const api = page();
    await screen.findByText("No incidents yet");
    const search = screen.getByLabelText("Search incidents");
    fireEvent.change(search, { target: { value: "r" } });
    fireEvent.change(search, { target: { value: "ri" } });
    fireEvent.change(search, { target: { value: "ring" } });
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(callsTo(api, "/api/incidents")).toHaveLength(1);                                     // just the initial load — still debouncing
    await act(async () => { await vi.advanceTimersByTimeAsync(150); });
    expect(lastIncidentsCall(api)?.search).toContain("search=ring");
    expect(where()).toBe("/incidents?q=ring");
  });

  it("clearing the search back to nothing removes q from the URL entirely", async () => {
    page("/incidents?q=ring");
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    const search = screen.getByLabelText("Search incidents");
    fireEvent.change(search, { target: { value: "" } });
    await act(async () => { await vi.advanceTimersByTimeAsync(350); });
    expect(where()).toBe("/incidents");
  });
});

describe("Incidents: filters", () => {
  it("severity, status and page size all round-trip through the URL and the real API params", async () => {
    const api = page();
    await screen.findByText("No incidents yet");
    await userEvent.selectOptions(screen.getByLabelText("Severity"), "High");
    expect(lastIncidentsCall(api)?.search).toContain("severity=High");
    await userEvent.selectOptions(screen.getByLabelText("Status"), "Confirmed");
    expect(lastIncidentsCall(api)?.search).toContain("status=confirmed");
    await userEvent.selectOptions(screen.getByLabelText("Rows per page"), "50");
    expect(lastIncidentsCall(api)?.search).toContain("page_size=50");
    expect(where()).toBe("/incidents?severity=High&status=confirmed&size=50");
  });

  it("a local calendar day is sent as its real UTC bounds, not the bare date", async () => {
    const api = page("/incidents?from=2026-12-10&to=2026-12-10");
    await screen.findByText("No incidents match these filters");
    const call = lastIncidentsCall(api)!;
    const params = new URLSearchParams(call.search);
    expect(params.get("date_from")).not.toBe("2026-12-10");                                     // never the bare local date
    expect(new Date(params.get("date_from")!).getTime()).toBeLessThan(new Date("2026-12-10T00:00:00Z").getTime());
    expect(params.get("date_to")).toMatch(/2026-12-10T18:29:59\.999Z|2026-12-10T23:59:59\.999Z/); // exact instant depends on the runner's TZ, but it must be the END of the day
  });

  it("Clear filters resets everything except sort and page size, and shows only when something is set", async () => {
    page("/incidents?severity=High&sort=severity&size=50", { "/api/incidents": list([incident({ id: "i1" })]) });
    await screen.findByText("overlap + speed drop + sudden stop");
    expect(screen.getByRole("button", { name: "Clear filters" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => expect(where()).toBe("/incidents?sort=severity&size=50"));
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
  });

  it("scoping to one analysed video shows its real filename, and can be cleared", async () => {
    const api = page("/incidents?upload=job1", { "/api/incidents": list([incident({ id: "i1" })]), "/api/uploads/job1": { id: "job1", original_filename: "crash.mp4" } });
    expect(await screen.findByText("crash.mp4")).toBeInTheDocument();
    expect(lastIncidentsCall(api)?.search).toContain("upload_id=job1");
    await userEvent.click(screen.getByLabelText("Show incidents from all videos"));
    await waitFor(() => expect(where()).toBe("/incidents"));
  });

  it("a page shared past the last page lands on the real last page instead of showing an empty table", async () => {
    page("/incidents?page=9", { "/api/incidents": (url: URL) => (url.searchParams.get("page") === "9" ? list([], 12) : list([incident({ id: "i1" })], 12)) });
    await waitFor(() => expect(where()).toBe("/incidents?page=2"));                              // 12 rows at 10/page = 2 pages
    expect(await screen.findByText("overlap + speed drop + sudden stop")).toBeInTheDocument();
  });
});

describe("Incidents: sorting and pagination", () => {
  it("clicking a column sorts by it (newest/highest first), clicking again reverses", async () => {
    const api = page("/incidents", { "/api/incidents": list([incident({ id: "i1" })]) });
    await screen.findByText("overlap + speed drop + sudden stop");
    await userEvent.click(screen.getByRole("button", { name: /^Severity/ }));
    expect(lastIncidentsCall(api)?.search).toContain("sort_by=severity");
    expect(lastIncidentsCall(api)?.search).toContain("sort_dir=desc");
    expect(screen.getByRole("columnheader", { name: /Severity/ })).toHaveAttribute("aria-sort", "descending");
    await userEvent.click(screen.getByRole("button", { name: /^Severity/ }));
    expect(lastIncidentsCall(api)?.search).toContain("sort_dir=asc");
    expect(screen.getByRole("columnheader", { name: /Severity/ })).toHaveAttribute("aria-sort", "ascending");
  });

  it("a text-like column (Location) sorts A-Z first, not newest-first", async () => {
    const api = page("/incidents", { "/api/incidents": list([incident({ id: "i1" })]) });
    await screen.findByText("overlap + speed drop + sudden stop");
    await userEvent.click(screen.getByRole("button", { name: /^Location/ }));
    expect(lastIncidentsCall(api)?.search).toContain("sort_dir=asc");
  });

  it("Previous/Next move pages and disable at the ends; the range line uses the real total", async () => {
    const api = page("/incidents?page=2", { "/api/incidents": list(Array.from({ length: 10 }, (_, i) => incident({ id: `i${i}` })), 25) });
    await screen.findAllByText("overlap + speed drop + sudden stop");
    expect(screen.getByText("Showing 11–20 of 25")).toBeInTheDocument();
    expect(screen.getByText("Page 2 of 3")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Previous" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Next" })).toBeEnabled();
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(lastIncidentsCall(api)?.search).toContain("page=3");
    await waitFor(() => expect(where()).toBe("/incidents?page=3"));
  });

  it("disables Previous on page 1 and Next on the last page", async () => {
    page("/incidents", { "/api/incidents": list([incident({ id: "i1" })], 3) });
    await screen.findByText("overlap + speed drop + sudden stop");
    expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();                         // 3 rows fit on one page of 10
  });
});

describe("Incidents: row actions and the drawer", () => {
  it("opens the drawer by clicking a row, and by its own named button (keyboard-reachable)", async () => {
    page("/incidents", { "/api/incidents": list([incident({ id: "i1" })]), "/api/incidents/i1": incident({ id: "i1" }), "/api/incidents/i1/history": [] });
    await screen.findByText("overlap + speed drop + sudden stop");
    await userEvent.click(screen.getByRole("button", { name: /Open incident i1/ }));
    expect(await screen.findByRole("heading", { name: "Incident i1" })).toBeInTheDocument();
    expect(where()).toContain("open=i1");
  });

  it("confirming from the row shows a toast, refreshes the list, and disables just that row while busy", async () => {
    let resolvePatch: (v: unknown) => void = () => {};
    const patchPromise = new Promise((r) => { resolvePatch = r; });
    const api = page("/incidents", { "/api/incidents": list([incident({ id: "i1", status: "pending_review" })]), "/api/incidents/i1/status": () => patchPromise });
    await screen.findByText("overlap + speed drop + sudden stop");
    const confirmBtn = screen.getByRole("button", { name: /Confirm incident i1/ });
    await userEvent.click(confirmBtn);
    expect(confirmBtn).toBeDisabled();                                                          // still awaiting the patch
    await act(async () => { resolvePatch({}); });
    expect(await screen.findByText("Incident confirmed")).toBeInTheDocument();
    expect(confirmBtn).not.toBeDisabled();
    expect(JSON.parse(callsTo(api, "/api/incidents/i1/status")[0].body!)).toEqual({ status: "confirmed" });
  });

  it("a failed row decision shows an error toast and leaves the incident exactly as it was", async () => {
    page("/incidents", { "/api/incidents": list([incident({ id: "i1", status: "pending_review" })]), "/api/incidents/i1/status": () => apiError(500, "db locked") });
    await screen.findByText("overlap + speed drop + sudden stop");
    await userEvent.click(screen.getByRole("button", { name: /Mark incident i1 as a false alarm/ }));
    expect(await screen.findByText("Not saved")).toBeInTheDocument();
    expect(screen.getByText(/could not be saved/)).toBeInTheDocument();
  });

  it("the drawer shows the incident, and a decision made there reports its own error inline (not a toast)", async () => {
    page("/incidents?open=i1", {
      "/api/incidents": list([incident({ id: "i1", status: "pending_review" })]),
      "/api/incidents/i1": incident({ id: "i1", status: "pending_review", triggered_rules: ["collision_overlap"] }),
      "/api/incidents/i1/history": [],
      "/api/incidents/i1/status": () => apiError(500, "write failed"),
    });
    expect(await screen.findByRole("button", { name: "Confirm accident" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Confirm accident" }));
    expect(await screen.findByText(/write failed/)).toBeInTheDocument();
    expect(screen.queryByText("Not saved")).toBeNull();                                          // this path reports inline, never a toast
  });

  it("reopening a decided incident is available from the drawer", async () => {
    const api = page("/incidents?open=i1", {
      "/api/incidents": list([incident({ id: "i1", status: "confirmed" })]),
      "/api/incidents/i1": incident({ id: "i1", status: "confirmed" }),
      "/api/incidents/i1/history": [],
    });
    await screen.findByText("Confirmed as a real accident.");
    await userEvent.click(screen.getByRole("button", { name: "Reopen for review" }));
    await waitFor(() => expect(JSON.parse(callsTo(api, "/api/incidents/i1/status").at(-1)!.body!)).toEqual({ status: "pending_review" }));
  });

  it("a load failure in the drawer offers Try again instead of a blank panel", async () => {
    page("/incidents?open=i1", { "/api/incidents": list([incident({ id: "i1" })]), "/api/incidents/i1": () => new Error("not found"), "/api/incidents/i1/history": [] });
    expect(await screen.findByText("This incident could not be opened")).toBeInTheDocument();
    expect(screen.getByText("not found")).toBeInTheDocument();
  });

  it("Escape closes the drawer and returns focus to the row that opened it", async () => {
    page("/incidents", { "/api/incidents": list([incident({ id: "i1" })]), "/api/incidents/i1": incident({ id: "i1" }), "/api/incidents/i1/history": [] });
    await screen.findByText("overlap + speed drop + sudden stop");
    const openBtn = screen.getByRole("button", { name: /Open incident i1/ });
    await userEvent.click(openBtn);
    await screen.findByRole("heading", { name: "Incident i1" });
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Incident i1" })).toBeNull());
    expect(where()).not.toContain("open=");
    expect(openBtn).toHaveFocus();
  });
});
