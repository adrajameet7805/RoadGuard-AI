import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LivePlayer } from "../LivePlayer";
import { AlertCard } from "../AlertCard";
import { fromIncident } from "@/lib/alerts";
import type { TrackFrame } from "@/lib/live";
import { ThemeProvider } from "@/components/layout/ThemeProvider";
import { incident, mockApi, setChartColors, useFakeClock } from "@/test/utils";

const frames: TrackFrame[] = [
  { t: 0.4, f: 12, w: 640, h: 360, k: [[7, "car", 0.9, 100, 100, 160, 130, 0], [3, "truck", null, 300, 50, 380, 90, 1]] },
  { t: 0.5, f: 15, w: 640, h: 360, k: [[7, "car", 0.9, 100, 100, 160, 130, 0], [3, "truck", null, 300, 50, 380, 90, 1]] },
];
const strokes = () => window.__draw.filter((d) => d.op === "strokeRect");
const texts = () => window.__draw.filter((d) => d.op === "fillText").map((d) => d.args[0]);

function setup(props: Partial<React.ComponentProps<typeof LivePlayer>> = {}) {
  mockApi(); setChartColors();
  const ensure = vi.fn();
  const utils = render(<ThemeProvider><LivePlayer src="/api/uploads/j/video" frames={frames} ensure={ensure} {...props} /></ThemeProvider>);
  const video = utils.container.querySelector("video")!;
  const group = screen.getByRole("group", { name: /Video player/ });
  return { ...utils, video, group, ensure };
}
const setDuration = (v: HTMLVideoElement, d: number) => { Object.defineProperty(v, "duration", { configurable: true, value: d }); fireEvent.loadedMetadata(v); };

describe("boxes are drawn in step with the video clock", () => {
  it("maps analysis-frame pixels onto the letterboxed canvas, red for flagged and green for normal", async () => {
    const { video } = setup();
    video.currentTime = 0.4;
    await waitFor(() => expect(strokes().length).toBe(2));
    // canvas 800x450 showing a 640x360 picture: scale 1.25, no bars
    const [car, truck] = strokes();
    expect(car.args).toEqual([125, 125, 75, 37.5]);
    expect(truck.args).toEqual([375, 62.5, 100, 50]);
    expect(car.style).toBe("rgb(16, 185, 129)");          // green = normal
    expect(truck.style).toBe("rgb(239, 68, 68)");          // red = flagged
  });

  it("labels show the track id, class and confidence; a missing confidence is omitted, never invented", async () => {
    const { video } = setup();
    video.currentTime = 0.4;
    await waitFor(() => expect(texts().length).toBe(2));
    expect(texts()).toEqual(["#7 car 90%", "#3 truck"]);
  });

  it("draws NOTHING when the nearest analysed frame is stale (e.g. after seeking beyond the loaded boxes)", async () => {
    const { video } = setup();
    video.currentTime = 12;
    await new Promise((r) => setTimeout(r, 60));
    expect(strokes()).toHaveLength(0);
  });

  it("the Boxes toggle hides the overlay", async () => {
    const { video } = setup();
    video.currentTime = 0.4;
    await waitFor(() => expect(strokes().length).toBe(2));
    const btn = screen.getByRole("button", { name: "Boxes" });
    expect(btn).toHaveAttribute("aria-pressed", "true");
    window.__draw = [];
    await userEvent.click(btn);
    expect(btn).toHaveAttribute("aria-pressed", "false");
    await new Promise((r) => setTimeout(r, 60));
    expect(strokes()).toHaveLength(0);
  });

  it("asks for the boxes of the current window as playback moves", async () => {
    const { video, ensure } = setup();
    video.currentTime = 45;
    await waitFor(() => expect(ensure).toHaveBeenCalledWith(45), { timeout: 2000 });
  });
});

