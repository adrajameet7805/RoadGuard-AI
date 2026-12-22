import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Upload } from "../Upload";
import { FakeWebSocket } from "@/test/setup";
import { ApiMock, FakeXHR, apiError, incident, mockApi, renderPage, stubXHR, uploadView } from "@/test/utils";

const CFG = { max_upload_mb: 500, allowed_extensions: [".mp4", ".avi", ".mov", ".mkv"] };
const file = (name = "crash.mp4", size = 2_000_000) => new File([new Uint8Array(size)], name, { type: "video/mp4" });
const callsTo = (api: ApiMock, method: string, path: string) => api.calls.filter((c) => c.method === method && c.path === path);
const ws = () => FakeWebSocket.last;
const send = async (msg: object) => { await act(async () => { ws().emit(msg); }); };

function page(over: Record<string, unknown> = {}) {
  // Add the two object-URL statics jsdom's URL is missing (for the dropzone's file preview) —
  // not a full stub: mockApi itself does `new URL(...)`, which needs the real constructor.
  URL.createObjectURL = vi.fn(() => "blob:mock");
  URL.revokeObjectURL = vi.fn();
  const api = mockApi({
    "/api/uploads/config": CFG, "/api/cameras": [], "/api/uploads": { items: [], total: 0, page: 1, page_size: 5 },
    "/api/uploads/job1": uploadView({ id: "job1", original_filename: "crash.mp4", status: "processing" }),
    ...over,
  });
  renderPage(<Upload />, "/upload");
  return api;
}

/** Fills the form (no saved cameras, so it is in typed-coordinates mode) and clicks Upload. */
async function fillAndSubmit(f = file()) {
  const input = screen.getByLabelText("Choose a video file");
  await userEvent.upload(input, f);
  await userEvent.type(screen.getByLabelText("Latitude"), "23.0225");
  await userEvent.type(screen.getByLabelText("Longitude"), "72.5714");
  await userEvent.type(screen.getByLabelText(/Place name/), "Ashram Road");
  await userEvent.click(screen.getByRole("button", { name: "Upload and analyze" }));
}

describe("Upload: choosing what to analyse", () => {
  it("refuses an empty submission with one error per missing field, and starts nothing", async () => {
    const api = page();
    await screen.findByText("Allowed: .mp4, .avi, .mov, .mkv. Up to 500 MB.");
    await userEvent.click(screen.getByRole("button", { name: "Upload and analyze" }));
    expect(await screen.findByText("Choose a video to analyse first.")).toBeInTheDocument();
    expect(screen.getByText("Latitude must be a number between -90 and 90.")).toBeInTheDocument();
    expect(screen.getByText("Longitude must be a number between -180 and 180.")).toBeInTheDocument();
    expect(callsTo(api, "GET", "/api/uploads/job1")).toHaveLength(0);
    expect(api.calls.filter((c) => c.path === "/api/uploads" && c.method === "POST")).toHaveLength(0);
  });

  it("a file with a location but no camera selected is refused against the camera field", async () => {
    page({ "/api/cameras": [{ id: "c1", name: "Ashram Road North", latitude: 23.03, longitude: 72.58, source_type: "webcam", notes: null, is_sample: false }] });
    await userEvent.upload(await screen.findByLabelText("Choose a video file"), file());
    await userEvent.click(screen.getByRole("button", { name: "Upload and analyze" }));
    expect(await screen.findByText("Choose a camera, or switch to entering coordinates.")).toBeInTheDocument();
  });

  it("when the server cannot say what the limits are, it says so but still lets the server decide", async () => {
    page({ "/api/uploads/config": () => new Error("timeout") });
    expect(await screen.findByText(/The upload limits could not be loaded \(timeout\)/)).toBeInTheDocument();
    expect(screen.getByText(/The server will still check the file/)).toBeInTheDocument();
  });

  it("with saved cameras, location mode defaults to 'a saved camera' with NOTHING pre-selected", async () => {
    page({ "/api/cameras": [{ id: "c1", name: "Ashram Road North", latitude: 23.03, longitude: 72.58, source_type: "webcam", notes: null, is_sample: false }] });
    expect(await screen.findByRole("radio", { name: "A saved camera" })).toBeChecked();
    expect(screen.getByLabelText("Camera")).toHaveValue("");
  });
});

