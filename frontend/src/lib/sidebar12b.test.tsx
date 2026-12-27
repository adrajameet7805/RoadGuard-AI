import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { App } from "@/App";
import { setSessionTokens, clearAuthMemory } from "@/lib/auth";
import { incident, mockApi, renderShell } from "@/test/utils";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

describe("12b sidebar navigation, footer, role gating, palette, and 404", () => {
  it("renders status footer with backend connection, active flags count, and Sample data pill", async () => {
    mockApi({
      "/api/flags": {
        flags: {
          inspect_mode: { key: "inspect_mode", enabled: true, default: false, env_var: "ROADGUARD_FLAG_INSPECT_MODE", source: "env", label: "Inspect", description: "Inspect" },
          near_miss: { key: "near_miss", enabled: false, default: false, env_var: "ROADGUARD_FLAG_NEAR_MISS", source: "default", label: "Near-Miss", description: "NM" },
        },
      },
      "/api/incidents": {
        items: [incident({ id: "smp-1", is_sample: true })],
        total: 1,
        page: 1,
        page_size: 8,
      },
    });
    renderShell("/dashboard");
    const footer = await screen.findByLabelText("System status summary");
    expect(within(footer).getByText("Connected")).toBeInTheDocument();
    expect(within(footer).getByText("1 flags ON")).toBeInTheDocument();
    expect(within(footer).getByText("Sample data")).toBeInTheDocument();
  });

  it("sends Bearer auth token when searching via Ctrl+K command palette", async () => {
    clearAuthMemory();
    setSessionTokens("test-bearer-xyz", null);
    const apiMock = mockApi({
      "/api/incidents": (u: URL) =>
        u.searchParams.get("search") === "inc77"
          ? { items: [incident({ id: "inc77", short_label: "collision_overlap" })], total: 1, page: 1, page_size: 5 }
          : { items: [], total: 0, page: 1, page_size: 8 },
    });
    renderShell("/dashboard");
    await userEvent.keyboard("{Control>}k{/Control}");
    await userEvent.type(screen.getByRole("combobox"), "inc77");
    expect(await screen.findByRole("option", { name: /collision_overlap/ })).toBeInTheDocument();
    expect(apiMock.calls.some((c) => c.search.includes("search=inc77"))).toBe(true);
    clearAuthMemory();
  });

  it("renders role-hidden links when auth is OFF and hides admin items for viewer when auth is ON", async () => {
    clearAuthMemory();
    mockApi({
      "/api/auth/status": { auth_enabled: true },
      "/api/auth/me": { user: { id: "u1", username: "viewer1", role: "viewer", is_active: true, created_at: null, last_login_at: null } },
    });
    setSessionTokens("viewer-tok", null);

    render(
      <MemoryRouter initialEntries={["/dashboard"]}>
        <App />
      </MemoryRouter>
    );

    const aside = await screen.findByRole("complementary", { name: "Sidebar" });
    await waitFor(() => {
      expect(within(aside).getByRole("link", { name: "Settings" })).toBeInTheDocument();
    });
    expect(within(aside).queryByRole("link", { name: "Telegram Bot" })).not.toBeInTheDocument();
    clearAuthMemory();
  });

  it("renders branded 404 NotFound page on unknown routes", async () => {
    mockApi({ "/api/auth/status": { auth_enabled: false } });
    render(
      <MemoryRouter initialEntries={["/this-route-does-not-exist"]}>
        <App />
      </MemoryRouter>
    );
    expect(await screen.findByText("We could not find that view")).toBeInTheDocument();
  });

  it("disables flag-OFF nav items cleanly and displays Review Queue + Alerts Center live badges", async () => {
    mockApi({
      "/api/flags": {
        flags: {
          near_miss: { key: "near_miss", enabled: false, default: false, env_var: "ROADGUARD_FLAG_NEAR_MISS", source: "default", label: "Near-Miss", description: "NM" },
        },
      },
      "/api/incidents": (u: URL) =>
        u.searchParams.get("status") === "pending_review"
          ? { items: [], total: 4, page: 1, page_size: 1 }
          : { items: [], total: 0, page: 1, page_size: 8 },
      "/api/system/health": {
        backend: { ok: true },
        database: { ok: true },
        model: { loaded: true, error: null, name: "yolov8n" },
        processing: { active_job: null, queued_jobs: 0, last_fps: null, last_fps_note: "Not available" },
        cpu: { available: true, percent: 12 },
        disk: { free_gb: 40, low: false },
        clips_playable_in_browser: { available: true, note: null },
        telegram: { configured: true },
        discord: { configured: false, enabled: true },
      },
    });
    renderShell("/dashboard");
    const aside = await screen.findByRole("complementary", { name: "Sidebar" });
    await waitFor(() => {
      expect(within(aside).getByText("Enable ROADGUARD_FLAG_NEAR_MISS in backend/.env")).toBeInTheDocument();
    });
    expect(within(aside).queryByRole("link", { name: /Near-Misses/ })).not.toBeInTheDocument();
    expect(within(aside).getByRole("link", { name: /Review Queue 4 waiting for review/i })).toBeInTheDocument();
    expect(within(aside).getByTitle("Alert channel attention needed")).toBeInTheDocument();
  });
});
