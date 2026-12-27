import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import {
  clearAuthMemory,
  getAccessToken,
  getRefreshToken,
  setAuthEnabledFlag,
  setSessionTokens,
} from "@/lib/auth";

describe("BUG-03: Automatic access token refresh on 401", () => {
  afterEach(() => {
    clearAuthMemory();
    setAuthEnabledFlag(false);
    vi.unstubAllGlobals();
  });

  it("refreshes expired access token once and replays the failing request", async () => {
    setAuthEnabledFlag(true);
    setSessionTokens("expired-access", "valid-refresh", true);

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/auth/refresh")) {
        return new Response(
          JSON.stringify({ access_token: "fresh-access", refresh_token: "fresh-refresh" }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.endsWith("/api/incidents")) {
        const authHdr = (init?.headers as Record<string, string> | undefined)?.Authorization;
        if (authHdr === "Bearer expired-access") {
          return new Response(JSON.stringify({ detail: "expired" }), {
            status: 401,
            headers: { "content-type": "application/json" },
          });
        }
        if (authHdr === "Bearer fresh-access") {
          return new Response(JSON.stringify({ items: [], total: 0 }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
      }
      return new Response("not found", { status: 404 });
    });

    vi.stubGlobal("fetch", fetchMock);
    const data = await api.get<{ items: unknown[]; total: number }>("/api/incidents");
    expect(data.total).toBe(0);
    expect(getAccessToken()).toBe("fresh-access");
    expect(getRefreshToken()).toBe("fresh-refresh");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
