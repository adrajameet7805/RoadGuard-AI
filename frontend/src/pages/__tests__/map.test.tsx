import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { IncidentMap } from "../IncidentMap";
import { health, incident, mockApi, renderPage } from "@/test/utils";
import type { Camera, Incident, IncidentMapResponse } from "@/lib/types";

// Mock the Leaflet canvas so tests can inspect the exact located incidents, cameras,
// focus state, and layer toggles passed by IncidentMap.
vi.mock("@/components/map/IncidentMapCanvas", () => ({
  default: (props: {
    located: Incident[];
    cameras: Camera[];
    focusedCamera: Camera | null;
    showHeatmap: boolean;
    showCameras: boolean;
    onFilterCamera: (id: string) => void;
  }) => (
    <div data-testid="fake-map-canvas">
      <span data-testid="canvas-located">{props.located.map((i) => i.id).join(",")}</span>
      <span data-testid="canvas-cameras">{props.cameras.map((c) => c.id).join(",")}</span>
      <span data-testid="canvas-focused">{props.focusedCamera?.id ?? "none"}</span>
      <span data-testid="canvas-heatmap">{String(props.showHeatmap)}</span>
      <span data-testid="canvas-show-cameras">{String(props.showCameras)}</span>
    </div>
  ),
}));

const cam1: Camera = {
  id: "cam1",
  name: "SG Highway North",
  latitude: 23.07,
  longitude: 72.51,
  source_type: "webcam",
  notes: "Main junction",
  is_sample: false,
};
const cam2: Camera = {
  id: "cam2",
  name: "Demo Junction",
  latitude: 23.02,
  longitude: 72.57,
  source_type: "simulated_demo",
  notes: null,
  is_sample: true,
};

function mapPayload(over: Partial<IncidentMapResponse> = {}): IncidentMapResponse {
  const located = [
    incident({ id: "inc1", severity: "High", location_label: "SG Highway", camera_id: "cam1" }),
    incident({ id: "inc2", severity: "Low", location_label: "CG Road", is_sample: true }),
  ];
  const unlocated = [
    incident({
      id: "unloc1",
      severity: "Medium",
      status: "unverified",
      location_lat: null,
      location_lng: null,
      location_label: null,
      short_label: "sudden stop",
    }),
  ];
  return {
    located,
    unlocated,
    total_count: located.length + unlocated.length,
    located_count: located.length,
    unlocated_count: unlocated.length,
    hotspots: [{ lat: 23.023, lng: 72.571, label: "SG Highway", count: 1 }],
    ...over,
  };
}

const mapCalls = (api: ReturnType<typeof mockApi>) => api.calls.filter((c) => c.path === "/api/incidents/map");

