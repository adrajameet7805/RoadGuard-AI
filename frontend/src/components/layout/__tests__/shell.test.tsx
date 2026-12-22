import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NAV_ITEMS } from "@/lib/nav";
import { SHORTCUTS } from "@/lib/shortcuts";
import { health, incident, mockApi, renderShell, useFakeClock } from "@/test/utils";

vi.mock("@/lib/sound", () => ({ playAlertSound: vi.fn() }));
import { playAlertSound } from "@/lib/sound";

const where = () => screen.getByTestId("where").textContent;
const html = () => document.documentElement;
beforeEach(() => { window.__systemDark = true; vi.mocked(playAlertSound).mockClear(); });
afterEach(() => vi.useRealTimers());

// ---------------------------------------------------------------- theme
describe("theme", () => {
  it("is dark by default and offers Light, Dark and System", async () => {
    mockApi(); renderShell();
    expect(html()).toHaveClass("dark");
    await userEvent.click(screen.getByRole("button", { name: /change theme/i }));
    const group = screen.getByRole("radiogroup", { name: "Theme" });
    expect(within(group).getAllByRole("radio").map((r) => r.textContent)).toEqual(["Light", "Dark", "System"]);
    expect(within(group).getByRole("radio", { name: "Dark" })).toBeChecked();
  });

  it("switching to Light repaints, persists locally and saves to the backend", async () => {
    const api = mockApi(); renderShell();
    await userEvent.click(screen.getByRole("button", { name: /change theme/i }));
    await userEvent.click(screen.getByRole("radio", { name: "Light" }));
    expect(html()).toHaveClass("light"); expect(html()).not.toHaveClass("dark");
    expect(html().style.colorScheme).toBe("light");
    expect(localStorage.getItem("roadguard-theme")).toBe("light");
    await waitFor(() => expect(api.calls.some((c) => c.method === "PUT" && c.path === "/api/config" && c.body === JSON.stringify({ theme: "light" }))).toBe(true));
  });

  it("System follows the operating system", async () => {
    window.__systemDark = false;
    mockApi(); renderShell();
    await userEvent.click(screen.getByRole("button", { name: /change theme/i }));
    await userEvent.click(screen.getByRole("radio", { name: "System" }));
    expect(html()).toHaveClass("light");
    expect(localStorage.getItem("roadguard-theme")).toBe("system");
  });

  it("restores the saved choice from localStorage on load", () => {
    localStorage.setItem("roadguard-theme", "light");
    mockApi({ "/api/config": { values: { theme: "light", notification_sound: false } } }); renderShell();
    expect(html()).toHaveClass("light");
  });

  it("a theme saved on the backend is applied on load", async () => {
    mockApi({ "/api/config": { values: { theme: "light", notification_sound: false } } }); renderShell();
    await waitFor(() => expect(html()).toHaveClass("light"));
  });

  it("but never overrides a choice the user already made this session (slow backend)", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const api = mockApi();
    api.set("/api/config", async (_u, init) => {
      if (init?.method === "PUT") return { values: {} };
      await gate;                                              // the saved value arrives LATE
      return { values: { theme: "light", notification_sound: false } };
    });
    renderShell();
    await userEvent.click(screen.getByRole("button", { name: /change theme/i }));
    await userEvent.click(screen.getByRole("radio", { name: "Dark" }));   // user chooses first
    release();
    await new Promise((r) => setTimeout(r, 50));
    expect(html()).toHaveClass("dark");                        // the late "light" did not win
  });
});

