import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { About } from "../About";
import { Landing } from "../Landing";
import { SHORTCUTS } from "@/lib/shortcuts";
import { mockApi, renderPage } from "@/test/utils";

describe("About (Help & Documentation)", () => {
  it("explains rules, honest limitations, score meaning, supported formats, and keyboard shortcuts", async () => {
    mockApi({
      "/api/config": {
        values: {
          allowed_extensions: [".mp4", ".webm"],
          max_upload_mb: 250,
          process_every_nth_frame: 3,
          resize_width: 640,
        },
        specs: [],
      },
    });

    renderPage(<About />, "/about");
    expect(await screen.findByRole("heading", { name: "Help & Documentation" })).toBeInTheDocument();
    expect(screen.getByText(/NOT a probability/)).toBeInTheDocument();
    expect(screen.getByText(/Night and low-light footage/)).toBeInTheDocument();
    expect(screen.getByText(/Optional capabilities/i)).toBeInTheDocument();
    expect(screen.getByText(/ROADGUARD_FLAG_ANPR_PRIVACY/)).toBeInTheDocument();
    expect(screen.getByText("250 MB")).toBeInTheDocument();
    expect(screen.getByText(".webm")).toBeInTheDocument();
    for (const s of SHORTCUTS) {
      expect(screen.getByText(s.description)).toBeInTheDocument();
    }
  });
});

describe("Landing", () => {
  it("uses semantic landmarks, never invents confidence, and notes sample data when present", async () => {
    mockApi({
      "/api/analytics/summary": {
        total_incidents: 2,
        by_severity: { Low: 1, Medium: 1, High: 0 },
        by_status: { pending_review: 1, confirmed: 1, false_alarm: 0, unverified: 0 },
        average_confidence: null,
        average_response_time_seconds: null,
        active_sources: 1,
        sample_incidents: 1,
      },
    });

    renderPage(<Landing />, "/");
    expect(screen.getByRole("banner")).toBeInTheDocument();
    expect(screen.getByRole("main")).toBeInTheDocument();
    expect(screen.getByRole("contentinfo")).toBeInTheDocument();
    expect(await screen.findByText("Not available")).toBeInTheDocument();
    expect(screen.getByText(/Includes 1 Sample data incident\(s\)/)).toBeInTheDocument();
  });
});
