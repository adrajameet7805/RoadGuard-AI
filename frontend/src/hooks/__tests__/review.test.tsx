import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useReview } from "../useReview";
import { apiError, incident, json, mockApi, useFakeClock } from "@/test/utils";
import { fromIncident } from "@/lib/alerts";

const calls = (api: ReturnType<typeof mockApi>, method: string, path: string) => api.calls.filter((c) => c.method === method && c.path === path);

describe("useReview: review windows and decisions", () => {
  beforeEach(() => useFakeClock());
  afterEach(() => vi.useRealTimers());

  it("expires each armed incident exactly once, at its own deadline, and never confirms", async () => {
    const api = mockApi({ "/api/incidents/a/expire": json({}), "/api/incidents/b/expire": json({}) });
    const { result } = renderHook(() => useReview());
    const now = Date.now();
    act(() => { result.current.arm("a", now + 3000); result.current.arm("b", now + 8000); });
    await act(async () => { await vi.advanceTimersByTimeAsync(3500); });
    expect(calls(api, "POST", "/api/incidents/a/expire")).toHaveLength(1);
    expect(calls(api, "POST", "/api/incidents/b/expire")).toHaveLength(0);                 // not yet
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(calls(api, "POST", "/api/incidents/b/expire")).toHaveLength(1);
    expect(calls(api, "POST", "/api/incidents/a/expire")).toHaveLength(1);                 // not again
    expect(api.calls.some((c) => c.method === "PATCH")).toBe(false);
    const a = fromIncident(incident({ id: "a" }));
    expect(result.current.statusOf(a)).toBe("unverified");
    expect(result.current.deadlines).toEqual({});
  });

  it("arming the same incident twice does not restart or duplicate its window", async () => {
    const api = mockApi({ "/api/incidents/a/expire": json({}) });
    const { result } = renderHook(() => useReview());
    const now = Date.now();
    act(() => { result.current.arm("a", now + 2000); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    act(() => { result.current.arm("a", Date.now() + 60_000); });                          // ignored
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(calls(api, "POST", "/api/incidents/a/expire")).toHaveLength(1);
  });

  it("a decision stops the window: no expiry afterwards", async () => {
    const api = mockApi({ "/api/incidents/a/status": json({}), "/api/incidents/a/expire": json({}) });
    const { result } = renderHook(() => useReview());
    act(() => { result.current.arm("a", Date.now() + 5000); });
    await act(async () => { await result.current.decide("a", "false_alarm"); });
    await act(async () => { await vi.advanceTimersByTimeAsync(9000); });
    expect(calls(api, "PATCH", "/api/incidents/a/status")[0].body).toBe(JSON.stringify({ status: "false_alarm" }));
    expect(calls(api, "POST", "/api/incidents/a/expire")).toHaveLength(0);
    expect(result.current.statusOf(fromIncident(incident({ id: "a" })))).toBe("false_alarm");
  });

  it("if the server says a human already decided (409), the real status is shown", async () => {
    mockApi({ "/api/incidents/a/expire": apiError(409, "already confirmed"), "/api/incidents/a": incident({ id: "a", status: "confirmed" }) });
    const { result } = renderHook(() => useReview());
    act(() => { result.current.arm("a", Date.now() + 1000); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
    await waitFor(() => expect(result.current.statusOf(fromIncident(incident({ id: "a" })))).toBe("confirmed"));
  });

  it("a failed save is reported per incident and does not change its status", async () => {
    mockApi({ "/api/incidents/a/status": apiError(500, "boom") });
    const { result } = renderHook(() => useReview());
    let ok = true;
    await act(async () => { ok = await result.current.decide("a", "confirmed"); });
    expect(ok).toBe(false);
    expect(result.current.errors.a).toMatch(/could not be saved/);
    expect(result.current.statusOf(fromIncident(incident({ id: "a", status: "pending_review" })))).toBe("pending_review");
  });
});
