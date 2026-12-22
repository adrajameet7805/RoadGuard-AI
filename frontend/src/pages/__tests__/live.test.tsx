import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveMonitoring } from "../LiveMonitoring";
import { FakeWebSocket } from "@/test/setup";
import { apiError, incident, incidentMsg, json, mockApi, progressMsg, renderPage, setChartColors, uploadView, ApiMock, useFakeClock } from "@/test/utils";

const where = () => screen.getByTestId("where").textContent;
const ws = () => FakeWebSocket.last;
const send = async (msg: object) => { await act(async () => { ws().emit(msg); }); };
const callsTo = (api: ApiMock, method: string, path: string) => api.calls.filter((c) => c.method === method && c.path === path);

function live(extra: Record<string, unknown> = {}) {
  setChartColors();
  const api = mockApi({
    "/api/uploads/job1": uploadView(),
    "/api/config": { values: { theme: "dark", notification_sound: false, false_alarm_countdown_seconds: 10 }, specs: [] },
    "/api/incidents": { items: [], total: 0, page: 1, page_size: 100 },
    "/api/uploads/job1/tracks": { upload_id: "job1", status: "completed", simulated: false, frames: [], next_start: null },
    ...extra,
  });
  renderPage(<LiveMonitoring />, "/live?job=job1");
  return api;
}

