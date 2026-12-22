import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Settings } from "../Settings";
import { Incidents } from "../Incidents";
import { incident, mockApi, renderPage } from "@/test/utils";

vi.mock("@/components/upload/LocationMap", () => ({
  default: () => <div data-testid="fake-cam-map" />,
}));

function configPayload(over: Record<string, unknown> = {}) {
  return {
    values: {
      sensitivity: 1.0,
      persistence_frames: 8,
      cooldown_seconds: 15,
      min_signals: 2,
      process_every_nth_frame: 2,
      resize_width: 640,
      false_alarm_countdown_seconds: 10,
      max_upload_mb: 500,
      allowed_extensions: [".mp4"],
      notification_sound: true,
      theme: "dark",
      telegram_enabled: false,
      telegram_bot_token: "",
      telegram_bot_token_is_set: false,
      telegram_chat_id: "",
      anpr_enabled: false,
      anpr_confidence_threshold: 0.6,
      anpr_retention_days: 30,
      anpr_include_in_alerts: false,
      ...over,
    },
    specs: [
      { key: "anpr_confidence_threshold", type: "float", min: 0.1, max: 0.99, default: 0.6, label: "ANPR OCR confidence threshold", help: "OCR cutoff." },
      { key: "anpr_retention_days", type: "int", min: 1, max: 365, default: 30, label: "Plate retention period (days)", help: "Retention." },
    ],
  };
}

describe("ANPR & privacy UI", () => {
  it("Settings shows ANPR controls (alerts opt-in OFF by default) and triggers Purge all", async () => {
    const api = mockApi({
      "/api/flags": { flags: { anpr_privacy: { enabled: true } } },
      "/api/config": (_u: URL, init?: RequestInit) =>
        init?.method === "PUT" ? configPayload(JSON.parse(String(init.body))) : configPayload(),
      "/api/anpr/purge": { ok: true, purged_count: 3 },
      "/api/cameras": [],
    });

    renderPage(<Settings />, "/settings");
    expect(await screen.findByText(/ANPR & privacy controls/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Include plate in alert messages/i)).not.toBeChecked();

    await userEvent.click(screen.getByLabelText(/Enable local ANPR on confirmed accidents only/i));
    await userEvent.click(screen.getByRole("button", { name: "Purge all stored plates" }));
    expect(await screen.findByText(/Purged stored plate data from 3 incident\(s\)\./)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() =>
      expect(
        api.calls.some(
          (c) =>
            c.path === "/api/config" &&
            c.method === "PUT" &&
            JSON.parse(c.body!).anpr_enabled === true &&
            JSON.parse(c.body!).anpr_include_in_alerts === false
        )
      ).toBe(true)
    );
  });

  it("IncidentDetail renders detected plate + purge button and Not available fallback", async () => {
    const withPlate = incident({
      id: "anp-12345678",
      status: "confirmed",
      plate_number: "GJ01AB1234",
      plate_masked: "GJ01****34",
      plate_confidence: 0.91,
      plate_status: "detected",
      plate_detector_used: "full_crop_fallback",
    });
    const noPlate = incident({
      id: "nop-12345678",
      status: "confirmed",
      plate_number: null,
      plate_status: "not_available",
      plate_note: "Not available: no valid Indian plate above 60% confidence.",
    });

    const api = mockApi({
      "/api/flags": { flags: { anpr_privacy: { enabled: true } } },
      "/api/incidents": { items: [withPlate, noPlate], total: 2, page: 1, page_size: 10 },
      "/api/incidents/anp-12345678": withPlate,
      "/api/incidents/anp-12345678/history": [],
      "/api/incidents/anp-12345678/plate": { ...withPlate, plate_number: null, plate_status: "purged" },
      "/api/incidents/nop-12345678": noPlate,
      "/api/incidents/nop-12345678/history": [],
    });

    renderPage(<Incidents />, "/incidents");
    await userEvent.click(await screen.findByRole("button", { name: /Open incident anp-123/i }));
    expect(await screen.findByText("GJ01AB1234")).toBeInTheDocument();
    expect(screen.getByText(/exports masked as GJ01\*\*\*\*34/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Purge plate" }));
    await waitFor(() =>
      expect(api.calls.some((c) => c.path === "/api/incidents/anp-12345678/plate" && c.method === "DELETE")).toBe(true)
    );

    await userEvent.click(screen.getByRole("button", { name: /close/i }));
    await userEvent.click(screen.getByRole("button", { name: /Open incident nop-123/i }));
    expect(await screen.findByText(/Not available: no valid Indian plate above 60% confidence/i)).toBeInTheDocument();
  });
});