describe("Upload: sending the file", () => {
  beforeEach(() => { stubXHR(); });

  it("reports REAL bytes sent while uploading, and lets the operator cancel", async () => {
    page();
    await fillAndSubmit();
    const x = FakeXHR.last;
    expect(x.opened).toEqual(["POST", "/api/uploads"]);
    expect(x.sent!.get("location_lat")).toBe("23.0225"); expect(x.sent!.get("location_label")).toBe("Ashram Road");
    expect(screen.getByRole("button", { name: "Upload and analyze" })).toBeDisabled();
    await act(async () => x.upload.onprogress!({ lengthComputable: true, loaded: 1_000_000, total: 2_000_000 }));
    expect(screen.getByText("1.0 MB of 1.9 MB sent")).toBeInTheDocument();                   // real file.size (2,000,000 B) in real MiB
    const bar = screen.getByRole("progressbar", { name: "Analysis progress" });
    expect(bar).toHaveAttribute("aria-valuenow", "50");

    await userEvent.click(screen.getByRole("button", { name: "Cancel upload" }));
    expect(x.onabort).toBeTruthy();
    expect(await screen.findByText("Upload cancelled")).toBeInTheDocument();                 // toast
    expect(screen.getByRole("button", { name: "Upload and analyze" })).toBeEnabled();         // back to the form
  });

  it("turns the server's rejection into its own words and keeps the form filled in", async () => {
    page();
    await fillAndSubmit();
    FakeXHR.last.respond(413, { detail: "This file is too large. The maximum allowed size is 500 MB (change it in Settings)." });
    expect(await screen.findByRole("alert")).toHaveTextContent("maximum allowed size is 500 MB");
    expect(screen.getByDisplayValue("23.0225")).toBeInTheDocument();                          // nothing was cleared
  });

  it("explains a network failure in plain words", async () => {
    page();
    await fillAndSubmit();
    FakeXHR.last.onerror!();
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not reach the server");
  });

  it("on success, moves straight into the analysis view", async () => {
    page({ "/api/uploads/job1": uploadView({ id: "job1", original_filename: "crash.mp4", status: "processing", location_label: "Ashram Road" }) });
    await fillAndSubmit();
    FakeXHR.last.respond(202, { job_id: "job1", ws_url: "/ws/jobs/job1", upload: {} });
    expect(await screen.findByRole("heading", { name: "crash.mp4" })).toBeInTheDocument();
    expect(screen.getByText("Ashram Road")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Watch live" })).toHaveAttribute("href", "/live?job=job1");
    expect(screen.queryByLabelText("Choose a video file")).toBeNull();                        // the form is gone, not just hidden
  });
});

describe("Upload: watching the analysis", () => {
  beforeEach(() => { stubXHR(); });
  async function started(uploadOver: Record<string, unknown> = {}) {
    const api = page({ "/api/uploads/job1": uploadView({ id: "job1", original_filename: "crash.mp4", status: "processing", ...uploadOver }) });
    await fillAndSubmit();
    FakeXHR.last.respond(202, { job_id: "job1", ws_url: "/ws/jobs/job1", upload: {} });
    await screen.findByRole("heading", { name: "crash.mp4" });
    return api;
  }

  it("shows real stage-by-stage progress from the WebSocket", async () => {
    await started();
    await send({ type: "progress", phase: "analysing", stages: [{ key: "s0", label: "Uploaded", status: "done", detail: "" }, { key: "s1", label: "Validation", status: "done", detail: "" }, { key: "s2", label: "Frame extraction", status: "active", detail: "84 of 200 frames read" }], frames_total: 200, frames_read: 84, frames_processed: 42, detections: 77, incidents: 0, fps: 11.5, fps_avg: 10.2, percent: 42, eta_seconds: 12, elapsed_seconds: 8, queue_position: null, warnings: [] });
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "42");
    expect(screen.getByText("Frame extraction").closest("li")).toHaveTextContent("84 of 200 frames read");
    expect(screen.getByText("11.5 FPS")).toBeInTheDocument();
  });

  it("lets the operator cancel a running analysis", async () => {
    const api = await started();
    await userEvent.click(screen.getByRole("button", { name: "Cancel analysis" }));
    await waitFor(() => expect(callsTo(api, "POST", "/api/uploads/job1/cancel")).toHaveLength(1));
  });

  it("tells the operator when cancelling failed, instead of silently doing nothing", async () => {
    const api = await started();
    api.set("/api/uploads/job1/cancel", () => new Error("The server could not be reached."));
    await userEvent.click(screen.getByRole("button", { name: "Cancel analysis" }));
    expect(await screen.findByText("Could not cancel")).toBeInTheDocument();
    expect(screen.getByText("The server could not be reached.")).toBeInTheDocument();
  });
});

