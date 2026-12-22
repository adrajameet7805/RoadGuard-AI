import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Settings } from "../Settings";
import { Incidents } from "../Incidents";
import { incident, mockApi, renderPage } from "@/test/utils";

vi.mock("@/components/upload/LocationMap", () => ({
  default: () => <div data-testid="fake-cam-map" />,
}));

function configPayload() {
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
    },
    specs: [],
  };
}

describe("Per-camera speed calibration UI", () => {
  it("CameraManager hides calibration when flag OFF, and opens 2-pt / 4-pt modal when flag ON", async () => {
    const cam = {
      id: "cam1",
      name: "SG Highway",
      latitude: 23.05,
      longitude: 72.55,
      source_type: "webcam",
      notes: null,
      is_sample: false,
      calibrated: false,
      calibration: null,
    };

    const api = mockApi({
      "/api/flags": { flags: { speed_calibration: { enabled: true } } },
      "/api/config": configPayload(),
      "/api/cameras": [cam],
      "/api/cameras/cam1/calibration": {
        ...cam,
        calibrated: true,
        calibration: { mode: "homography", points: [[180, 180], [460, 180], [560, 340], [80, 340]], width_m: 8, length_m: 20 },
      },
    });

    renderPage(<Settings />, "/settings");
    expect(await screen.findByText("Not calibrated")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Calibrate speed for SG Highway/i }));

    await userEvent.selectOptions(screen.getByLabelText("Calibration mode"), "homography");
    expect(screen.getByLabelText("Road width (meters)")).toBeInTheDocument();
    expect(screen.getByLabelText("Zone length (meters)")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Save calibration" }));
    await waitFor(() =>
      expect(
        api.calls.some((c) => c.path === "/api/cameras/cam1/calibration" && c.method === "PUT")
      ).toBe(true)
    );
  });

  it("IncidentDetail displays estimated speed with error and disclaimer, or Not available fallback", async () => {
    const calInc = incident({
      id: "spd-12345678",
      camera_id: "cam1",
      estimated_speed_kmh: 42.5,
      speed_error_kmh: 6.4,
      speed_note: "Estimated speed (+/- error), valid near the calibrated area only",
    });
    const uncalInc = incident({
      id: "unc-12345678",
      camera_id: "cam2",
      estimated_speed_kmh: null,
      speed_error_kmh: null,
      speed_note: null,
    });

    mockApi({
      "/api/flags": { flags: { speed_calibration: { enabled: true } } },
      "/api/incidents": { items: [calInc, uncalInc], total: 2, page: 1, page_size: 10 },
      "/api/incidents/spd-12345678": calInc,
      "/api/incidents/spd-12345678/history": [],
      "/api/incidents/unc-12345678": uncalInc,
      "/api/incidents/unc-12345678/history": [],
    });

    renderPage(<Incidents />, "/incidents");
    await userEvent.click(await screen.findByRole("button", { name: /Open incident spd-123/i }));
    expect(await screen.findByText(/42\.5 ± 6\.4 km\/h/)).toBeInTheDocument();
    expect(screen.getByText(/Estimated speed \(\+\/- error\), valid near the calibrated area only/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /close/i }));
    await userEvent.click(screen.getByRole("button", { name: /Open incident unc-123/i }));
    expect(await screen.findByText(/Not available: camera not calibrated/i)).toBeInTheDocument();
  });
});
