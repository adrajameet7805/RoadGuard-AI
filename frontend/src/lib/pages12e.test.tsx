import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { AuditLog } from "@/pages/AuditLog";
import { Evaluation } from "@/pages/Evaluation";
import { Privacy } from "@/pages/Privacy";
import { mockApi, renderPage } from "@/test/utils";

describe("12e New Pages: AuditLog, Evaluation, Privacy", () => {
  it("AuditLog renders scrubbed entries and applies action filter", async () => {
    const apiMock = mockApi({
      "/api/ops/audit-log": {
        items: [
          {
            id: 1,
            incident_id: "inc-1",
            action: "confirmed",
            from_status: "pending_review",
            to_status: "confirmed",
            actor: "admin1",
            note: "Verified by operator",
            created_at: "2026-12-27T10:15:00Z",
          },
        ],
      },
    });
    renderPage(<AuditLog />, "/audit-log");
    expect(await screen.findByRole("heading", { name: "Audit Log" })).toBeInTheDocument();
    expect(screen.getAllByText("Verified by operator").length).toBeGreaterThanOrEqual(1);

    await userEvent.selectOptions(screen.getByLabelText("Action filter"), "anpr_purged");
    await waitFor(() => {
      expect(apiMock.calls.some((c) => c.path === "/api/ops/audit-log" && c.search.includes("action=anpr_purged"))).toBe(true);
    });
  });

  it("Evaluation shows Not measured when unavailable and per-mode metrics when available", async () => {
    mockApi({
      "/api/analytics/evaluation": {
        available: false,
        reason: "No evaluation has been run yet.",
      },
    });
    const first = renderPage(<Evaluation />, "/evaluation");
    expect((await screen.findAllByText("Not measured")).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("No evaluation has been run yet.")).toBeInTheDocument();
    first.unmount();

    mockApi({
      "/api/analytics/evaluation": {
        available: true,
        dataset_name: "CCTV-HeldOut",
        run_date: "2026-12-27",
        sample_size: 20,
        precision: 88.5,
        recall: 80.0,
        f1_score: 84.0,
        false_alarms_per_hour: 1.2,
        confusion_matrix: { tp: 8, fp: 1, fn: 2, tn: 9 },
        comparison: {
          rules_only: { precision: 88.5, recall: 80.0, f1_score: 84.0, false_alarms_per_hour: 1.2 },
          rules_plus_finetuned: { available: false, reason: "Model not present" },
        },
      },
    });
    renderPage(<Evaluation />, "/evaluation");
    expect(await screen.findByText("Dataset: CCTV-HeldOut")).toBeInTheDocument();
    expect(screen.getAllByText("88.5%").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Rules only").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Model not present").length).toBeGreaterThanOrEqual(1);
  });

  it("Privacy renders masked plates only and requires confirmation before purge", async () => {
    const apiMock = mockApi({
      "/api/flags": {
        flags: {
          anpr_privacy: { enabled: true, env_var: "ROADGUARD_FLAG_ANPR_PRIVACY" },
        },
      },
      "/api/incidents": {
        items: [
          {
            id: "inc-p1",
            created_at: "2026-12-27T10:00:00Z",
            confidence: 0.85,
            severity: "High",
            triggered_rules: ["collision_overlap"],
            explanation: null,
            track_ids: [],
            class_names: [],
            video_source: null,
            frame_index: null,
            video_timestamp_seconds: null,
            location_lat: null,
            location_lng: null,
            location_label: null,
            snapshot_path: null,
            clip_path: null,
            status: "confirmed",
            reviewed_at: null,
            plate_number: "GJ01SECRET99",
            plate_masked: "GJ01******99",
            plate_status: "detected",
            plate_confidence: 0.91,
          },
        ],
        total: 1,
        page: 1,
        page_size: 50,
      },
      "/api/anpr/purge": { ok: true, purged_count: 1 },
    });
    renderPage(<Privacy />, "/privacy");
    expect(await screen.findByRole("heading", { name: "Privacy & ANPR Controls" })).toBeInTheDocument();
    expect(screen.getAllByText("GJ01******99").length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText("GJ01SECRET99")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /Purge all plates/i }));
    const confirmBtns = await screen.findAllByRole("button", { name: /Purge all plates/i });
    await userEvent.click(confirmBtns[confirmBtns.length - 1]);
    await waitFor(() => {
      expect(apiMock.calls.some((c) => c.method === "POST" && c.path === "/api/anpr/purge")).toBe(true);
    });
  });
});
