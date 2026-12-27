import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { HONEST_TEXT } from "@/components/ui/HonestLabel";
import { Hotspots } from "@/pages/Hotspots";
import { NearMisses } from "@/pages/NearMisses";
import { ReviewQueue } from "@/pages/ReviewQueue";
import { incident, mockApi, renderPage } from "@/test/utils";

describe("12c New Pages: ReviewQueue, NearMisses, Hotspots", () => {
  it("ReviewQueue renders loading, empty, error states, and submits Confirm decision", async () => {
    // Error state
    const apiErr = mockApi({ "/api/incidents": () => new Error("server down") });
    renderPage(<ReviewQueue />, "/review-queue");
    expect(await screen.findByRole("alert")).toHaveTextContent("server down");

    // Empty state after retry
    apiErr.set("/api/incidents", () => ({ items: [], total: 0, page: 1, page_size: 25 }));
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("No incidents awaiting review")).toBeInTheDocument();

    // Loaded state + confirm action
    const inc = incident({ id: "rq-101", status: "pending_review", location_label: "SG Highway" });
    const apiOk = mockApi({
      "/api/incidents": (u: URL) =>
        u.searchParams.get("status") === "pending_review"
          ? { items: [inc], total: 1, page: 1, page_size: 25 }
          : { items: [], total: 0, page: 1, page_size: 25 },
      "/api/incidents/rq-101/status": { ...inc, status: "confirmed" },
    });
    renderPage(<ReviewQueue />, "/review-queue");
    expect(await screen.findByRole("option", { name: /SG Highway/i })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Confirm incident/i }));
    await waitFor(() => {
      expect(apiOk.calls.some((c) => c.method === "PATCH" && c.path === "/api/incidents/rq-101/status")).toBe(true);
    });
  });

  it("NearMisses renders flag-OFF hint, honest separation label, and loaded records without Confirm button", async () => {
    mockApi({
      "/api/flags": {
        flags: {
          near_miss: { key: "near_miss", enabled: false, default: false, env_var: "ROADGUARD_FLAG_NEAR_MISS", source: "default", label: "Near-miss", description: "NM" },
        },
      },
      "/api/incidents": {
        items: [incident({ id: "nm-1", is_near_miss: true, confidence: 33, location_label: "Ring Road" })],
        total: 1,
        page: 1,
        page_size: 50,
      },
    });
    renderPage(<NearMisses />, "/near-misses");
    expect(await screen.findByText(HONEST_TEXT.near_miss_separate)).toBeInTheDocument();
    expect(await screen.findByText(/ROADGUARD_FLAG_NEAR_MISS=true/)).toBeInTheDocument();
    expect(screen.getAllByText("Ring Road").length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByRole("button", { name: /confirm/i })).not.toBeInTheDocument();
  });

  it("Hotspots renders statistical grouping caveat, clusters, and separated noise points", async () => {
    mockApi({
      "/api/flags": {
        flags: {
          dbscan_clustering: { key: "dbscan_clustering", enabled: true, default: false, env_var: "ROADGUARD_FLAG_DBSCAN_CLUSTERING", source: "env", label: "DBSCAN", description: "DB" },
        },
      },
      "/api/analytics/hotspots": {
        locations: [{ lat: 23.0225, lng: 72.5714, label: "SG Cluster", count: 6, cluster_id: 0 }],
        noise: [{ lat: 23.1, lng: 72.6, label: "Outlier Junction", count: 1, incident_id: "out-99" }],
        noise_count: 1,
        unlocated_count: 2,
        clustering_method: "dbscan",
        fallback_reason: null,
        eps_meters: 200,
        min_samples: 3,
      },
    });
    renderPage(<Hotspots />, "/hotspots");
    expect(await screen.findByText(HONEST_TEXT.statistical_grouping)).toBeInTheDocument();
    expect(screen.getAllByText("SG Cluster").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Outlier Junction")).toBeInTheDocument();
    expect(screen.getByText("DBSCAN active")).toBeInTheDocument();
  });
});
