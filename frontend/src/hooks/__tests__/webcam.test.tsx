import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useWebcam } from "../useWebcam";
import { FakeWebSocket } from "@/test/setup";
import { incidentMsg } from "@/test/utils";

function Harness({ loc = { lat: 23.02, lng: 72.57, label: "Road" } }: { loc?: Parameters<ReturnType<typeof useWebcam>["start"]>[0] }) {
  const video = useRef<HTMLVideoElement>(null);
  const { state, start, stop } = useWebcam(video);
  return (
    <div>
      <video ref={video} data-testid="v" />
      <button onClick={() => start(loc)}>start</button><button onClick={stop}>stop</button>
      <output data-testid="state">{JSON.stringify({ s: state.status, e: state.error, fps: state.fps, n: state.incidents.length, tracks: state.detections?.tracks.length ?? null })}</output>
    </div>
  );
}
const state = () => JSON.parse(screen.getByTestId("state").textContent!);
const stopTrack = vi.fn();
let getUserMedia: ReturnType<typeof vi.fn>;

beforeEach(() => {
  stopTrack.mockClear();
  getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [{ stop: stopTrack }] });
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
  Object.defineProperty(HTMLVideoElement.prototype, "videoWidth", { configurable: true, get: () => 1280 });
  Object.defineProperty(HTMLVideoElement.prototype, "videoHeight", { configurable: true, get: () => 720 });
});

const readyServer = async () => { await waitFor(() => expect(FakeWebSocket.last?.readyState).toBe(1)); await act(async () => { FakeWebSocket.last.emit({ type: "ready", analysis_width: 640 }); }); };
const result = (over: object = {}) => ({ type: "result", frame_index: 0, timestamp: 0.1, width: 640, height: 360, fps: 7.4, tracks: [{ id: 1, class: "car", confidence: 0.9, box: [1, 2, 3, 4], flagged: false }], events: [], ...over });

describe("useWebcam", () => {
  it("asks for the camera, then tells the server where it is, then streams frames one at a time", async () => {
    render(<Harness />);
    await userEvent.click(screen.getByText("start"));
    await waitFor(() => expect(FakeWebSocket.last).toBeTruthy());
    expect(getUserMedia).toHaveBeenCalledWith({ video: { width: { ideal: 640 }, height: { ideal: 360 } }, audio: false });
    await waitFor(() => expect(FakeWebSocket.last.sent.length).toBe(1));
    expect(JSON.parse(FakeWebSocket.last.sent[0] as string)).toEqual({ type: "start", lat: 23.02, lng: 72.57, label: "Road" });

    await readyServer();
    expect(state().s).toBe("live");
    await waitFor(() => expect(FakeWebSocket.last.sent.length).toBe(2));                 // first frame
    expect(FakeWebSocket.last.sent[1]).toBeInstanceOf(Blob);

    await new Promise((r) => setTimeout(r, 200));
    expect(FakeWebSocket.last.sent.length).toBe(2);                                       // flow control: no second frame before the reply
    await act(async () => { FakeWebSocket.last.emit(result()); });
    await waitFor(() => expect(FakeWebSocket.last.sent.length).toBe(3));                 // reply received -> next frame
    expect(state()).toMatchObject({ fps: 7.4, tracks: 1 });
  });

  it("scales frames down to 640 px wide before sending", async () => {
    const sizes: number[][] = [];
    const orig = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (cb: BlobCallback) { sizes.push([this.width, this.height]); orig.call(this, cb); };
    render(<Harness />);
    await userEvent.click(screen.getByText("start"));
    await waitFor(() => expect(FakeWebSocket.last).toBeTruthy());
    await readyServer();
    await waitFor(() => expect(sizes.length).toBe(1));
    expect(sizes[0]).toEqual([640, 360]);                                                   // 1280x720 camera
    HTMLCanvasElement.prototype.toBlob = orig;
  });

  it("incidents raised during the stream arrive with their clip once it is ready", async () => {
    render(<Harness />);
    await userEvent.click(screen.getByText("start"));
    await waitFor(() => expect(FakeWebSocket.last).toBeTruthy());
    await readyServer();
    await act(async () => { FakeWebSocket.last.emit(result({ events: [incidentMsg({ source_type: "webcam" })] })); });
    expect(state().n).toBe(1);
    await act(async () => { FakeWebSocket.last.emit(result({ events: [incidentMsg({ source_type: "webcam" }), { type: "clip_ready", incident_id: "i1", clip_url: "/media/clips/i1.mp4" }] })); });
    expect(state().n).toBe(1);                                                                // no duplicate
  });

  it.each([
    ["NotAllowedError", /permission was denied/], ["NotFoundError", /No camera was found/],
    ["NotReadableError", /in use by another application/], ["SomethingElse", /could not be started/],
  ])("explains a camera failure (%s) in plain language and opens no connection", async (name, message) => {
    getUserMedia.mockRejectedValue(Object.assign(new Error("x"), { name }));
    render(<Harness />);
    await userEvent.click(screen.getByText("start"));
    await waitFor(() => expect(state().s).toBe("error"));
    expect(state().e).toMatch(message);
    expect(FakeWebSocket.instances).toHaveLength(0);
  });

  it("when the server refuses the start (e.g. no location) it says so and releases the camera", async () => {
    render(<Harness />);
    await userEvent.click(screen.getByText("start"));
    await waitFor(() => expect(FakeWebSocket.last).toBeTruthy());
    await waitFor(() => expect(FakeWebSocket.last.sent.length).toBe(1));
    await act(async () => { FakeWebSocket.last.emit({ type: "error", message: "A valid location is required for the webcam." }); });
    await waitFor(() => expect(state().s).toBe("error"));
    expect(state().e).toBe("A valid location is required for the webcam.");
    expect(stopTrack).toHaveBeenCalled();
  });

  it("Stop tells the server, closes the connection and turns the camera OFF", async () => {
    render(<Harness />);
    await userEvent.click(screen.getByText("start"));
    await waitFor(() => expect(FakeWebSocket.last).toBeTruthy());
    await readyServer();
    const sock = FakeWebSocket.last;
    await userEvent.click(screen.getByText("stop"));
    expect(sock.sent.map(String)).toContain(JSON.stringify({ type: "stop" }));
    expect(sock.readyState).toBe(3);
    expect(stopTrack).toHaveBeenCalled();
    expect(state().s).toBe("idle");
  });

  it("a dropped connection is reported, not silently ignored", async () => {
    render(<Harness />);
    await userEvent.click(screen.getByText("start"));
    await waitFor(() => expect(FakeWebSocket.last).toBeTruthy());
    await readyServer();
    await act(async () => { FakeWebSocket.last.onclose?.(); });
    await waitFor(() => expect(state().s).toBe("error"));
    expect(state().e).toMatch(/connection to the analysis server was lost/);
    expect(stopTrack).toHaveBeenCalled();
  });

  it("releases the camera when the page is left", async () => {
    const { unmount } = render(<Harness />);
    await userEvent.click(screen.getByText("start"));
    await waitFor(() => expect(FakeWebSocket.last).toBeTruthy());
    await readyServer();
    unmount();
    expect(stopTrack).toHaveBeenCalled();
  });
});