describe("IncidentMap", () => {
  it("shows a loading skeleton, then an error state with Try again", async () => {
    let fail = true;
    mockApi({
      "/api/incidents/map": () => (fail ? new Error("db offline") : mapPayload()),
      "/api/cameras": [cam1],
      "/api/system/health": health(),
    });
    renderPage(<IncidentMap />, "/map");
    expect(screen.getByLabelText("Loading incident map")).toHaveAttribute("aria-busy", "true");
    expect(await screen.findByRole("alert")).toHaveTextContent("The incident map could not be loaded");
    fail = false;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByTestId("fake-map-canvas")).toBeInTheDocument();
  });

  it("lists incidents without coordinates under 'Not on the map' with links, never hidden", async () => {
    mockApi({
      "/api/incidents/map": mapPayload(),
      "/api/cameras": [cam1, cam2],
    });
    renderPage(<IncidentMap />, "/map");

    expect(await screen.findByTestId("canvas-located")).toHaveTextContent("inc1,inc2");
    expect(screen.getByTestId("map-counts")).toHaveTextContent("2 on map · 1 not on the map · 2 cameras");

    const section = screen.getByRole("region", { name: "Not on the map" });
    expect(within(section).getByText("Not on the map (1)")).toBeInTheDocument();
    expect(within(section).getByText("sudden stop")).toBeInTheDocument();
    expect(within(section).getByText("Unverified")).toBeInTheDocument();
    expect(within(section).getByRole("link", { name: "Open incident" })).toHaveAttribute(
      "href",
      "/incidents?open=unloc1"
    );
  });

  it("shows an honest empty map message when only unlocated incidents exist, while still listing them", async () => {
    mockApi({
      "/api/incidents/map": mapPayload({ located: [], located_count: 0, total_count: 1 }),
      "/api/cameras": [],
    });
    renderPage(<IncidentMap />, "/map");

    expect(await screen.findByText("No located incidents or cameras yet")).toBeInTheDocument();
    expect(screen.getByText("Not on the map (1)")).toBeInTheDocument();
  });

  it("focuses the camera from ?camera=ID and lets the operator filter to it or clear focus", async () => {
    const api = mockApi({
      "/api/incidents/map": mapPayload(),
      "/api/cameras": [cam1, cam2],
    });
    renderPage(<IncidentMap />, "/map?camera=cam1");

    expect(await screen.findByText("Focused on camera: SG Highway North")).toBeInTheDocument();
    expect(screen.getByTestId("canvas-focused")).toHaveTextContent("cam1");

    await userEvent.click(screen.getByRole("button", { name: "Only this camera's incidents" }));
    await waitFor(() =>
      expect(mapCalls(api).some((c) => c.search.includes("camera_id=cam1"))).toBe(true)
    );

    await userEvent.click(screen.getByRole("button", { name: "Clear camera focus" }));
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/map"));
    expect(screen.getByTestId("canvas-focused")).toHaveTextContent("none");
  });

  it("warns clearly when ?camera=unknown does not match a saved camera", async () => {
    mockApi({
      "/api/incidents/map": mapPayload(),
      "/api/cameras": [cam1],
    });
    renderPage(<IncidentMap />, "/map?camera=nope");
    expect(await screen.findByRole("alert")).toHaveTextContent(/Camera .nope. was not found\./);
  });

  it("toggles heatmap and cameras, and sends severity/status/date/sample filters to the server", async () => {
    const api = mockApi({
      "/api/incidents/map": mapPayload(),
      "/api/cameras": [cam1, cam2],
    });
    renderPage(<IncidentMap />, "/map");
    await screen.findByTestId("fake-map-canvas");

    await userEvent.click(screen.getByRole("button", { name: "Show heatmap" }));
    expect(screen.getByTestId("canvas-heatmap")).toHaveTextContent("true");

    await userEvent.click(screen.getByRole("button", { name: "Hide cameras" }));
    expect(screen.getByTestId("canvas-show-cameras")).toHaveTextContent("false");

    await userEvent.selectOptions(screen.getByLabelText("Severity"), "High");
    await userEvent.selectOptions(screen.getByLabelText("Status"), "unverified");
    await userEvent.click(screen.getByRole("checkbox", { name: "Hide sample data" }));

    await waitFor(() =>
      expect(
        mapCalls(api).some(
          (c) =>
            c.search.includes("severity=High") &&
            c.search.includes("status=unverified") &&
            c.search.includes("include_sample=false")
        )
      ).toBe(true)
    );
    expect(screen.getByTestId("canvas-cameras")).toHaveTextContent("cam1");

    await userEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => expect(screen.getByLabelText("Severity")).toHaveValue(""));
  });

  it("validates inverted date ranges before requesting the API", async () => {
    const api = mockApi({
      "/api/incidents/map": mapPayload(),
      "/api/cameras": [cam1],
    });
    renderPage(<IncidentMap />, "/map");
    await screen.findByTestId("fake-map-canvas");

    await userEvent.type(screen.getByLabelText("From"), "2026-12-12");
    await waitFor(() => expect(mapCalls(api).length).toBe(2));
    const countAfterFrom = mapCalls(api).length;

    await userEvent.type(screen.getByLabelText("To"), "2026-12-10");
    expect(await screen.findByRole("alert")).toHaveTextContent("The start date is after the end date.");
    expect(mapCalls(api).length).toBe(countAfterFrom);
  });
});
