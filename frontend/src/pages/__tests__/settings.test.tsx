import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Settings } from "../Settings";
import { apiError, mockApi, renderPage } from "@/test/utils";

vi.mock("@/components/upload/LocationMap", () => ({
  default: ({ onPick }: { onPick: (lat: number, lng: number) => void }) => (
    <div data-testid="fake-cam-map">
      <button type="button" onClick={() => onPick(23.05, 72.55)}>
        Pick 23.05,72.55
      </button>
    </div>
  ),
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
      telegram_bot_token_is_set: true,
      telegram_chat_id: "777",
      ...over,
    },
    specs: [
      { key: "sensitivity", type: "float", min: 0.2, max: 2.0, default: 1.0, label: "Detection sensitivity", help: "Scales thresholds." },
      { key: "persistence_frames", type: "int", min: 1, max: 15, default: 8, label: "Persistence frames (N)", help: "Frames in a row." },
      { key: "cooldown_seconds", type: "float", min: 1, max: 300, default: 15, label: "Cooldown (seconds)", help: "Cooldown." },
      { key: "min_signals", type: "int", min: 1, max: 4, default: 2, label: "Minimum agreeing signals", help: "Min rules." },
      { key: "process_every_nth_frame", type: "int", min: 1, max: 10, default: 2, label: "Process every Nth frame", help: "Frame skip." },
      { key: "resize_width", type: "int", min: 320, max: 1280, default: 640, label: "Analysis width (px)", help: "Resize width." },
      { key: "false_alarm_countdown_seconds", type: "int", min: 3, max: 120, default: 10, label: "False-alarm countdown (seconds)", help: "Review timer." },
      { key: "max_upload_mb", type: "int", min: 1, max: 2048, default: 500, label: "Maximum upload size (MB)", help: "Max size." },
      { key: "allowed_extensions", type: "ext_list", default: [".mp4"], label: "Allowed video formats", help: "Formats." },
    ],
  };
}

describe("Settings", () => {
  it("loads config from /api/config, saves updates, never shows saved token, and tests Telegram", async () => {
    const api = mockApi({
      "/api/config": (_u: URL, init?: RequestInit) => {
        if (init?.method === "PUT") {
          const parsed = JSON.parse(String(init.body));
          return configPayload(parsed);
        }
        return configPayload();
      },
      "/api/telegram/test": { ok: true, message: "Test message sent. Check your Telegram chat." },
      "/api/cameras": [],
    });

    renderPage(<Settings />, "/settings");
    const tokenInput = await screen.findByLabelText("Telegram bot token");
    expect(tokenInput).toHaveValue("");
    expect(screen.getByText(/Token is stored on the server and never sent back/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Send test message" }));
    expect(await screen.findByText("Test message sent. Check your Telegram chat.")).toBeInTheDocument();

    await userEvent.clear(screen.getByLabelText("Persistence frames (N)"));
    await userEvent.type(screen.getByLabelText("Persistence frames (N)"), "10");
    await userEvent.click(screen.getByRole("button", { name: "Save settings" }));

    await waitFor(() =>
      expect(
        api.calls.some(
          (c) =>
            c.path === "/api/config" &&
            c.method === "PUT" &&
            JSON.parse(c.body!).persistence_frames === 10 &&
            !("telegram_bot_token" in JSON.parse(c.body!))
        )
      ).toBe(true)
    );
  });

  it("shows field-level validation errors returned by PUT /api/config", async () => {
    mockApi({
      "/api/config": (_u: URL, init?: RequestInit) => {
        if (init?.method === "PUT") return apiError(422, { errors: { cooldown_seconds: "must be between 1 and 300" } } as unknown as string);
        return configPayload();
      },
      "/api/cameras": [],
    });
    renderPage(<Settings />, "/settings");
    await screen.findByLabelText("Cooldown (seconds)");
    await userEvent.click(screen.getByRole("button", { name: "Save settings" }));
    expect(await screen.findByText("must be between 1 and 300")).toBeInTheDocument();
  });

  it("adds a camera using the map picker and surfaces 409 delete conflict", async () => {
    let cams: unknown[] = [];
    const api = mockApi({
      "/api/config": configPayload(),
      "/api/cameras": (_u: URL, init?: RequestInit) => {
        if (init?.method === "POST") {
          const b = JSON.parse(String(init.body));
          cams = [{ id: "c1", is_sample: false, ...b }];
          return cams[0];
        }
        return cams;
      },
      "/api/cameras/c1": () => apiError(409, "This camera is referenced by 2 incident(s)/upload(s) and cannot be deleted."),
    });

    renderPage(<Settings />, "/settings");
    await userEvent.click(await screen.findByRole("button", { name: "Add camera" }));
    const dialog = await screen.findByRole("dialog", { name: "Add camera" });
    await userEvent.type(within(dialog).getByLabelText("Camera name"), "Main Gate");
    await userEvent.click(within(dialog).getByRole("button", { name: "Pick 23.05,72.55" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Save camera" }));

    const deleteBtn = await screen.findByRole("button", { name: "Delete Main Gate" });
    await userEvent.click(deleteBtn);
    expect(await screen.findByText(/referenced by 2 incident\(s\)/)).toBeInTheDocument();
    expect(api.calls.some((c) => c.path === "/api/cameras/c1" && c.method === "DELETE")).toBe(true);
  });

  it("requires explicit confirmation before clearing demo data and exposes Export database", async () => {
    const api = mockApi({
      "/api/config": configPayload(),
      "/api/cameras": [],
      "/api/system/clear-demo-data": { deleted_incidents: 2, deleted_uploads: 1, deleted_cameras: 0, deleted_files: 3 },
    });

    renderPage(<Settings />, "/settings");
    expect(await screen.findByRole("link", { name: /Export database/ })).toHaveAttribute("href", "/api/system/export-db");

    await userEvent.click(screen.getByRole("button", { name: "Clear demo data" }));
    const modal = await screen.findByRole("dialog", { name: "Clear all demo data?" });
    await userEvent.click(within(modal).getByRole("button", { name: "Confirm clear demo data" }));

    await waitFor(() =>
      expect(
        api.calls.some((c) => c.path === "/api/system/clear-demo-data" && c.body === JSON.stringify({ confirm: true }))
      ).toBe(true)
    );
    expect((await screen.findAllByText(/Removed 2 sample incident\(s\)/)).length).toBeGreaterThanOrEqual(1);
  });

  it("shows env-controlled feature flags with OFF default state", async () => {
    mockApi({
      "/api/config": configPayload(),
      "/api/cameras": [],
      "/api/flags": {
        flags: {
          inspect_mode: {
            key: "inspect_mode",
            enabled: false,
            default: false,
            env_var: "ROADGUARD_FLAG_INSPECT_MODE",
            source: "default",
            label: "Frame & Signal Inspection",
            description: "Record per-frame normalized speeds and IoUs.",
          },
        },
      },
    });
    renderPage(<Settings />, "/settings");
    expect(await screen.findByText("Experimental feature flags (env-controlled)")).toBeInTheDocument();
    expect(screen.getByText("Frame & Signal Inspection")).toBeInTheDocument();
    expect(screen.getByText("OFF")).toBeInTheDocument();
  });
});