describe("controls and keyboard", () => {
  it("Space plays and pauses, arrows skip 5 s (only when the player itself has focus)", async () => {
    const { group, video } = setup();
    group.focus();
    await userEvent.keyboard(" ");
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Pause" })).toBeInTheDocument();
    await userEvent.keyboard(" ");
    expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled();
    video.currentTime = 10;
    await userEvent.keyboard("{ArrowRight}");
    expect(video.currentTime).toBe(15);
    await userEvent.keyboard("{ArrowLeft}{ArrowLeft}");
    expect(video.currentTime).toBe(5);
    await userEvent.keyboard("{ArrowLeft}{ArrowLeft}");
    expect(video.currentTime).toBe(0);                       // never below zero
  });

  it("a keyboard shortcut does not hijack a focused button or the seek slider", async () => {
    const { video } = setup();
    setDuration(video, 24);
    video.currentTime = 10;
    screen.getByRole("slider", { name: "Seek" }).focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(video.currentTime).toBe(10);                     // the container's handler ignored it
  });

  it("the seek slider moves the video and reads out a time, not a raw number", async () => {
    const { video } = setup();
    setDuration(video, 24);
    const slider = screen.getByRole("slider", { name: "Seek" });
    fireEvent.change(slider, { target: { value: "12.5" } });
    expect(video.currentTime).toBe(12.5);
    expect(slider).toHaveAttribute("aria-valuetext", "0:12 of 0:24");
  });

  it("incident markers are buttons that jump just before the incident", async () => {
    const onMarkerClick = vi.fn();
    const { video } = setup({ markers: [{ id: "i1", t: 6.7, severity: "High", label: "overlap" }], onMarkerClick });
    setDuration(video, 24);
    const m = screen.getByRole("button", { name: "Jump to High severity incident at 0:06: overlap" });
    await userEvent.click(m);
    expect(video.currentTime).toBeCloseTo(5.7, 5);
    expect(onMarkerClick).toHaveBeenCalledWith("i1");
  });

  it("playback speed changes the video's rate", async () => {
    const { video } = setup();
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Playback speed" }), "2");
    expect(video.playbackRate).toBe(2);
  });

  it("full screen is disabled with a reason when the browser lacks it, and works when it has it", async () => {
    const { group, unmount } = setup();
    expect(screen.getByRole("button", { name: "Full screen" })).toBeDisabled();
    unmount();
    Object.defineProperty(document, "fullscreenEnabled", { configurable: true, value: true });
    const req = vi.fn().mockResolvedValue(undefined);
    HTMLElement.prototype.requestFullscreen = req;
    const second = setup();
    await userEvent.click(screen.getByRole("button", { name: "Full screen" }));
    expect(req).toHaveBeenCalled();
    expect(second.group).toBeInTheDocument();
    Object.defineProperty(document, "fullscreenEnabled", { configurable: true, value: undefined });
  });

  it("shows a loading state, then explains a video the browser cannot play", () => {
    const { video } = setup();
    expect(screen.getByRole("status")).toHaveTextContent("Loading video");
    fireEvent.error(video);
    expect(screen.getByRole("alert")).toHaveTextContent("This browser cannot play this video.");
  });
});

