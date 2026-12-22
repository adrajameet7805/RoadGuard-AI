import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Analytics } from "../Analytics";
import { mockApi, renderPage, setChartColors } from "@/test/utils";

vi.mock("@/components/charts/IncidentsOverTimeBar", () => ({
  IncidentsOverTimeBar: ({ data }: { data: unknown[] }) => <div data-testid="trend-bars">{data.length} days</div>,
}));
vi.mock("@/components/charts/PeakHoursBar", () => ({
  PeakHoursBar: ({ data }: { data: unknown[] }) => <div data-testid="hour-bars">{data.length} hours</div>,
}));
vi.mock("@/components/charts/SeverityDonut", () => ({
  SeverityDonut: () => <div data-testid="severity-donut" />,
}));
vi.mock("@/components/charts/CategoryBarChart", () => ({
  CategoryBarChart: ({ data }: { data: { label: string; count: number }[] }) => (
    <div data-testid="category-bars">{data.map((d) => `${d.label}:${d.count}`).join(",")}</div>
  ),
}));

function populatedHandlers() {
  return {
    "/api/analytics/summary": {
      total_incidents: 4,
      by_severity: { Low: 1, Medium: 1, High: 2 },
      by_status: { pending_review: 1, confirmed: 1, false_alarm: 1, unverified: 1 },
      average_confidence: 78.5,
      confidence_note: "Rule score from the multi-signal engine (0-100). It is not a probability.",
      average_response_time_seconds: 14.2,
      active_sources: 2,
      sample_incidents: 2,
      include_sample: true,
    },
    "/api/analytics/timeseries": {
      days: Array.from({ length: 14 }, (_, i) => ({
        date: `2026-12-${String(i + 1).padStart(2, "0")}`,
        count: i === 13 ? 4 : 0,
      })),
      basis: "Local calendar day when each incident was DETECTED, not when the footage was recorded.",
    },
    "/api/analytics/peak-hours": {
      hours: Array.from({ length: 24 }, (_, h) => ({ hour: h, count: h === 14 ? 4 : 0 })),
      basis: "Hour of day (your local time) when each incident was DETECTED, not when the footage was recorded.",
    },
    "/api/analytics/hotspots": {
      locations: [{ lat: 23.023, lng: 72.571, label: "Ashram Road", count: 3 }],
      unlocated_count: 1,
    },
    "/api/analytics/distributions": {
      vehicle_classes: [
        { name: "car", count: 3 },
        { name: "truck", count: 1 },
      ],
      vehicle_classes_basis: "Number of incidents in which each detected vehicle or road-user class appeared.",
      confidence_buckets: [
        { range: "0-19", count: 0 },
        { range: "20-39", count: 0 },
        { range: "40-59", count: 1 },
        { range: "60-79", count: 1 },
        { range: "80-100", count: 2 },
      ],
      confidence_note: "Rule score (0-100) from the multi-signal detector, not a probability.",
    },
    "/api/analytics/evaluation": {
      available: false,
      reason:
        "No evaluation has been run. Precision, recall and F1 are only reported from evaluate.py run on a labelled test set; they cannot be measured from ordinary uploads.",
    },
  };
}