// ---------------------------------------------------------------- sidebar
describe("sidebar", () => {
  it("lists every page with the active one marked (aria-current)", () => {
    mockApi(); renderShell("/incidents");
    const side = screen.getByRole("navigation", { name: "Main navigation" });
    const system = screen.getByRole("navigation", { name: "System navigation" });
    const labels = [...within(side).getAllByRole("link"), ...within(system).getAllByRole("link")].map((l) => l.textContent!.replace(/\d+ waiting.*/, "").trim());
    expect(labels).toEqual(NAV_ITEMS.map((i) => i.label));
    expect(screen.getAllByRole("link", { current: "page" })[0]).toHaveTextContent("Incidents");
  });

  it("collapses to icons, keeps accessible names, and remembers the choice", async () => {
    mockApi(); renderShell("/dashboard");
    const aside = screen.getByRole("complementary", { name: "Sidebar" });
    expect(aside).toHaveClass("w-64");
    await userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(aside).toHaveClass("w-[72px]");
    const btn = screen.getByRole("button", { name: "Expand sidebar" });
    expect(btn).toHaveAttribute("aria-expanded", "false");
    expect(within(aside).getByRole("link", { name: /Incident Map/ })).toBeInTheDocument(); // name still available
    expect(localStorage.getItem("roadguard-sidebar-collapsed")).toBe("1");
    await userEvent.click(btn);
    expect(aside).toHaveClass("w-64");
    expect(localStorage.getItem("roadguard-sidebar-collapsed")).toBe("0");
  });

  it("starts collapsed when it was left collapsed", () => {
    localStorage.setItem("roadguard-sidebar-collapsed", "1");
    mockApi(); renderShell();
    expect(screen.getByRole("complementary", { name: "Sidebar" })).toHaveClass("w-[72px]");
  });

  it("shows how many incidents wait for review, for screen readers too", async () => {
    mockApi({ "/api/incidents": { items: [incident()], total: 7, page: 1, page_size: 8 } }); renderShell();
    const link = await screen.findByRole("link", { name: /Incidents 7 waiting for review/ });
    expect(link).toHaveTextContent("7");
  });
});

