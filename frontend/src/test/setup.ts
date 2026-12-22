// Run every test in India Standard Time (UTC+5:30). In a UTC environment a "treated as
// local time" bug is invisible; at +5:30 it shows up immediately.
process.env.TZ = "Asia/Kolkata";

import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, vi } from "vitest";
import { cleanup } from "@testing-library/react";

// jsdom drives requestAnimationFrame with an internal timer created lazily. If that happens while
// vi.useFakeTimers() is active (framer-motion asks for frames), the timer belongs to the fake clock and
// never fires again afterwards, so later tests depended on test ORDER. This rAF uses the REAL setTimeout,
// captured here before anything can fake it, so fake clocks cannot stop it.
const realSetTimeout = globalThis.setTimeout.bind(globalThis);
const realClearTimeout = globalThis.clearTimeout.bind(globalThis);
const frames = new Map<number, ReturnType<typeof setTimeout>>();
let frameId = 0;
const installRaf = () => {
  window.requestAnimationFrame = (cb: FrameRequestCallback) => {
    const id = ++frameId;
    frames.set(id, realSetTimeout(() => { frames.delete(id); cb(performance.now()); }, 16));
    return id;
  };
  window.cancelAnimationFrame = (id: number) => { realClearTimeout(frames.get(id)); frames.delete(id); };
};
installRaf();

afterEach(() => {
  installRaf();
  cleanup();
  localStorage.clear();
  document.documentElement.className = "";
  document.body.style.overflow = "";
  vi.restoreAllMocks();
});

// jsdom has no matchMedia; tests choose the OS theme through window.__systemDark
declare global { interface Window { __systemDark: boolean } }
window.__systemDark = true;
window.matchMedia = (query: string) => {
  const listeners = new Set<(e: MediaQueryListEvent) => void>();
  return {
    get matches() { return query.includes("dark") ? window.__systemDark : false; },
    media: query, onchange: null,
    addEventListener: (_: string, cb: (e: MediaQueryListEvent) => void) => listeners.add(cb),
    removeEventListener: (_: string, cb: (e: MediaQueryListEvent) => void) => listeners.delete(cb),
    addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  } as unknown as MediaQueryList;
};


// ---- Canvas: a recording fake (jsdom has no canvas). Tests read window.__draw to see what was painted.
export interface DrawCall { op: string; args: unknown[]; style?: string }
declare global { interface Window { __draw: DrawCall[] } }
window.__draw = [];
const ctx = new Proxy({ fillStyle: "", strokeStyle: "", lineWidth: 1, font: "", textBaseline: "" } as Record<string, unknown>, {
  get(t, prop: string) {
    if (prop in t) return t[prop];
    if (prop === "measureText") return () => ({ width: 40 });
    return (...args: unknown[]) => { window.__draw.push({ op: prop, args, style: String(t.strokeStyle || t.fillStyle) }); };
  },
  set(t, prop: string, v) { t[prop] = v; return true; },
});
HTMLCanvasElement.prototype.getContext = (() => ctx) as unknown as typeof HTMLCanvasElement.prototype.getContext;
HTMLCanvasElement.prototype.toBlob = function (cb: BlobCallback) { cb(new Blob(["jpeg"], { type: "image/jpeg" })); };
Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get() { return this instanceof HTMLCanvasElement ? 800 : 0; } });
Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get() { return this instanceof HTMLCanvasElement ? 450 : 0; } });
window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
beforeEach(() => { window.__draw = []; });

// ---- <video>: jsdom does not play media. Minimal behaviour: a settable clock and play/pause events.
const clock = new WeakMap<HTMLMediaElement, { t: number; paused: boolean }>();
const state = (el: HTMLMediaElement) => { if (!clock.has(el)) clock.set(el, { t: 0, paused: true }); return clock.get(el)!; };
Object.defineProperty(HTMLMediaElement.prototype, "currentTime", { configurable: true, get() { return state(this).t; }, set(v) { state(this).t = v; } });
Object.defineProperty(HTMLMediaElement.prototype, "paused", { configurable: true, get() { return state(this).paused; } });
HTMLMediaElement.prototype.play = vi.fn(async function (this: HTMLMediaElement) { state(this).paused = false; this.dispatchEvent(new Event("play")); });
HTMLMediaElement.prototype.pause = vi.fn(function (this: HTMLMediaElement) { state(this).paused = true; this.dispatchEvent(new Event("pause")); });

// ---- WebSocket: tests drive it by hand.
export class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  static OPEN = 1; static CLOSED = 3; static CONNECTING = 0; static CLOSING = 2;
  readyState = 0; sent: unknown[] = []; url: string;
  onopen: (() => void) | null = null; onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null; onerror: (() => void) | null = null;
  constructor(url: string) { this.url = url; FakeWebSocket.instances.push(this); queueMicrotask(() => { this.readyState = 1; this.onopen?.(); }); }
  send(d: unknown) { this.sent.push(d); }
  close() { this.readyState = 3; this.onclose?.(); }
  emit(msg: object) { this.onmessage?.({ data: JSON.stringify(msg) }); }
  static get last() { return FakeWebSocket.instances[FakeWebSocket.instances.length - 1]; }
}
beforeEach(() => { FakeWebSocket.instances = []; vi.stubGlobal("WebSocket", FakeWebSocket); });
