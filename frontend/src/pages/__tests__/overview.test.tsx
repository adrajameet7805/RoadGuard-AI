import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Dashboard } from "../Dashboard";
import { FakeWebSocket } from "@/test/setup";
import { apiError, health, incident, json, mockApi, overviewData, progressMsg, renderPage, setChartColors, uploadView, useFakeClock } from "@/test/utils";

// Recharts needs real layout; these tests are about the page's own logic, so charts are replaced by markers.
vi.mock("@/components/charts/IncidentsTimeline", () => ({ IncidentsTimeline: ({ data }: { data: unknown[] }) => <div data-testid="trend-chart">{data.length} days</div> }));
vi.mock("@/components/charts/PeakHoursBar", () => ({ PeakHoursBar: ({ data }: { data: unknown[] }) => <div data-testid="hour-chart">{data.length} hours</div> }));
vi.mock("@/components/charts/SeverityDonut", () => ({ SeverityDonut: () => <div data-testid="severity-chart" /> }));

const kpi = (root: HTMLElement, label: string) => within(root).getByText(label).parentElement!.parentElement!;   // the whole card
const overviewCalls = (api: ReturnType<typeof mockApi>) => api.calls.filter((c) => c.path === "/api/overview");
function page(data: unknown = overviewData(), extra: Record<string, unknown> = {}) {
  setChartColors();
  const api = mockApi({ "/api/overview": data, "/api/system/health": health(), ...extra });
  renderPage(<Dashboard />, "/dashboard");
  return api;
}

describe("Overview", () => {
  it("shows the four key figures", async () => {
    page();
    const kpis = await screen.findByRole("region", { name: "Key figures" });
    expect(kpi(kpis, "Total incidents")).toHaveTextContent("3");
    expect(kpi(kpis, "High severity")).toHaveTextContent("2");
    expect(kpi(kpis, "Videos processed")).toHaveTextContent("2");
    expect(kpi(kpis, "Avg. confidence score")).toHaveTextContent("85%");
    expect(within(kpis).getByText("Rule score, not a probability.")).toBeInTheDocument();
  });

  it("has a loading state, then an error state with a working Try again", async () => {
    setChartColors();
    let fail = true;
    const api = mockApi({ "/api/overview": () => (fail ? new Error("db down") : overviewData()), "/api/system/health": health() });
    renderPage(<Dashboard />, "/dashboard");
    expect(screen.getByLabelText("Loading overview")).toHaveAttribute("aria-busy", "true");
    expect(await screen.findByRole("alert")).toHaveTextContent("The overview could not be loaded");
    expect(screen.getByRole("alert")).toHaveTextContent(/port 8000/);
    fail = false;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("region", { name: "Key figures" })).toBeInTheDocument();
    expect(overviewCalls(api).length).toBeGreaterThanOrEqual(2);
  });

  it("with no data it never invents numbers: 'Not available', empty-state messages, no charts", async () => {
    page(overviewData({
      kpis: { total_incidents: 0, high_severity: 0, videos_processed: 0, avg_confidence: null, avg_confidence_note: "" },
      severity: { Low: 0, Medium: 0, High: 0 }, recent: [], sample: { incidents: 0, uploads: 0 }, latest_upload: null,
      performance: { videos_analysed: 0, frames_analysed: 0, detections: 0, avg_fps: null, avg_fps_note: "Not available: no video has been analysed yet.", incidents_per_video: null,
        accuracy: { available: false, reason: "No evaluation has been run." } },
    }));
    const kpis = await screen.findByRole("region", { name: "Key figures" });
    expect(kpi(kpis, "Avg. confidence score")).toHaveTextContent("Not available");
    expect(kpi(kpis, "Avg. confidence score")).not.toHaveTextContent("0%");
    expect(screen.getByText("No incidents yet. Alerts appear here as soon as one is detected.")).toBeInTheDocument();
    expect(screen.queryByTestId("severity-chart")).toBeNull();
    expect(screen.queryByTestId("trend-chart")).toBeNull();
    expect(screen.getByText("Nothing has been analysed yet")).toBeInTheDocument();
    expect(screen.getByText("Not available: no video has been analysed yet.")).toBeInTheDocument();
    expect(screen.queryByText(/Hide sample data/)).toBeNull();
  });

  it("asks for hours and days in the BROWSER's timezone (India = +330 minutes in these tests)", async () => {
    const api = page();
    await screen.findByRole("region", { name: "Key figures" });
    expect(overviewCalls(api)[0].search).toContain("tz_offset_minutes=330");
    expect(overviewCalls(api)[0].search).toContain("include_sample=true");
  });

  it("states what the hourly chart really measures", async () => {
    page();
    expect(await screen.findByText(/when the incident was DETECTED, not when the footage was recorded/)).toBeInTheDocument();
    expect(screen.getByTestId("hour-chart")).toHaveTextContent("24 hours");
    expect(screen.getByTestId("trend-chart")).toHaveTextContent("14 days");
  });

  it("charts have a text equivalent for screen readers", async () => {
    page();
    await screen.findByRole("region", { name: "Key figures" });
    expect(screen.getByLabelText(/Incidents per day: 3 incidents in total, the most \(3\) at 2026-12-16/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Incidents by hour: 3 incidents in total, the most \(3\) at 13:00/)).toBeInTheDocument();
    expect(screen.getByLabelText("Severity distribution: 2 high, 1 medium, 0 low.")).toBeInTheDocument();
  });
});