describe("a video that is being analysed", () => {
  it("shows REAL progress: percent, counters, FPS, stages and the server's live preview", async () => {
    live();
    await screen.findByText("crash.mp4 · Ashram Road");
    await send(progressMsg());
    const bar = await screen.findByRole("progressbar", { name: "Analysis progress" });
    expect(bar).toHaveAttribute("aria-valuenow", "42");
    expect(screen.getByText("84 / 200")).toBeInTheDocument();           // frames read / total
    expect(screen.getAllByText("11.5 FPS").length).toBeGreaterThan(0);                // progress panel + preview footer
    expect(screen.getByText("Frame extraction").closest("li")).toHaveTextContent("in progress");
    expect(screen.getByText("Report generation").closest("li")).toHaveTextContent("waiting");
    await send({ type: "frame", frame_index: 10, frame_b64: "QUJD" });
    expect(screen.getByRole("img", { name: /Live preview/ })).toHaveAttribute("src", "data:image/jpeg;base64,QUJD");
  });

  it("says 'Not available' instead of inventing a percentage or FPS when the backend cannot know them", async () => {
    live();
    await screen.findByText("crash.mp4 · Ashram Road");
    await send(progressMsg({ percent: null, fps: null, fps_avg: null, eta_seconds: null, frames_total: null }));
    expect(await screen.findByText(/Not available \(the video does not report its length\)/)).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).not.toHaveAttribute("aria-valuenow");
    expect(screen.getAllByText("Not available").length).toBeGreaterThanOrEqual(3);
  });

  it("lists the tracked objects live: id, class, and confidence (or 'Not available')", async () => {
    live();
    await screen.findByText("crash.mp4 · Ashram Road");
    await send({ type: "detections", frame_index: 4, timestamp: 0.13, width: 640, height: 360, tracks: [
      { id: 2, class: "car", confidence: 0.91, box: [1, 2, 3, 4], flagged: false }, { id: 5, class: "truck", confidence: null, box: [1, 2, 3, 4], flagged: true }] });
    const table = await screen.findByRole("table", { name: /Objects tracked/ });
    const rows = within(table).getAllByRole("row").slice(1).map((r) => r.textContent);
    expect(rows).toEqual(["#5truckNot availableFlagged", "#2car91%Tracking"]);      // flagged first
  });

  it("an incident raised live appears with severity, rules, the reason and a countdown", async () => {
    live();
    await screen.findByText("crash.mp4 · Ashram Road");
    await send(incidentMsg());
    const card = await screen.findByRole("region", { name: "Incident alert" });
    expect(within(card).getAllByText("High").length).toBeGreaterThan(0);
    expect(within(card).getByLabelText("Rules that fired")).toHaveTextContent("OverlapSpeed dropSudden stop");
    expect(within(card).getByText(/Their outlines overlapped/)).toBeInTheDocument();
    expect(within(card).getByRole("img", { name: /Evidence snapshot/ })).toHaveAttribute("src", "/media/snapshots/i1.jpg");
    expect(within(card).getByText(/\d+ s left/)).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Event timeline" })).toHaveTextContent("overlap + speed drop + sudden stop");
  });

  it("Confirm saves the decision to the backend, stops the countdown and shows the result", async () => {
    const api = live({ "/api/incidents/i1/status": json({}) });
    await screen.findByText("crash.mp4 · Ashram Road");
    await send(incidentMsg());
    await userEvent.click(await screen.findByRole("button", { name: /Confirm accident/ }));
    await waitFor(() => expect(callsTo(api, "PATCH", "/api/incidents/i1/status")).toHaveLength(1));
    expect(callsTo(api, "PATCH", "/api/incidents/i1/status")[0].body).toBe(JSON.stringify({ status: "confirmed" }));
    expect(await screen.findByText(/confirmed as a real accident/)).toBeInTheDocument();
    expect(screen.queryByText(/s left/)).toBeNull();
    expect(await screen.findByText("Incident confirmed")).toBeInTheDocument();   // toast
  });

  it("'Mark as false alarm' saves false_alarm", async () => {
    const api = live({ "/api/incidents/i1/status": json({}) });
    await screen.findByText("crash.mp4 · Ashram Road");
    await send(incidentMsg());
    await userEvent.click(await screen.findByRole("button", { name: /Mark as false alarm/ }));
    await waitFor(() => expect(callsTo(api, "PATCH", "/api/incidents/i1/status")[0]?.body).toBe(JSON.stringify({ status: "false_alarm" })));
    expect(await screen.findByText(/marked as a false alarm/)).toBeInTheDocument();
  });

  it("a decision that fails to save is reported and can be retried", async () => {
    const api = live({ "/api/incidents/i1/status": apiError(500, "database is locked") });
    await screen.findByText("crash.mp4 · Ashram Road");
    await send(incidentMsg());
    await userEvent.click(await screen.findByRole("button", { name: /Confirm accident/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/could not be saved/);
    expect(screen.getByRole("button", { name: /Confirm accident/ })).toBeEnabled();
    api.set("/api/incidents/i1/status", () => json({}));
    await userEvent.click(screen.getByRole("button", { name: /Confirm accident/ }));
    expect(await screen.findByText(/confirmed as a real accident/)).toBeInTheDocument();
  });

  it("the cancel button cancels the analysis on the server", async () => {
    const api = live({ "/api/uploads/job1/cancel": json({ result: "cancelling" }) });
    await screen.findByText("crash.mp4 · Ashram Road");
    await userEvent.click(await screen.findByRole("button", { name: "Cancel analysis" }));
    await waitFor(() => expect(callsTo(api, "POST", "/api/uploads/job1/cancel")).toHaveLength(1));
  });
});

describe("the false-alarm countdown", () => {
  beforeEach(() => useFakeClock());
  afterEach(() => vi.useRealTimers());

  it("when it runs out the incident becomes UNVERIFIED (POST /expire) and is NEVER confirmed", async () => {
    const api = live({ "/api/incidents/i1/expire": json({ status: "unverified" }) });
    await screen.findByText("crash.mp4 · Ashram Road");
    await send(incidentMsg());
    await screen.findByText(/\d+ s left/);
    await act(async () => { await vi.advanceTimersByTimeAsync(10_600); });
    await waitFor(() => expect(callsTo(api, "POST", "/api/incidents/i1/expire")).toHaveLength(1));
    expect(api.calls.filter((c) => c.method === "PATCH")).toHaveLength(0);               // nothing was confirmed
    expect(await screen.findByText(/Nobody decided in time/)).toBeInTheDocument();
    expect(screen.getAllByText("Unverified").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /Confirm accident/ })).toBeEnabled();      // can still be decided
  });

  it("uses the countdown length from Settings", async () => {
    live({ "/api/config": { values: { theme: "dark", notification_sound: false, false_alarm_countdown_seconds: 30 }, specs: [] } });
    await screen.findByText("crash.mp4 · Ashram Road");
    await send(incidentMsg());
    expect(await screen.findByText(/\d+ s left/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText(/^(30|29) s left$/)).toBeInTheDocument());
  });

  it("EVERY alert expires on its own deadline, even one that a newer alert pushed off the screen", async () => {
    const api = live({ "/api/incidents/i1/expire": json({}), "/api/incidents/i2/expire": json({}) });
    await screen.findByText("crash.mp4 · Ashram Road");
    await send(incidentMsg({ incident_id: "i1", short_label: "first incident" }));
    await screen.findByText(/\d+ s left/);
    await send(incidentMsg({ incident_id: "i2", severity: "Medium", short_label: "second incident" }));   // replaces i1's card on screen
    expect(await screen.findByRole("region", { name: "Incident alert" })).toHaveTextContent("Medium");
    await act(async () => { await vi.advanceTimersByTimeAsync(10_800); });
    await waitFor(() => {
      expect(callsTo(api, "POST", "/api/incidents/i1/expire")).toHaveLength(1);
      expect(callsTo(api, "POST", "/api/incidents/i2/expire")).toHaveLength(1);
    });
    expect(api.calls.filter((c) => c.method === "PATCH")).toHaveLength(0);                                    // still nothing confirmed
  });

  it("a decision made in time cancels the expiry", async () => {
    const api = live({ "/api/incidents/i1/status": json({}), "/api/incidents/i1/expire": json({}) });
    await screen.findByText("crash.mp4 · Ashram Road");
    await send(incidentMsg());
    await userEvent.click(await screen.findByRole("button", { name: /Confirm accident/ }));
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(callsTo(api, "POST", "/api/incidents/i1/expire")).toHaveLength(0);
  });

  it("if someone decided elsewhere first (409), it shows the REAL status instead of 'Unverified'", async () => {
    live({
      "/api/incidents/i1/expire": apiError(409, "Incident is already 'confirmed'; nothing to expire."),
      "/api/incidents/i1": incident({ id: "i1", status: "confirmed" }),
    });
    await screen.findByText("crash.mp4 · Ashram Road");
    await send(incidentMsg());
    await screen.findByText(/\d+ s left/);
    await act(async () => { await vi.advanceTimersByTimeAsync(10_600); });
    expect(await screen.findByText(/confirmed as a real accident/)).toBeInTheDocument();
    expect(screen.queryByText(/Nobody decided in time/)).toBeNull();
  });

  it("an incident replayed to a late-joining browser (raised long ago) gets NO countdown", async () => {
    const api = live();
    await screen.findByText("crash.mp4 · Ashram Road");
    await send(incidentMsg({ created_at: new Date(Date.now() - 3600_000).toISOString() }));
    await screen.findByRole("region", { name: "Incident alert" });
    expect(screen.queryByText(/s left/)).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(callsTo(api, "POST", "/api/incidents/i1/expire")).toHaveLength(0);
    expect(screen.getByRole("button", { name: /Confirm accident/ })).toBeEnabled();
  });
});

