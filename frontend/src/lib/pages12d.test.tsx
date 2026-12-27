import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { HONEST_TEXT } from "@/components/ui/HonestLabel";
import { AlertsCenter } from "@/pages/AlertsCenter";
import { Cameras } from "@/pages/Cameras";
import { SystemHealth } from "@/pages/SystemHealth";
import { health, mockApi, renderPage } from "@/test/utils";

describe("12d New Pages: Cameras, AlertsCenter, SystemHealth", () => {
  it("Cameras shows speed calibration caveat, calibrated vs Not calibrated badges, and flag hint", async () => {
    mockApi({
      "/api/flags": {
        flags: {
          speed_calibration: { key: "speed_calibration", enabled: false, default: false, env_var: "ROADGUARD_FLAG_SPEED_CALIBRATION", source: "default", label: "Speed", description: "Speed" },
        },
      },
      "/api/cameras": [
        { id: "c1", name: "Gate North", latitude: 23.02, longitude: 72.57, source_type: "webcam", notes: null, is_sample: false, calibrated: false, calibration: null },
        { id: "c2", name: "Highway Cam", latitude: 23.05, longitude: 72.59, source_type: "uploaded_video", notes: null, is_sample: false, calibrated: true, calibration: { mode: "two_point" } },
      ],
    });
    renderPage(<Cameras />, "/cameras");
    expect(await screen.findByText(HONEST_TEXT.estimated)).toBeInTheDocument();
    expect(screen.getAllByText("Gate North").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Not calibrated").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/Calibrated \(two_point\)/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/ROADGUARD_FLAG_SPEED_CALIBRATION=true/)).toBeInTheDocument();
  });

  it("AlertsCenter loads masked status, delivery history, and dispatches test alert", async () => {
    const apiMock = mockApi({
      "/api/telegram/status": { configured: true, enabled: true },
      "/api/discord/status": { flag_enabled: true, configured: true, enabled: true, masked_webhook: "https://discord.com/api/webhooks/1234/****abcd" },
      "/api/ops/alerts-history": {
        items: [{ id: 1, incident_id: "inc-a1", action: "telegram_sent", channel: "telegram", outcome: "sent", note: "Delivered ok", created_at: "2026-12-27T10:00:00Z" }],
      },
      "/api/telegram/test": { ok: true, message: "Sent" },
    });
    renderPage(<AlertsCenter />, "/alerts");
    expect(await screen.findByText("Telegram Alerts")).toBeInTheDocument();
    expect(screen.getByText(/webhooks\/1234\/\*\*\*\*abcd/)).toBeInTheDocument();
    expect(screen.getAllByText("Delivered ok").length).toBeGreaterThanOrEqual(1);

    await userEvent.click(screen.getByRole("button", { name: /Send test Telegram/i }));
    await waitFor(() => {
      expect(apiMock.calls.some((c) => c.method === "POST" && c.path === "/api/telegram/test")).toBe(true);
    });
  });

  it("SystemHealth renders CPU, Memory, Disk, Not available FPS fallback, and flags table", async () => {
    mockApi({
      "/api/system/health": health(),
      "/api/ops/telemetry": {
        cpu: { available: true, percent: 24 },
        memory: { available: true, total_mb: 16384, used_mb: 8192, percent: 50 },
        disk: { free_gb: 50, total_gb: 256, used_percent: 80.5 },
        db_size_mb: 2.5,
        queues: { active_job: null, queued_count: 0 },
      },
      "/api/flags": {
        flags: {
          inspect_mode: { key: "inspect_mode", enabled: false, default: false, env_var: "ROADGUARD_FLAG_INSPECT_MODE", source: "default", label: "Inspect", description: "Inspect" },
        },
      },
    });
    renderPage(<SystemHealth />, "/system-health");
    expect(await screen.findByRole("heading", { name: "System Health" })).toBeInTheDocument();
    expect(screen.getByText("8192 / 16384 MB")).toBeInTheDocument();
    expect(screen.getByText(/no video has been processed/i)).toBeInTheDocument();
    expect(screen.getByText("ROADGUARD_FLAG_INSPECT_MODE")).toBeInTheDocument();
  });
});