describe("Analytics", () => {
  it("shows a loading skeleton, then an error alert with Try again", async () => {
    setChartColors();
    let fail = true;
    const h = populatedHandlers();
    mockApi({
      ...h,
      "/api/analytics/summary": () => (fail ? new Error("boom") : h["/api/analytics/summary"]),
    });
    renderPage(<Analytics />, "/analytics");
    expect(screen.getByLabelText("Loading analytics")).toHaveAttribute("aria-busy", "true");
    expect(await screen.findByRole("alert")).toHaveTextContent("Analytics could not be loaded");
    fail = false;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("region", { name: "Analytics summary" })).toBeInTheDocument();
  });

  it("never invents numbers when empty and shows 'Not available' for evaluation", async () => {
    setChartColors();
    mockApi({
      "/api/analytics/summary": {
        total_incidents: 0,
        by_severity: { Low: 0, Medium: 0, High: 0 },
        by_status: { pending_review: 0, confirmed: 0, false_alarm: 0, unverified: 0 },
        average_confidence: null,
        average_response_time_seconds: null,
        active_sources: 0,
        sample_incidents: 0,
      },
      "/api/analytics/timeseries": { days: [] },
      "/api/analytics/peak-hours": { hours: [] },
      "/api/analytics/hotspots": { locations: [], unlocated_count: 0 },
      "/api/analytics/distributions": {
        vehicle_classes: [],
        vehicle_classes_basis: "x",
        confidence_buckets: [],
        confidence_note: "x",
      },
      "/api/analytics/evaluation": {
        available: false,
        reason: "No evaluation has been run. Precision, recall and F1 are only reported from evaluate.py.",
      },
    });
    renderPage(<Analytics />, "/analytics");
    const summary = await screen.findByRole("region", { name: "Analytics summary" });
    expect(within(summary).getAllByText("Not available")).toHaveLength(2);
    expect(summary).not.toHaveTextContent("0%");
    expect(screen.getByText(/No evaluation has been run/)).toBeInTheDocument();
    expect(screen.getByText("No vehicle class labels recorded yet.")).toBeInTheDocument();
  });

  it("renders all charts with text alternatives, unverified status, vehicle classes, and browser tz", async () => {
    setChartColors();
    const api = mockApi(populatedHandlers());
    renderPage(<Analytics />, "/analytics");

    const summary = await screen.findByRole("region", { name: "Analytics summary" });
    expect(within(summary).getByText("78.5%")).toBeInTheDocument();
    expect(within(summary).getByText("14.2s")).toBeInTheDocument();

    // Timezone offset (+330 for IST in tests) is forwarded to timeseries and peak-hours
    expect(
      api.calls.some((c) => c.path === "/api/analytics/timeseries" && c.search.includes("tz_offset_minutes=330"))
    ).toBe(true);
    expect(
      api.calls.some((c) => c.path === "/api/analytics/peak-hours" && c.search.includes("tz_offset_minutes=330"))
    ).toBe(true);

    // Text alternatives and honest labels
    expect(screen.getByLabelText(/Incidents per day: 4 incidents in total/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Incidents by detection hour: 4 incidents in total, peaking at 14:00/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Review status breakdown: Pending: 1, Confirmed: 1, False alarm: 1, Unverified: 1/)).toBeInTheDocument();
    expect(screen.getByText(/Rule score \(0-100\) from the multi-signal detector, not a probability/)).toBeInTheDocument();
    expect(screen.getByText(/1 incident has no coordinates and is excluded from hotspots/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open incident map" })).toHaveAttribute("href", "/map");
    expect(screen.getAllByTestId("category-bars").map((el) => el.textContent)).toContain("car:3,truck:1");
  });

  it("switches time window and hides sample data on toggle", async () => {
    setChartColors();
    const api = mockApi(populatedHandlers());
    renderPage(<Analytics />, "/analytics");
    expect(await screen.findByRole("note")).toHaveTextContent("include 2 sample incidents");

    await userEvent.selectOptions(screen.getByLabelText("Time window"), "30");
    await waitFor(() =>
      expect(api.calls.some((c) => c.path === "/api/analytics/timeseries" && c.search.includes("days=30"))).toBe(true)
    );

    await userEvent.click(screen.getByRole("checkbox", { name: "Hide sample data" }));
    await waitFor(() =>
      expect(api.calls.some((c) => c.path === "/api/analytics/summary" && c.search.includes("include_sample=false"))).toBe(true)
    );
    expect(await screen.findByText(/Sample data is hidden \(2 sample incidents excluded\)/)).toBeInTheDocument();
  });

  it("displays dataset name, run date, metrics and confusion matrix when evaluation is available", async () => {
    setChartColors();
    mockApi({
      ...populatedHandlers(),
      "/api/analytics/evaluation": {
        available: true,
        dataset_name: "CADP-sample",
        run_date: "2026-12-20T10:00:00Z",
        accuracy: 88.0,
        precision: 85.0,
        recall: 90.0,
        f1_score: 87.4,
        sample_size: 25,
        confusion_matrix: { tp: 9, fp: 2, fn: 1, tn: 13 },
      },
    });
    renderPage(<Analytics />, "/analytics");
    expect(await screen.findByText(/Dataset: CADP-sample/)).toBeInTheDocument();
    expect(screen.getByText("85%")).toBeInTheDocument();
    expect(screen.getByText("90%")).toBeInTheDocument();
    expect(screen.getByText("87.4%")).toBeInTheDocument();
    expect(screen.getByText("Confusion matrix (n = 25)")).toBeInTheDocument();
  });
});