describe("failures and connection loss", () => {
  it("a failed analysis explains why and offers a retry, which reconnects", async () => {
    const api = live({ "/api/uploads/job1/retry": json({ job_id: "job1" }, 202) });
    await screen.findByText("crash.mp4 · Ashram Road");
    await send({ type: "error", message: "The video could not be opened. It may be corrupted.", retryable: true, status: "failed" });
    expect(await screen.findByRole("alert")).toHaveTextContent("The video could not be opened. It may be corrupted.");
    const before = FakeWebSocket.instances.length;
    await userEvent.click(screen.getByRole("button", { name: /Try again/ }));
    await waitFor(() => expect(callsTo(api, "POST", "/api/uploads/job1/retry")).toHaveLength(1));
    await waitFor(() => expect(FakeWebSocket.instances.length).toBe(before + 1));         // same job id, new connection
  });

  it("no retry button when incidents were already saved (it would duplicate them), and it says why", async () => {
    live({ "/api/uploads/job1": uploadView({ status: "failed", stage: "analysing", incidents_found: 2, retryable: false, error_message: "The server restarted while this video was being processed." }) });
    expect(await screen.findByText(/server restarted/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Try again/ })).toBeNull();
    expect(screen.getByText(/2 incident\(s\) were already saved/)).toBeInTheDocument();
  });

  it("an unknown job shows a clear error and a way back", async () => {
    setChartColors();
    mockApi({ "/api/uploads/nope": apiError(404, "Upload not found") });
    renderPage(<LiveMonitoring />, "/live?job=nope");
    expect(await screen.findByRole("alert")).toHaveTextContent("This analysis could not be opened");
    expect(screen.getByRole("link", { name: "Back to Live Monitoring" })).toHaveAttribute("href", "/live");
  });

  it("if the WebSocket drops mid-run it keeps following by polling, and finishes", async () => {
    useFakeClock();
    let n = 0;
    const api = live({ "/api/uploads/job1": () => (++n < 3 ? uploadView() : uploadView({ status: "completed", stage: "completed", frames_processed: 100, incidents_found: 0, avg_fps: 9.5, stages: [] })) });
    await screen.findByText("crash.mp4 · Ashram Road");
    await act(async () => { ws().close(); });                                  // dropped, no "done" message
    await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
    await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
    expect(await screen.findByText("Completed")).toBeInTheDocument();
    expect(callsTo(api, "GET", "/api/uploads/job1").length).toBeGreaterThanOrEqual(3);
    vi.useRealTimers();
  });
});