// ---------------------------------------------------------------- mobile drawer
describe("mobile navigation", () => {
  it("opens as a dialog, traps focus, closes with Esc and gives focus back", async () => {
    mockApi(); renderShell();
    const opener = screen.getByRole("button", { name: "Open navigation menu" });
    await userEvent.click(opener);
    const dialog = screen.getByRole("dialog", { name: "Navigation menu" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.body.style.overflow).toBe("hidden");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Navigation menu" })).toBeNull();
    expect(opener).toHaveFocus();
    expect(document.body.style.overflow).toBe("");
  });

  it("Tab cannot leave the open drawer", async () => {
    mockApi(); renderShell();
    await userEvent.click(screen.getByRole("button", { name: "Open navigation menu" }));
    const dialog = screen.getByRole("dialog", { name: "Navigation menu" });
    for (let i = 0; i < 20; i++) { await userEvent.tab(); expect(dialog.contains(document.activeElement)).toBe(true); }
    for (let i = 0; i < 20; i++) { await userEvent.tab({ shift: true }); expect(dialog.contains(document.activeElement)).toBe(true); }
  });

  it("navigates and closes when a link is chosen", async () => {
    mockApi(); renderShell();
    await userEvent.click(screen.getByRole("button", { name: "Open navigation menu" }));
    const dialog = screen.getByRole("dialog", { name: "Navigation menu" });
    await userEvent.click(within(dialog).getByRole("link", { name: "Analytics" }));
    expect(where()).toBe("/analytics");
    expect(screen.queryByRole("dialog", { name: "Navigation menu" })).toBeNull();
  });
});

// ---------------------------------------------------------------- breadcrumbs + skip link
it("shows Group > Page breadcrumbs and a skip link to the main content", () => {
  mockApi(); renderShell("/upload");
  const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
  expect(within(crumbs).getByText("Manage")).toBeInTheDocument();
  expect(within(crumbs).getByText("Upload & Analyze")).toHaveAttribute("aria-current", "page");
  expect(screen.getByRole("link", { name: "Skip to main content" })).toHaveAttribute("href", "#main");
  expect(document.getElementById("main")).toBeInTheDocument();
});

// ---------------------------------------------------------------- global search
describe("global search", () => {
  const hit = incident({ id: "inc999", short_label: "overlap + sudden stop", location_label: "CG Road" });

  it("opens with Ctrl+K, lists pages first, closes with Esc and restores focus", async () => {
    mockApi(); renderShell();
    const trigger = screen.getByRole("button", { name: /Search incidents, cameras and pages/ });
    trigger.focus();
    await userEvent.keyboard("{Control>}k{/Control}");
    const dialog = screen.getByRole("dialog", { name: "Search" });
    const options = within(dialog).getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual(expect.arrayContaining([expect.stringContaining("Overview"), expect.stringContaining("Help & Documentation")]));
    expect(screen.getByRole("combobox")).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Search" })).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it("filters pages instantly and navigates with the keyboard", async () => {
    mockApi(); renderShell();
    await userEvent.keyboard("{Control>}k{/Control}");
    await userEvent.type(screen.getByRole("combobox"), "map");
    expect(screen.getAllByRole("option")).toHaveLength(1);
    await userEvent.keyboard("{Enter}");
    expect(where()).toBe("/map");
    expect(screen.queryByRole("dialog", { name: "Search" })).toBeNull();
  });

  it("searches incidents on the server (debounced) and opens the detail drawer link", async () => {
    const api = mockApi();
    api.set("/api/incidents", (u) => u.searchParams.get("search") === "cg road"
      ? { items: [hit], total: 1, page: 1, page_size: 5 } : { items: [], total: 0, page: 1, page_size: 8 });
    renderShell();
    await userEvent.keyboard("{Control>}k{/Control}");
    await userEvent.type(screen.getByRole("combobox"), "cg road");
    const row = await screen.findByRole("option", { name: /overlap \+ sudden stop/ });
    expect(row).toHaveTextContent("CG Road");
    const searches = api.calls.filter((c) => c.search.includes("search="));
    expect(searches).toHaveLength(1);                         // debounced: one request, not one per keystroke
    await userEvent.keyboard("{Enter}");                      // the incident is the first (highlighted) option
    expect(where()).toBe("/incidents?open=inc999");
  });

  it("finds cameras by name", async () => {
    mockApi({ "/api/cameras": [{ id: "c1", name: "Ashram Road North", latitude: 23.03, longitude: 72.58, source_type: "webcam", notes: null, is_sample: false }] });
    renderShell();
    await userEvent.keyboard("{Control>}k{/Control}");
    await userEvent.type(screen.getByRole("combobox"), "ashram");
    const opt = await screen.findByRole("option", { name: /Ashram Road North/ });
    await userEvent.click(opt);
    expect(where()).toBe("/map?camera=c1");
  });

  it("labels sample data in results", async () => {
    const api = mockApi();
    api.set("/api/incidents", (u) => u.searchParams.has("search") ? { items: [incident({ is_sample: true })], total: 1, page: 1, page_size: 5 } : { items: [], total: 0, page: 1, page_size: 8 });
    renderShell();
    await userEvent.keyboard("{Control>}k{/Control}");
    await userEvent.type(screen.getByRole("combobox"), "high");
    expect(await screen.findByText("Sample data")).toBeInTheDocument();
  });

  it("explains an empty result and a failed search (with Retry)", async () => {
    const api = mockApi();
    renderShell();
    await userEvent.keyboard("{Control>}k{/Control}");
    await userEvent.type(screen.getByRole("combobox"), "zzzz");
    expect(await screen.findByText(/No results for “zzzz”/)).toBeInTheDocument();

    let fail = true;
    api.set("/api/incidents", (u) => u.searchParams.has("search") ? (fail ? new Error("boom") : { items: [incident()], total: 1, page: 1, page_size: 5 }) : { items: [], total: 0, page: 1, page_size: 8 });
    await userEvent.clear(screen.getByRole("combobox"));
    await userEvent.type(screen.getByRole("combobox"), "stop");
    expect(await screen.findByRole("alert")).toHaveTextContent(/Incident search failed/);
    fail = false;
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("option", { name: /overlap \+ speed drop/ })).toBeInTheDocument();
  });

  it("does not search the server for a single character", async () => {
    const api = mockApi(); renderShell();
    await userEvent.keyboard("{Control>}k{/Control}");
    await userEvent.type(screen.getByRole("combobox"), "a");
    await new Promise((r) => setTimeout(r, 350));
    expect(api.calls.some((c) => c.search.includes("search="))).toBe(false);
    expect(screen.getByText(/at least 2 characters/)).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------- notifications
describe("notifications", () => {
  it("shows the unread count and the waiting incidents, and 'Mark all read' clears it", async () => {
    mockApi({ "/api/incidents": { items: [incident({ id: "a1" }), incident({ id: "a2", severity: "Low", short_label: "speed drop + sharp turn", is_sample: true })], total: 2, page: 1, page_size: 8 } });
    localStorage.setItem("roadguard-notifications-seen", "1");     // long ago: both are unread
    renderShell();
    const bell = await screen.findByRole("button", { name: /Notifications, 2 new\. 2 waiting for review/ });
    await userEvent.click(bell);
    const panel = screen.getByRole("dialog", { name: "Notifications" });
    expect(within(panel).getAllByRole("link", { name: /overlap|speed drop/ })).toHaveLength(2);
    expect(within(panel).getByText(/Sample data · Ashram Road/)).toBeInTheDocument();
    expect(within(panel).getByRole("link", { name: /overlap \+ speed drop \+ sudden stop/ })).toHaveAttribute("href", "/incidents?open=a1");
    await userEvent.click(within(panel).getByRole("button", { name: "Mark all read" }));
    expect(screen.getByRole("button", { name: /Notifications\. 2 waiting for review/ })).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "Mark all read" })).toBeDisabled();
  });

  it("empty state", async () => {
    mockApi(); renderShell();
    await userEvent.click(await screen.findByRole("button", { name: /Notifications/ }));
    expect(await screen.findByText("Nothing is waiting for review.")).toBeInTheDocument();
  });

  it("error state with a working retry", async () => {
    const api = mockApi({ "/api/incidents": () => new Error("db down") });
    renderShell();
    await userEvent.click(await screen.findByRole("button", { name: /Notifications/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load incidents.");
    api.set("/api/incidents", () => ({ items: [incident()], total: 1, page: 1, page_size: 8 }));
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("link", { name: /overlap/ })).toBeInTheDocument();
  });

  it("Esc closes the panel and returns focus to the bell", async () => {
    mockApi(); renderShell();
    const bell = await screen.findByRole("button", { name: /Notifications/ });
    await userEvent.click(bell);
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Notifications" })).toBeNull();
    expect(bell).toHaveFocus();
  });

  it("a NEW incident raises a toast and a sound; existing ones never do; sound can be turned off", async () => {
    useFakeClock();
    const api = mockApi({ "/api/config": { values: { theme: "dark", notification_sound: true } } });
    api.set("/api/incidents", () => ({ items: [incident({ id: "old1" })], total: 1, page: 1, page_size: 8 }));
    renderShell();
    await screen.findByRole("button", { name: /Notifications/ });
    expect(screen.queryByText(/severity incident detected/)).toBeNull();     // first load: silent
    expect(playAlertSound).not.toHaveBeenCalled();

    api.set("/api/incidents", () => ({ items: [incident({ id: "new1", is_sample: true, short_label: "overlap + sudden stop" }), incident({ id: "old1" })], total: 2, page: 1, page_size: 8 }));
    await act(async () => { await vi.advanceTimersByTimeAsync(10_500); });
    const toast = await screen.findByText("High severity incident detected");
    expect(toast.closest('[role="status"]')).toHaveTextContent("Sample data · overlap + sudden stop");
    expect(playAlertSound).toHaveBeenCalledTimes(1);

    await act(async () => { await vi.advanceTimersByTimeAsync(10_500); });  // same data again: no second alert
    expect(playAlertSound).toHaveBeenCalledTimes(1);
  });

  it("stays silent when the notification sound setting is off", async () => {
    useFakeClock();
    const api = mockApi();   // notification_sound: false
    api.set("/api/incidents", () => ({ items: [], total: 0, page: 1, page_size: 8 }));
    renderShell();
    await screen.findByRole("button", { name: /Notifications/ });
    api.set("/api/incidents", () => ({ items: [incident({ id: "n2" })], total: 1, page: 1, page_size: 8 }));
    await act(async () => { await vi.advanceTimersByTimeAsync(10_500); });
    expect(await screen.findByText("High severity incident detected")).toBeInTheDocument();
    expect(playAlertSound).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------- health
describe("system health", () => {
  it("shows Operational when everything is fine and lists every check", async () => {
    mockApi(); renderShell();
    const btn = await screen.findByRole("button", { name: /System health: Operational/ });
    await userEvent.click(btn);
    const panel = screen.getByRole("dialog", { name: "System health" });
    for (const label of ["Backend", "Database", "Detection model", "Video processing", "Processing FPS", "CPU", "Disk space", "Clip playback", "Telegram alerts"])
      expect(within(panel).getByText(label, { exact: false })).toBeInTheDocument();
  });

  it("says 'Not available' and why, instead of inventing FPS", async () => {
    mockApi(); renderShell();
    await userEvent.click(await screen.findByRole("button", { name: /System health/ }));
    expect(screen.getByText(/no video has been processed since the server started/)).toBeInTheDocument();
  });

  it("shows Degraded while the model is still loading", async () => {
    mockApi({ "/api/system/health": health({ model: { loaded: false, error: null, name: null } }) }); renderShell();
    await userEvent.click(await screen.findByRole("button", { name: /System health: Degraded/ }));
    expect(screen.getByText(/Still loading/)).toBeInTheDocument();
  });

  it("shows Offline when the backend cannot be reached", async () => {
    mockApi({ "/api/system/health": () => new Error("down") }); renderShell();
    await userEvent.click(await screen.findByRole("button", { name: /System health: Offline/ }));
    expect(screen.getByText(/Is the API running on port 8000/)).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------- profile + shortcuts
describe("keyboard shortcuts and profile menu", () => {
  it("the dialog lists exactly the shortcuts that exist", async () => {
    mockApi(); renderShell();
    await userEvent.keyboard("?");
    const dialog = screen.getByRole("dialog", { name: "Keyboard shortcuts" });
    expect(within(dialog).getAllByRole("term")).toHaveLength(SHORTCUTS.length);
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Keyboard shortcuts" })).toBeNull();
  });

  it.each(NAV_ITEMS.map((i) => [i.label, i.key, i.to]))("G then %s-key goes to %s", async (_label, key, to) => {
    mockApi(); renderShell("/incidents");
    await userEvent.keyboard(`g${key}`);
    expect(where()).toBe(to);
  });

  it("'[' toggles the sidebar", async () => {
    mockApi(); renderShell();
    const aside = screen.getByRole("complementary", { name: "Sidebar" });
    await userEvent.keyboard("[[");
    expect(aside).toHaveClass("w-[72px]");
    await userEvent.keyboard("[[");
    expect(aside).toHaveClass("w-64");
  });

  it("plain-key shortcuts are ignored while typing in a field", async () => {
    mockApi(); renderShell("/incidents");
    await userEvent.keyboard("{Control>}k{/Control}");
    await userEvent.type(screen.getByRole("combobox"), "go?[[");
    expect(where()).toBe("/incidents");
    expect(screen.queryByRole("dialog", { name: "Keyboard shortcuts" })).toBeNull();
    expect(screen.getByRole("complementary", { name: "Sidebar" })).toHaveClass("w-64");
  });

  it("the profile menu is honest that there is no account, and opens the shortcuts", async () => {
    mockApi(); renderShell();
    await userEvent.click(screen.getByRole("button", { name: "Profile menu" }));
    const menu = screen.getByRole("dialog", { name: "Profile" });
    expect(within(menu).getByText(/There is no sign-in/)).toBeInTheDocument();
    expect(within(menu).getByRole("link", { name: /Settings/ })).toHaveAttribute("href", "/settings");
    await userEvent.click(within(menu).getByRole("button", { name: /Keyboard shortcuts/ }));
    expect(screen.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeInTheDocument();
  });
});
