import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Reports } from "../Reports";
import { incident, mockApi, renderPage } from "@/test/utils";

describe("Reports", () => {
  it("previews incident summary with data source & sample notice, exports PDF/CSV, and lists history", async () => {
    const inc1 = incident({ id: "inc_real", is_sample: false, location_label: "CG Road" });
    const inc2 = incident({ id: "inc_samp", is_sample: true, location_label: "Demo Rd" });
    let historyItems = [
      {
        id: "rep0",
        report_type: "incident_summary",
        format: "csv",
        filters: { include_sample: true },
        row_count: 2,
        data_source: "RoadGuard AI SQLite database",
        includes_sample: true,
        created_at: "2026-12-20T10:00:00Z",
        file_exists: true,
        download_url: "/api/reports/rep0/download",
      },
    ];

    const api = mockApi({
      "/api/incidents": { items: [inc1, inc2], total: 2, page: 1, page_size: 100 },
      "/api/reports": () => ({ items: historyItems }),
      "/api/reports/preview": () => ({
        report_type: "incident_summary",
        filters: { include_sample: true },
        row_count: 2,
        sample_count: 1,
        includes_sample: true,
        data_source: "RoadGuard AI SQLite database (includes 1 Sample data row(s))",
        generated_at: "2026-12-20T12:00:00Z",
        summary: {
          total_incidents: 2,
          by_severity: { Low: 0, Medium: 0, High: 2 },
          by_status: { pending_review: 2, confirmed: 0, false_alarm: 0, unverified: 0 },
          average_confidence: 95,
          average_response_time_seconds: null,
          active_sources: 1,
        },
        items: [inc1, inc2],
      }),
      "/api/reports/generate": () => {
        const next = {
          id: "rep1",
          report_type: "incident_summary",
          format: "pdf",
          filters: { include_sample: true },
          row_count: 2,
          data_source: "RoadGuard AI SQLite database",
          includes_sample: true,
          created_at: "2026-12-20T12:01:00Z",
          file_exists: true,
          download_url: "/api/reports/rep1/download",
        };
        historyItems = [next, ...historyItems];
        return next;
      },
    });

    renderPage(<Reports />, "/reports");

    expect(await screen.findByText(/Re-download/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Export PDF" })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Preview report" }));
    expect(await screen.findByText(/Includes 1 sample row\(s\)/)).toBeInTheDocument();
    expect(screen.getByText("CG Road")).toBeInTheDocument();
    expect(screen.getByText("Demo Rd")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Export PDF" }));
    await waitFor(() =>
      expect(api.calls.some((c) => c.path === "/api/reports/generate" && c.method === "POST")).toBe(true)
    );
    expect(await screen.findAllByRole("link", { name: /Re-download/ })).toHaveLength(2);
  });

  it("blocks preview when date range is inverted and shows history error with Try again", async () => {
    let failHistory = true;
    const api = mockApi({
      "/api/incidents": { items: [], total: 0, page: 1, page_size: 100 },
      "/api/reports": () => (failHistory ? new Error("db error") : { items: [] }),
    });
    renderPage(<Reports />, "/reports");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not load report history");
    failHistory = false;
    await userEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No reports generated yet")).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText("From"), "2026-12-20");
    await userEvent.type(screen.getByLabelText("To"), "2026-12-10");
    expect(screen.getByText(/The start date is after the end date/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Preview report" })).toBeDisabled();
    expect(api.calls.some((c) => c.path === "/api/reports/preview")).toBe(false);
  });
});