describe("a finished video (review mode)", () => {
  const done = () => uploadView({ status: "completed", stage: "completed", frames_total: 720, frames_processed: 360, detections_count: 820, incidents_found: 2, avg_fps: 31.4, stages: [] });
  const saved = [
    incident({ id: "a", severity: "Medium", short_label: "speed drop + sudden stop + sharp turn", onset_timestamp_seconds: 15.1, upload_id: "job1", plain_explanation: "A car swerved.", confidence: 65 }),
    incident({ id: "b", severity: "High", short_label: "overlap + speed drop + sudden stop", onset_timestamp_seconds: 6.7, upload_id: "job1", plain_explanation: "Two cars hit.", confidence: 95 }),
  ];
  const finish = async () => {
    const api = live({
      "/api/uploads/job1": done(),
      "/api/incidents": { items: saved, total: 2, page: 1, page_size: 100 },
      "/api/uploads/job1/tracks": { upload_id: "job1", status: "completed", simulated: false, width: 640, height: 360, frames: [
        { t: 6.8, f: 204, w: 640, h: 360, k: [[1, "car", 0.9, 100, 100, 160, 130, 1]] }], next_start: null },
    });
    await screen.findByText("crash.mp4 · Ashram Road");
    await send({ type: "done", status: "completed", incidents_found: 2 });
    return api;
  };

  it("plays the ORIGINAL video from the server and lists the incidents in video-time order", async () => {
    await finish();
    const player = await screen.findByRole("group", { name: /Video player/ });
    expect(player.querySelector("video")).toHaveAttribute("src", "/api/uploads/job1/video");
    const items = within(await screen.findByRole("list", { name: "Event timeline" })).getAllByRole("listitem").map((l) => l.textContent);
    expect(items[0]).toContain("0:06"); expect(items[0]).toContain("overlap + speed drop + sudden stop");
    expect(items[1]).toContain("0:15");
    expect(screen.getByText("31.4 FPS")).toBeInTheDocument();
  });

  it("loads the box timeline in 30-second windows as needed (this one and the next)", async () => {
    const api = await finish();
    const tracks = () => api.calls.filter((c) => c.path === "/api/uploads/job1/tracks").map((c) => c.search);
    await waitFor(() => expect(tracks()).toEqual(expect.arrayContaining(["?start=0&end=30", "?start=30&end=60"])), { timeout: 3000 });
  });

  it("choosing an incident in the timeline jumps the video to just before it and opens its alert", async () => {
    await finish();
    const player = await screen.findByRole("group", { name: /Video player/ });
    const video = player.querySelector("video")!;
    const rows = within(await screen.findByRole("list", { name: "Event timeline" })).getAllByRole("button");
    await userEvent.click(rows[1]);                                                   // the 0:15 swerve
    expect(video.currentTime).toBeCloseTo(14.1, 5);
    expect(await screen.findByText("A car swerved.")).toBeInTheDocument();
    await userEvent.click(rows[0]);
    expect(video.currentTime).toBeCloseTo(5.7, 5);
    expect(await screen.findByText("Two cars hit.")).toBeInTheDocument();
  });

  it("reviewing a saved incident does NOT start a countdown", async () => {
    await finish();
    await screen.findByRole("region", { name: "Incident alert" });
    expect(screen.queryByText(/s left/)).toBeNull();
  });

  it("a video with no incidents says so plainly", async () => {
    live({ "/api/uploads/job1": done(), "/api/incidents": { items: [], total: 0, page: 1, page_size: 100 } });
    await screen.findByText("crash.mp4 · Ashram Road");
    await send({ type: "done", status: "completed", incidents_found: 0 });
    expect(await screen.findByText("No accidents were detected in this video.")).toBeInTheDocument();
    expect(screen.getByText("No incidents were detected in this video.")).toBeInTheDocument();
  });
});

