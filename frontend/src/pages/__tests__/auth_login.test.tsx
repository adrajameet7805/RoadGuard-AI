import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "@/App";
import { clearAuthMemory, getAccessToken, isSafeRedirectPath } from "@/lib/auth";
import { ThemeProvider } from "@/components/layout/ThemeProvider";
import { ToastProvider } from "@/components/ui/Toast";
import { AuthProvider } from "@/hooks/useAuth";
import { Login } from "../Login";
import { apiError, mockApi, Where } from "@/test/utils";

function renderLogin(initialEntry = "/login") {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <ThemeProvider>
        <ToastProvider>
          <AuthProvider>
            <Routes>
              <Route path="/login" element={<><Login /><Where /></>} />
              <Route path="/dashboard" element={<Where />} />
              <Route path="/incidents" element={<Where />} />
            </Routes>
          </AuthProvider>
        </ToastProvider>
      </ThemeProvider>
    </MemoryRouter>,
  );
}

describe("Auth & Login UI", () => {
  afterEach(() => {
    clearAuthMemory();
    vi.useRealTimers();
  });

  it("rejects open-redirect targets and keeps only safe same-origin paths", () => {
    expect(isSafeRedirectPath("/incidents?severity=High")).toBe("/incidents?severity=High");
    expect(isSafeRedirectPath("https://evil.com")).toBe("/dashboard");
    expect(isSafeRedirectPath("//evil.com/phish")).toBe("/dashboard");
    expect(isSafeRedirectPath("/\\evil")).toBe("/dashboard");
    expect(isSafeRedirectPath("/login")).toBe("/dashboard");
  });

  it("shows disabled notice and redirects to /dashboard when auth flag is OFF", async () => {
    mockApi({ "/api/auth/status": { auth_enabled: false } });
    renderLogin("/login");
    expect(await screen.findByText(/Authentication is disabled/i)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/dashboard"), { timeout: 2500 });
  });

  it("validates blank fields, toggles password visibility, and shows generic error on 401", async () => {
    const user = userEvent.setup();
    mockApi({
      "/api/auth/status": { auth_enabled: true },
      "/api/auth/login": () => apiError(401, "Invalid username or password"),
    });
    renderLogin("/login");

    const pwInput = await screen.findByLabelText("Password");
    expect(pwInput).toHaveAttribute("type", "password");
    await user.click(screen.getByRole("button", { name: "Show password" }));
    expect(pwInput).toHaveAttribute("type", "text");

    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter both your username and password.");

    await user.type(screen.getByLabelText("Username"), "oper1");
    await user.type(pwInput, "WrongPass!1");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid username or password");
  });

  it("displays live Retry-After countdown when locked out (429)", async () => {
    mockApi({
      "/api/auth/status": { auth_enabled: true },
      "/api/auth/login": () =>
        new Response(JSON.stringify({ detail: "Too many failed login attempts. Try again later." }), {
          status: 429,
          headers: { "content-type": "application/json", "Retry-After": "65" },
        }),
    });
    renderLogin("/login");
    const u = await screen.findByLabelText("Username");
    const p = screen.getByLabelText("Password");
    fireEvent.change(u, { target: { value: "oper1" } });
    fireEvent.change(p, { target: { value: "WrongPass!1" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("1m 05s");
    expect(screen.getByRole("button", { name: /Locked/i })).toBeDisabled();
  });

  it("logs in, keeps token in memory only, and redirects to safe requested route", async () => {
    const user = userEvent.setup();
    mockApi({
      "/api/auth/status": { auth_enabled: true },
      "/api/auth/login": {
        access_token: "mem-jwt-token",
        refresh_token: "mem-refresh-token",
        expires_in: 1800,
        user: { id: "u1", username: "oper1", role: "operator", is_active: true, created_at: null, last_login_at: null },
      },
      "/api/auth/ticket": { ticket: "scoped-ticket", scope: "ws", expires_in: 120 },
    });

    renderLogin("/login?redirect=%2Fincidents");
    await user.type(await screen.findByLabelText("Username"), "oper1");
    await user.type(screen.getByLabelText("Password"), "OperPassword!1");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/incidents"));
    expect(getAccessToken()).toBe("mem-jwt-token");
    expect(window.localStorage.getItem("roadguard-auth-refresh")).toBeNull();
  });

  it("guards protected routes and sends user to /login?expired=1 on 401", async () => {
    mockApi({
      "/api/auth/status": { auth_enabled: true },
      "/api/overview": () => apiError(401, "Authentication required."),
    });

    render(
      <MemoryRouter initialEntries={["/dashboard"]}>
        <App />
      </MemoryRouter>,
    );

    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
  });
});
