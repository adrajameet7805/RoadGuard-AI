import { afterEach, describe, expect, it, vi } from "vitest";

describe("api URL helpers with and without VITE_API_BASE_URL", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("keeps relative paths locally when VITE_API_BASE_URL is empty", async () => {
    vi.stubEnv("VITE_API_BASE_URL", "");
    const mod = await import("./api");
    expect(mod.apiUrl("/api/health")).toBe("/api/health");
    expect(mod.mediaUrl("/media/snapshots/a.jpg")).toBe("/media/snapshots/a.jpg");
    expect(mod.mediaUrl(null)).toBeNull();
    expect(mod.wsUrl("/ws/jobs/1")).toMatch(/^ws:\/\/.+\/ws\/jobs\/1$/);
  });

  it("prefixes remote origin and upgrades wsUrl when VITE_API_BASE_URL is set", async () => {
    vi.stubEnv("VITE_API_BASE_URL", "https://my-space.hf.space///");
    const mod = await import("./api");
    expect(mod.apiUrl("/api/health")).toBe("https://my-space.hf.space/api/health");
    expect(mod.mediaUrl("/media/clips/x.mp4")).toBe("https://my-space.hf.space/media/clips/x.mp4");
    expect(mod.apiUrl("https://cdn.example.com/a.mp4")).toBe("https://cdn.example.com/a.mp4");
    expect(mod.wsUrl("/ws/jobs/healthcheck")).toBe("wss://my-space.hf.space/ws/jobs/healthcheck");
  });
});