describe("the simulated demo is impossible to mistake for real footage", () => {
  it("shows SIMULATED DEMO, Sample data, an explanatory note, and no invented model confidence", async () => {
    live({ "/api/uploads/job1": uploadView({ source_type: "simulated_demo", is_sample: true, original_filename: "Simulated demo scenario" }) });
    expect(await screen.findByText("SIMULATED DEMO")).toBeInTheDocument();
    expect(screen.getAllByText("Sample data").length).toBeGreaterThan(0);
    expect(screen.getByRole("note")).toHaveTextContent(/simulated demo.*not real footage/i);
  });
  it("a webcam-less, upload-less visit shows the three honest ways to start", async () => {
    setChartColors();
    mockApi({ "/api/uploads": { items: [], total: 0, page: 1, page_size: 5 } });
    renderPage(<LiveMonitoring />, "/live");
    expect(await screen.findByText("Nothing is being monitored")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Upload a video/ })).toHaveAttribute("href", "/upload");
    expect(screen.getByRole("button", { name: /Use webcam/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Run simulated demo/ })).toBeInTheDocument();
    expect(await screen.findByText("No videos have been analysed yet.")).toBeInTheDocument();
  });
});

describe("starting a source needs a location", () => {
  const open = async () => {
    setChartColors();
    const api = mockApi({ "/api/uploads": { items: [uploadView({ id: "old1", original_filename: "earlier.mp4", status: "completed", incidents_found: 1 })], total: 1, page: 1, page_size: 5 },
      "/api/demo/run": json({ job_id: "demo7", upload: {}, ws_url: "/ws/jobs/demo7" }, 202) });
    renderPage(<LiveMonitoring />, "/live");
    await userEvent.click(await screen.findByRole("button", { name: /Run simulated demo/ }));
    return api;
  };

  it("refuses an empty form with a message per field and sends nothing", async () => {
    const api = await open();
    await userEvent.click(screen.getByRole("button", { name: "Run demo" }));
    expect(await screen.findByText(/Latitude must be a number between -90 and 90/)).toBeInTheDocument();
    expect(screen.getByText(/Longitude must be a number between -180 and 180/)).toBeInTheDocument();
    expect(callsTo(api, "POST", "/api/demo/run")).toHaveLength(0);
    expect(screen.getByLabelText("Latitude")).toHaveAttribute("aria-invalid", "true");
  });

  it("sends the typed location and opens the new analysis", async () => {
    const api = await open();
    await userEvent.type(screen.getByLabelText("Latitude"), "23.0225");
    await userEvent.type(screen.getByLabelText("Longitude"), "72.5714");
    await userEvent.type(screen.getByLabelText(/Place name/), "Ashram Road");
    await userEvent.click(screen.getByRole("button", { name: "Run demo" }));
    await waitFor(() => expect(callsTo(api, "POST", "/api/demo/run")).toHaveLength(1));
    expect(JSON.parse(callsTo(api, "POST", "/api/demo/run")[0].body!)).toEqual({ location_lat: 23.0225, location_lng: 72.5714, location_label: "Ashram Road" });
    await waitFor(() => expect(where()).toBe("/live?job=demo7"));
  });

  it("offers saved cameras and uses the chosen one", async () => {
    const api = await open();
    api.set("/api/cameras", () => [{ id: "c1", name: "Ashram Road North", latitude: 23.03, longitude: 72.58, source_type: "webcam", notes: null, is_sample: false }]);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await userEvent.click(await screen.findByRole("button", { name: /Run simulated demo/ }));
    const select = await screen.findByLabelText("Camera");
    await userEvent.selectOptions(select, "c1");
    await userEvent.click(screen.getByRole("button", { name: "Run demo" }));
    await waitFor(() => expect(JSON.parse(callsTo(api, "POST", "/api/demo/run")[0].body!)).toEqual({ camera_id: "c1" }));
  });

  it("shows the server's refusal inside the dialog and keeps it open", async () => {
    const api = await open();
    api.set("/api/demo/run", () => apiError(422, "The selected camera does not exist."));
    await userEvent.type(screen.getByLabelText("Latitude"), "1");
    await userEvent.type(screen.getByLabelText("Longitude"), "2");
    await userEvent.click(screen.getByRole("button", { name: "Run demo" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/camera does not exist/);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("recent analyses can be reopened", async () => {
    await open();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    const link = await screen.findByRole("link", { name: /earlier\.mp4/ });
    expect(link).toHaveAttribute("href", "/live?job=old1");
  });
});
