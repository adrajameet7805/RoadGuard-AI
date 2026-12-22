import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { IncidentMap } from "../IncidentMap";
import { Analytics } from "../Analytics";
import { incident, mockApi, renderPage, setChartColors } from "@/test/utils";

vi.mock("@/components/map/IncidentMapCanvas", () => ({
  default: () => <div data-testid="fake-map-canvas" />,
}));
vi.mock("@/components/charts/IncidentsOverTimeBar", () => ({
  IncidentsOverTimeBar: () => <div data-testid="trend-bars" />,
}));
vi.mock("@/components/charts/PeakHoursBar", () => ({
  PeakHoursBar: () => <div data-testid="hour-bars" />,
}));
vi.mock("@/components/charts/SeverityDonut", () => ({
  SeverityDonut: () => <div data-testid="severity-donut" />,
}));
vi.mock("@/components/charts/CategoryBarChart", () => ({
  CategoryBarChart: () => <div data-testid="category-bars" />,
}));

describe("DBSCAN hotspot UI (map & analytics)", () => {
  it("IncidentMap renders DBSCAN summary, separate noise list, and near-miss toggle when flag is ON", async () => {
    const api = mockApi({
      "/api/flags": { flags: { dbscan_clustering: { enabled: true } } },
      "/api/cameras": [],
      "/api/incidents/map": {
        located: [incident({ id: "i1" }), incident({ id: "i2" }), incident({ id: "out1", location_label: "Isolated Curve" })],
        unlocated: [],
        total_count: 3,
        located_count: 3,
        unlocated_count: 0,
        hotspots: [{ lat: 23.0225, lng: 72.5714, label: "Ashram Rd", count: 2, cluster_id: 0 }],
        noise: [{ lat: 23.08, lng: 72.58, label: "Isolated Curve", count: 1, incident_id: "out1" }],
        noise_count: 1,
        clustering_method: "dbscan",
        fallback_reason: null,
        eps_meters: 200,
        min_samples: 3,
      },
    });

    renderPage(<IncidentMap />, "/map");
    expect(await screen.findByText(/DBSCAN hotspots: 1/)).toBeInTheDocument();
    expect(screen.getByText(/Isolated incidents \(DBSCAN noise: 1\)/)).toBeInTheDocument();
    expect(screen.getByText("Isolated Curve")).toBeInTheDocument();

    const toggle = screen.getByLabelText("Include near-misses");
    expect(toggle).not.toBeChecked();
    await userEvent.click(toggle);
    const mapCalls = api.calls.filter((c) => c.path === "/api/incidents/map");
    expect(mapCalls.at(-1)?.search).toContain("include_near_misses=true");
  });

  it("Analytics displays DBSCAN badge, noise count, and near-miss toggle", async () => {
    setChartColors();
    const api = mockApi({
      "/api/flags": { flags: { dbscan_clustering: { enabled: true } } },
      "/api/analytics/summary": {
        total_incidents: 4,
        by_severity: { Low: 1, Medium: 1, High: 2 },
        by_status: { pending_review: 4, confirmed: 0, false_alarm: 0, unverified: 0 },
        average_confidence: 80,
        average_response_time_seconds: null,
        active_sources: 1,
        sample_incidents: 0,
      },
      "/api/analytics/timeseries": { days: [] },
      "/api/analytics/peak-hours": { hours: [] },
      "/api/analytics/hotspots": {
        locations: [{ lat: 23.022, lng: 72.571, label: "SG Highway", count: 3, cluster_id: 0 }],
        unlocated_count: 0,
        noise: [{ lat: 23.09, lng: 72.59, label: "Outlier", count: 1, incident_id: "o1" }],
        noise_count: 1,
        clustering_method: "dbscan",
        fallback_reason: null,
        eps_meters: 200,
        min_samples: 3,
      },
      "/api/analytics/distributions": {
        vehicle_classes: [],
        vehicle_classes_basis: "",
        confidence_buckets: [],
        confidence_note: "",
      },
      "/api/analytics/evaluation": { available: false },
    });

    renderPage(<Analytics />, "/analytics");
    expect(await screen.findByText(/DBSCAN \(200m, min 3\)/)).toBeInTheDocument();
    expect(screen.getByText(/1 isolated incident classified as DBSCAN noise/i)).toBeInTheDocument();

    await userEvent.click(screen.getByLabelText("Include near-misses"));
    const hsCalls = api.calls.filter((c) => c.path === "/api/analytics/hotspots");
    expect(hsCalls.at(-1)?.search).toContain("include_near_misses=true");
  });
});