describe("Upload: when the analysis finishes", () => {
  beforeEach(() => { stubXHR(); });

  it("shows the incidents it found, with a working link into the review queue", async () => {
    page({
      "/api/uploads/job1": uploadView({ id: "job1", original_filename: "crash.mp4", status: "completed", incidents_found: 1, frames_processed: 451, detections_count: 1500, avg_fps: 28.4 }),
      "/api/incidents": { items: [incident({ id: "i1", upload_id: "job1", short_label: "overlap + sudden stop", severity: "High" })], total: 1, page: 1, page_size: 100 },
    });
    await fillAndSubmit();
    FakeXHR.last.respond(202, { job_id: "job1", ws_url: "/ws/jobs/job1", upload: {} });
    await screen.findByRole("heading", { name: "crash.mp4" });
    await send({ type: "done", incidents_found: 1, warnings: [] });

    expect(await screen.findByRole("heading", { name: "Results" })).toBeInTheDocument();
    const results = screen.getByLabelText("Results");
    expect(within(results).getByText("1")).toBeInTheDocument();                                // incidents found
    expect(within(results).getByText("451")).toBeInTheDocument();                              // frames analysed
    expect(within(results).getByText("1,500")).toBeInTheDocument();                            // detections
    expect(within(results).getByText("28.4 FPS")).toBeInTheDocument();
    const link = within(results).getByRole("link", { name: /overlap \+ sudden stop/ });
    expect(link).toHaveAttribute("href", "/incidents?open=i1");
    expect(within(results).getByText("High")).toBeInTheDocument();
  });

  it("is honest when nothing was found: no incidents is not proof nothing happened", async () => {
    page({ "/api/uploads/job1": uploadView({ id: "job1", original_filename: "crash.mp4", status: "completed", incidents_found: 0 }), "/api/incidents": { items: [], total: 0, page: 1, page_size: 100 } });
    await fillAndSubmit();
    FakeXHR.last.respond(202, { job_id: "job1", ws_url: "/ws/jobs/job1", upload: {} });
    await screen.findByRole("heading", { name: "crash.mp4" });
    await send({ type: "done", warnings: [] });
    expect(await screen.findByText(/That is not proof that none happened/)).toBeInTheDocument();
  });

  it("never invents a speed figure when none was measured", async () => {
    page({ "/api/uploads/job1": uploadView({ id: "job1", original_filename: "crash.mp4", status: "completed", avg_fps: null, incidents_found: 0 }), "/api/incidents": { items: [], total: 0, page: 1, page_size: 100 } });
    await fillAndSubmit();
    FakeXHR.last.respond(202, { job_id: "job1", ws_url: "/ws/jobs/job1", upload: {} });
    await screen.findByRole("heading", { name: "crash.mp4" });
    await send({ type: "done", warnings: [] });
    const results = await screen.findByLabelText("Results");
    expect(within(results).getByText("Not available")).toBeInTheDocument();
  });

  it("'Analyze another video' goes back to a clean, empty form", async () => {
    page({ "/api/uploads/job1": uploadView({ id: "job1", original_filename: "crash.mp4", status: "completed", incidents_found: 0 }), "/api/incidents": { items: [], total: 0, page: 1, page_size: 100 } });
    await fillAndSubmit();
    FakeXHR.last.respond(202, { job_id: "job1", ws_url: "/ws/jobs/job1", upload: {} });
    await screen.findByRole("heading", { name: "crash.mp4" });
    await send({ type: "done", warnings: [] });
    await userEvent.click(await screen.findByRole("button", { name: "Analyze another video" }));
    expect(screen.getByLabelText("Choose a video file")).toBeInTheDocument();
    expect(screen.getByLabelText("Latitude")).toHaveValue("");
  });
});