// ---------------------------------------------------------------- alert card
describe("AlertCard", () => {
  beforeEach(() => useFakeClock());
  afterEach(() => vi.useRealTimers());

  const base = fromIncident(incident({ id: "i9", plain_explanation: "The system flagged 2 cars. Their outlines overlapped.", snapshot_url: "/media/snapshots/i9.jpg",
    onset_timestamp_seconds: 6.7, triggered_rules: ["collision_overlap", "stopped_after_high_speed"], confidence: 95 }));
  const props = (o: Partial<React.ComponentProps<typeof AlertCard>> = {}) => ({
    alert: base, status: "pending_review" as const, deadline: null, windowSeconds: 10, busy: false, error: null,
    onConfirm: vi.fn(), onFalseAlarm: vi.fn(), ...o });

  it("shows severity, time in video, score, the rules and the plain-language reason", () => {
    render(<AlertCard {...props()} />);
    expect(screen.getByText("Possible accident")).toBeInTheDocument();
    expect(screen.getAllByText("High").length).toBeGreaterThan(0);
    expect(screen.getByText("0:06")).toBeInTheDocument();
    expect(screen.getByText("95%")).toBeInTheDocument();
    expect(within(screen.getByLabelText("Rules that fired")).getAllByRole("listitem").map((l) => l.textContent)).toEqual(["Overlap", "Sudden stop"]);
    expect(screen.getByText(/Their outlines overlapped/)).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /Evidence snapshot/ })).toHaveAttribute("src", "/media/snapshots/i9.jpg");
  });

  it("shows a countdown driven by the clock, and says what happens when it ends", () => {
    render(<AlertCard {...props({ deadline: Date.now() + 10_000 })} />);
    expect(screen.getByText("10 s left")).toBeInTheDocument();
    expect(screen.getByText(/never confirmed automatically/)).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(4000); });
    expect(screen.getByText("6 s left")).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(7000); });
    expect(screen.queryByText(/s left/)).toBeNull();               // ended; the expiry itself is done by useReview
  });

  it("no countdown when there is no deadline (reviewing an older incident)", () => {
    render(<AlertCard {...props()} />);
    expect(screen.queryByText(/s left/)).toBeNull();
  });

  it("the unverified state is explained and the decision buttons remain", () => {
    render(<AlertCard {...props({ status: "unverified" })} />);
    expect(screen.getByText(/Nobody decided in time/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Confirm accident/ })).toBeEnabled();
    expect(screen.getByRole("button", { name: /Mark as false alarm/ })).toBeEnabled();
  });

  it("Confirm and False alarm call their handlers; a decided incident shows the decision instead of buttons", async () => {
    const p = props();
    const { rerender } = render(<AlertCard {...p} />);
    await userEvent.click(screen.getByRole("button", { name: /Confirm accident/ }));
    await userEvent.click(screen.getByRole("button", { name: /Mark as false alarm/ }));
    expect(p.onConfirm).toHaveBeenCalledTimes(1); expect(p.onFalseAlarm).toHaveBeenCalledTimes(1);
    rerender(<AlertCard {...props({ status: "confirmed" })} />);
    expect(screen.queryByRole("button", { name: /Confirm accident/ })).toBeNull();
    expect(screen.getByText(/confirmed as a real accident/)).toBeInTheDocument();
  });

  it("a decided incident never shows a countdown, even with a leftover deadline", () => {
    render(<AlertCard {...props({ status: "confirmed", deadline: Date.now() + 5000 })} />);
    expect(screen.queryByText(/s left/)).toBeNull();
  });

  it("disables the buttons while saving and shows a save error", () => {
    render(<AlertCard {...props({ busy: true, error: "Your decision could not be saved: boom." })} />);
    expect(screen.getByRole("button", { name: /Confirm accident/ })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("could not be saved");
  });

  it("flags sample data, and is honest when an old incident has no stored explanation or snapshot", () => {
    render(<AlertCard {...props({ alert: { ...base, isSample: true, explanation: null, snapshotUrl: null } })} />);
    expect(screen.getByText("Sample data")).toBeInTheDocument();
    expect(screen.getByText(/created before explanations were added/)).toBeInTheDocument();
    expect(screen.getByText("Snapshot not available.")).toBeInTheDocument();
  });

  it("announces the review window once, not every second", () => {
    render(<AlertCard {...props({ deadline: Date.now() + 10_000 })} />);
    const live = screen.getByRole("status", { hidden: true });
    expect(live).toHaveTextContent("New High severity incident. 10 seconds to review.");
    act(() => { vi.advanceTimersByTime(3000); });
    expect(live).toHaveTextContent("New High severity incident. 10 seconds to review.");
  });
});

import { within } from "@testing-library/react";