describe("sample data", () => {
  it("is announced, and 'Hide sample data' asks the server for real data only", async () => {
    const api = page();
    expect(await screen.findByRole("note")).toHaveTextContent("include 2 sample incidents from simulated demos");
    const toggle = screen.getByRole("checkbox", { name: "Hide sample data" });
    api.set("/api/overview", () => overviewData({ include_sample: false, kpis: { total_incidents: 1, high_severity: 0, videos_processed: 1, avg_confidence: 65, avg_confidence_note: "" }, sample: { incidents: 2, uploads: 1 } }));
    await userEvent.click(toggle);
    await waitFor(() => expect(overviewCalls(api).some((c) => c.search.includes("include_sample=false"))).toBe(true));
    expect(await screen.findByText(/Sample data is hidden \(2 sample incidents not counted\)/)).toBeInTheDocument();
    expect(screen.queryByText(/include 2 sample incidents/)).toBeNull();
  });

  it("recent alerts carry the Sample data label and link to the incident's detail", async () => {
    page();
    const list = await screen.findByRole("link", { name: /overlap \+ sudden stop/ });
    expect(within(list).getByText("Sample data")).toBeInTheDocument();
    expect(list).toHaveAttribute("href", "/incidents?open=r1");
    expect(screen.getByRole("link", { name: /speed drop \+ sharp turn/ })).toHaveAttribute("href", "/incidents?open=r2");
  });
});

describe("detection performance", () => {
  it("reports processing figures and refuses to invent accuracy", async () => {
    page();
    const card = (await screen.findByText("Detection performance")).closest("div")!.parentElement!;
    expect(within(card).getByText("28.4 FPS")).toBeInTheDocument();
    expect(within(card).getByText("1,500")).toBeInTheDocument();
    expect(within(card).getByText("1.5")).toBeInTheDocument();
    expect(within(card).getByText(/Accuracy \(precision, recall, F1\)/)).toBeInTheDocument();
    expect(within(card).getByText(/only reported from evaluate\.py run on a labelled test set/)).toBeInTheDocument();
  });
  it("shows 'Not available' with the reason when no video has been analysed", async () => {
    page(overviewData({ performance: { videos_analysed: 0, frames_analysed: 0, detections: 0, avg_fps: null, avg_fps_note: "Not available: no video has been analysed yet.", incidents_per_video: null, accuracy: { available: false, reason: "x" } } }));
    expect(await screen.findByText("Not available: no video has been analysed yet.")).toBeInTheDocument();
  });
});