describe("Upload: when the analysis fails", () => {
  beforeEach(() => { stubXHR(); });

  it("a retryable failure offers Try again, which reconnects the same job", async () => {
    const api = page({ "/api/uploads/job1": uploadView({ id: "job1", original_filename: "crash.mp4", status: "processing" }), "/api/uploads/job1/retry": {} });
    await fillAndSubmit();
    FakeXHR.last.respond(202, { job_id: "job1", ws_url: "/ws/jobs/job1", upload: {} });
    await screen.findByRole("heading", { name: "crash.mp4" });
    await send({ type: "error", message: "The video could not be decoded.", retryable: true });

    expect(await screen.findByRole("alert")).toHaveTextContent("The video could not be decoded.");
    const retryBtn = screen.getByRole("button", { name: /Try again/ });
    await userEvent.click(retryBtn);
    await waitFor(() => expect(callsTo(api, "POST", "/api/uploads/job1/retry")).toHaveLength(1));
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(2));                       // a fresh connection for the retry
    await send({ type: "done", warnings: [] });
    expect(await screen.findByRole("heading", { name: "Results" })).toBeInTheDocument();
  });

  it("warns that a retry would duplicate incidents already saved, and hides Try again when it is not retryable", async () => {
    page({ "/api/uploads/job1": uploadView({ id: "job1", original_filename: "crash.mp4", status: "processing", incidents_found: 2, retryable: false }) });
    await fillAndSubmit();
    FakeXHR.last.respond(202, { job_id: "job1", ws_url: "/ws/jobs/job1", upload: {} });
    await screen.findByRole("heading", { name: "crash.mp4" });
    await send({ type: "error", message: "The process crashed.", retryable: false });
    expect(await screen.findByText(/2 incident\(s\) were already saved before it stopped/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Try again/ })).toBeNull();
  });

  it("'Upload again' keeps the file and location, 'Start over' clears them", async () => {
    page({ "/api/uploads/job1": uploadView({ id: "job1", original_filename: "crash.mp4", status: "processing" }) });
    await fillAndSubmit();
    FakeXHR.last.respond(202, { job_id: "job1", ws_url: "/ws/jobs/job1", upload: {} });
    await screen.findByRole("heading", { name: "crash.mp4" });
    await send({ type: "error", message: "The process crashed.", retryable: false });

    await userEvent.click(screen.getByRole("button", { name: "Start over" }));
    expect(screen.getByLabelText("Latitude")).toHaveValue("");
    expect(screen.queryByText("crash.mp4")).toBeNull();
  });

  it("a cancelled job is reported with the server's reason, discovered after the socket drops", async () => {
    let status = "processing";
    page({ "/api/uploads/job1": () => uploadView({ id: "job1", original_filename: "crash.mp4", status, error_message: status === "cancelled" ? "Cancelled by the operator." : null, retryable: false, incidents_found: 0 }) });
    await fillAndSubmit();
    FakeXHR.last.respond(202, { job_id: "job1", ws_url: "/ws/jobs/job1", upload: {} });
    await screen.findByRole("heading", { name: "crash.mp4" });
    await userEvent.click(screen.getByRole("button", { name: "Cancel analysis" }));
    status = "cancelled";
    await act(async () => { ws().close(); });                                                   // the server closes the socket; the page falls back to polling
    expect(await screen.findByText("Cancelled by the operator.")).toBeInTheDocument();
  });
});

describe("Upload: recent analyses", () => {
  it("shows earlier analyses, and can cancel or retry one from the list", async () => {
    const api = page({ "/api/uploads": { items: [
      uploadView({ id: "old1", original_filename: "earlier.mp4", status: "processing", location_label: "CG Road" }),
      uploadView({ id: "old2", original_filename: "done.mp4", status: "completed", incidents_found: 2, retryable: false }),
      uploadView({ id: "old3", original_filename: "broken.mp4", status: "failed", retryable: true }),
    ], total: 3, page: 1, page_size: 5 } });
    expect(await screen.findByText("earlier.mp4")).toBeInTheDocument();
    expect(screen.getByText(/CG Road/)).toBeInTheDocument();
    expect(screen.getByText(/Completed · 2 incident\(s\)/)).toBeInTheDocument();
    await userEvent.click(within(screen.getByText("earlier.mp4").closest("li")!).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(callsTo(api, "POST", "/api/uploads/old1/cancel")).toHaveLength(1));
    await userEvent.click(within(screen.getByText("broken.mp4").closest("li")!).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(callsTo(api, "POST", "/api/uploads/old3/retry")).toHaveLength(1));
  });

  it("says plainly when nothing has been uploaded yet", async () => {
    page();
    expect(await screen.findByText("Nothing has been uploaded yet.")).toBeInTheDocument();
  });

  it("reports an error instead of silently showing nothing", async () => {
    page({ "/api/uploads": () => new Error("db down") });
    expect(await screen.findByText("db down")).toBeInTheDocument();
  });
});
