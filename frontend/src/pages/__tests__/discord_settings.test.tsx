import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Settings } from "../Settings";
import { mockApi, renderPage } from "@/test/utils";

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
      discord_enabled: false,
      ...over,
    },
    specs: [
      { key: "persistence_frames", type: "int", min: 1, max: 15, default: 8, label: "Persistence frames (N)", help: "Frames." },
    ],
  };
}

describe("Discord alerts in Settings", () => {
  it("hides Discord card when discord_alerts flag is OFF", async () => {
    mockApi({
      "/api/flags": { flags: { discord_alerts: { enabled: false, env_var: "ROADGUARD_FLAG_DISCORD_ALERTS", label: "Discord", description: "Discord" } } },
      "/api/config": configPayload(),
      "/api/cameras": [],
    });
    renderPage(<Settings />, "/settings");
    await screen.findByText("Telegram alerts");
    expect(screen.queryByText("Discord alerts")).not.toBeInTheDocument();
  });

  it("shows Discord card with independent toggle, masked env status, and working test button when flag is ON", async () => {
    const api = mockApi({
      "/api/flags": {
        flags: {
          discord_alerts: {
            key: "discord_alerts",
            enabled: true,
            default: false,
            env_var: "ROADGUARD_FLAG_DISCORD_ALERTS",
            source: "env",
            label: "Discord Webhook Alerts",
            description: "Discord alerts",
          },
        },
      },
      "/api/discord/status": {
        flag_enabled: true,
        configured: true,
        enabled: false,
        masked_webhook: "https://discord.com/api/webhooks/777/****1234",
      },
      "/api/discord/test": {
        ok: true,
        message: "Test alert sent. Check your Discord channel.",
      },
      "/api/config": (_u: URL, init?: RequestInit) => {
        if (init?.method === "PUT") {
          return configPayload(JSON.parse(String(init.body)));
        }
        return configPayload();
      },
      "/api/cameras": [],
    });

    renderPage(<Settings />, "/settings");
    expect(await screen.findByRole("heading", { name: "Discord alerts" })).toBeInTheDocument();
    expect(await screen.findByText(/Configured \(https:\/\/discord\.com\/api\/webhooks\/777\/\*\*\*\*1234\)/)).toBeInTheDocument();

    const dcToggle = screen.getByLabelText("Send Discord alerts when incidents are detected");
    expect(dcToggle).not.toBeChecked();
    await userEvent.click(dcToggle);
    expect(dcToggle).toBeChecked();

    await userEvent.click(screen.getByRole("button", { name: "Send test Discord alert" }));
    expect(await screen.findByText("Test alert sent. Check your Discord channel.")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() =>
      expect(
        api.calls.some(
          (c) =>
            c.path === "/api/config" &&
            c.method === "PUT" &&
            JSON.parse(c.body!).discord_enabled === true &&
            JSON.parse(c.body!).telegram_enabled === false
        )
      ).toBe(true)
    );
  });
});