describe("system health card", () => {
  it("lists backend, WebSocket, processing, FPS and CPU, with the WebSocket checked for real", async () => {
    page();
    const card = (await screen.findByText("System health")).closest("div")!.parentElement!;
    await within(card).findByText("Backend");
    expect(within(card).getByText("WebSocket")).toBeInTheDocument();
    expect(within(card).getByText("Checking...")).toBeInTheDocument();
    await act(async () => { FakeWebSocket.instances.find((w) => w.url.endsWith("/ws/jobs/healthcheck"))!.emit({ type: "error", message: "Unknown job." }); });
    expect(await within(card).findByText("Connected (live updates work)")).toBeInTheDocument();
    for (const label of ["Video processing", "Processing FPS", "CPU"]) expect(within(card).getByText(label)).toBeInTheDocument();
  });
  it("reports an unreachable WebSocket and what it means", async () => {
    page();
    const card = (await screen.findByText("System health")).closest("div")!.parentElement!;
    await within(card).findByText("WebSocket");
    await act(async () => { const w = FakeWebSocket.instances.find((x) => x.url.endsWith("healthcheck"))!; w.onerror?.(); w.close(); });
    expect(await within(card).findByText(/Unreachable: live progress will use slower polling/)).toBeInTheDocument();
  });
});

describe("latest analysis panel", () => {
  it("follows a RUNNING analysis live (progress and preview over the WebSocket)", async () => {
    page(overviewData({ latest_upload: uploadView({ id: "run1", original_filename: "live.mp4", source_type: "simulated_demo", is_sample: true }) }));
    expect(await screen.findByText("Latest analysis")).toBeInTheDocument();
    expect(screen.getByText("SIMULATED DEMO")).toBeInTheDocument();
    await waitFor(() => expect(FakeWebSocket.instances.some((w) => w.url.endsWith("/ws/jobs/run1"))).toBe(true));
    const sock = FakeWebSocket.instances.find((w) => w.url.endsWith("/ws/jobs/run1"))!;
    await act(async () => { sock.emit(progressMsg({ percent: 61 })); sock.emit({ type: "frame", frame_index: 1, frame_b64: "QUJD" }); });
    expect(await screen.findByRole("progressbar")).toHaveAttribute("aria-valuenow", "61");
    expect(screen.getByRole("img", { name: /Live preview/ })).toHaveAttribute("src", "data:image/jpeg;base64,QUJD");
    expect(screen.getByRole("link", { name: /Open Live Monitoring/ })).toHaveAttribute("href", "/live?job=run1");
  });

  it("shows a FAILED analysis as an error, not as a blank panel", async () => {
    page(overviewData({ latest_upload: uploadView({ status: "failed", error_message: "The video could not be opened." }) }));
    expect(await screen.findByText(/crash\.mp4: The video could not be opened\./)).toBeInTheDocument();
  });

  it("a finished analysis is a playable video with its figures", async () => {
    page(overviewData({ latest_upload: uploadView({ status: "completed", avg_fps: 30.2, detections_count: 820, incidents_found: 2 }) }), {
      "/api/uploads/job1/tracks": { frames: [], next_start: null, simulated: false }, "/api/incidents": { items: [], total: 0, page: 1, page_size: 100 } });
    const group = await screen.findByRole("group", { name: /Video player/ });
    expect(group.querySelector("video")).toHaveAttribute("src", "/api/uploads/job1/video");
    expect(screen.getByText("30.2 FPS")).toBeInTheDocument();
    expect(screen.getByText("820")).toBeInTheDocument();
  });

  it("refreshes by itself while the page is open", async () => {
    useFakeClock();
    const api = page();
    await screen.findByRole("region", { name: "Key figures" });
    const before = overviewCalls(api).length;
    await act(async () => { await vi.advanceTimersByTimeAsync(15_500); });
    expect(overviewCalls(api).length).toBeGreaterThan(before);
    vi.useRealTimers();
  });
});
