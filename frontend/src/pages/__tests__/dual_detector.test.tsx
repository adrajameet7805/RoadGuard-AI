import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Settings } from "../Settings";
import { Incidents } from "../Incidents";
import { health, incident, mockApi, renderPage } from "@/test/utils";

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
      allowed_extensions: [".mp4", ".avi", ".mov", ".mkv"],
      notification_sound: true,
      theme: "dark",
      telegram_enabled: false,
      telegram_bot_token: "",
      telegram_bot_token_is_set: false,
      telegram_chat_id: "",
      dual_detector_enabled: false,
      dual_detector_weight: 0.4,
      ...over,
    },
    specs: [
      { key: "dual_detector_weight", type: "float", min: 0.1, max: 0.9, default: 0.4, label: "Fine-tuned model weight", help: "Blend weight." },
    ],
  };
}

describe("Dual-detector UI", () => {
  it("Settings shows dual-detector toggle + fallback status when flag ON and persists changes", async () => {
    const api = mockApi({
      "/api/flags": {
        flags: {
          dual_detector: {
            key: "dual_detector",
            enabled: true,
            default: false,
            env_var: "ROADGUARD_FLAG_DUAL_DETECTOR",
            source: "env",
            label: "Dual-Detector Fusion",
            description: "Secondary model fusion.",
          },
        },
      },
      "/api/system/health": {
        ...health(),
        secondary_model: {
          flag_enabled: true,
          loaded: false,
          available: false,
          path: "data/models/accident_best.pt",
          error: "Fine-tuned model file not found",
        },
      },
      "/api/config": (_u: URL, init?: RequestInit) =>
        init?.method === "PUT" ? configPayload(JSON.parse(String(init.body))) : configPayload(),
      "/api/cameras": [],
    });

    renderPage(<Settings />, "/settings");
    expect(await screen.findByRole("heading", { name: "Dual-detector model" })).toBeInTheDocument();
    expect(await screen.findByText(/Not available — falling back to single YOLOv8n \+ rules/)).toBeInTheDocument();

    const toggle = screen.getByLabelText(/Use secondary fine-tuned accident model/i);
    await userEvent.click(toggle);
    await userEvent.click(screen.getByRole("button", { name: "Save settings" }));

    await waitFor(() =>
      expect(
        api.calls.some(
          (c) =>
            c.path === "/api/config" &&
            c.method === "PUT" &&
            JSON.parse(c.body!).dual_detector_enabled === true
        )
      ).toBe(true)
    );
  });

  it("IncidentDetail displays both rule engine score and fine-tuned model score (or Not available fallback)", async () => {
    const dualInc = incident({
      id: "dual-12345678",
      confidence: 87,
      rule_confidence: 95,
      model_confidence: 75,
      detector_mode: "dual",
    });
    mockApi({
      "/api/incidents": { items: [dualInc], total: 1, page: 1, page_size: 10 },
      "/api/incidents/dual-12345678": dualInc,
      "/api/incidents/dual-12345678/history": [],
    });

    renderPage(<Incidents />, "/incidents");
    await userEvent.click(await screen.findByRole("button", { name: /Open incident dual-123/i }));
    expect(await screen.findByText("Rule engine score")).toBeInTheDocument();
    expect(screen.getByText("95%")).toBeInTheDocument();
    expect(screen.getByText("Fine-tuned model score")).toBeInTheDocument();
    expect(screen.getByText("75%")).toBeInTheDocument();
  });
});
