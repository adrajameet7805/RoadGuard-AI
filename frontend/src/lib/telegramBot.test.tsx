import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { TelegramBot } from "@/pages/TelegramBot";
import { mockApi, renderPage } from "@/test/utils";

describe("Telegram Bot Admin page", () => {
  it("shows disabled notice cleanly when ROADGUARD_FLAG_TELEGRAM_BOT is OFF (404)", async () => {
    mockApi({});
    renderPage(<TelegramBot />, "/telegram-bot");
    expect(await screen.findByText("Two-Way Telegram Bot is OFF")).toBeInTheDocument();
  });

  it("renders status, masked users, unverified reports, and working actions when flag is ON", async () => {
    const apiMock = mockApi({
      "/api/telegram-bot/status": {
        flag_enabled: true,
        token_configured: true,
        poller: { running: true, owner_id: "pid-1", outbound_pending: 0, last_error: null },
        last_poll_at: "2026-12-27 08:00:00",
        last_update_id: 42,
        last_error: null,
      },
      "/api/telegram-bot/users": {
        users: [
          {
            user_ref: "hash-abc",
            chat_id_masked: "***4321",
            role: "reviewer",
            display_label: "Control Room",
            lang: "en",
            subscribed: true,
            digest: false,
            blocked: false,
            muted_until: null,
            created_at: "2026-12-27",
          },
        ],
      },
      "/api/telegram-bot/reports": {
        reports: [
          {
            id: "rep-100",
            media_type: "photo",
            location_lat: 23.0225,
            location_lng: 72.5714,
            summary: "Traffic skid",
            status: "Unverified, user-submitted",
            created_at: "2026-12-27",
          },
        ],
      },
      "/api/telegram-bot/audit": {
        entries: [
          {
            id: 1,
            event: "review_confirmed",
            chat_id_masked: "***4321",
            actor_role: "reviewer",
            target_id: "inc-1",
            detail: "Confirmed via button",
            created_at: "2026-12-27",
          },
        ],
      },
      "/api/telegram-bot/test-message": { ok: true, message: "Test message sent." },
    });

    renderPage(<TelegramBot />, "/telegram-bot");
    expect(await screen.findByText("Two-Way Telegram Bot Status")).toBeInTheDocument();
    expect(screen.getByText("Running")).toBeInTheDocument();
    expect(screen.getByText("Token: SET")).toBeInTheDocument();
    expect(screen.getAllByText("***4321").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Unverified, user-submitted")).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /send test message/i }));
    await waitFor(() => {
      expect(apiMock.calls.some((c) => c.method === "POST" && c.path === "/api/telegram-bot/test-message")).toBe(true);
    });
  });
});
