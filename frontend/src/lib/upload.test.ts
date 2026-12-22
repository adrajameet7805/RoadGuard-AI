import { afterEach, describe, expect, it, vi } from "vitest";
import { errorMessage, formatMB, uploadVideo, UploadFailure, validateVideoFile } from "./upload";

const cfg = { max_upload_mb: 5, allowed_extensions: [".mp4", ".avi", ".mov", ".mkv"] };
const file = (name: string, size: number) => new File([new Uint8Array(size)], name, { type: "video/mp4" });

describe("validateVideoFile (same words as the server)", () => {
  it("accepts an allowed type within the limit", () => expect(validateVideoFile(file("a.mp4", 1000), cfg)).toBeNull());
  it("is case-insensitive about the extension", () => expect(validateVideoFile(file("CLIP.MP4", 1000), cfg)).toBeNull());
  it.each([["virus.exe", ".exe"], ["notes.txt", ".txt"], ["noextension", "none"], ["clip.webm", ".webm"]])("rejects %s", (name, ext) =>
    expect(validateVideoFile(file(name, 1000), cfg)).toBe(`Unsupported file type '${ext}'. Allowed formats: .mp4, .avi, .mov, .mkv.`));
  it("rejects an oversized file with its real size and the limit", () =>
    expect(validateVideoFile(file("big.mp4", 6 * 1024 * 1024), cfg)).toBe("This file is too large (6.0 MB). The maximum allowed size is 5 MB (change it in Settings)."));
  it("accepts a file exactly at the limit", () => expect(validateVideoFile(file("edge.mp4", 5 * 1024 * 1024), cfg)).toBeNull());
  it("rejects an empty file", () => expect(validateVideoFile(file("empty.mp4", 0), cfg)).toBe("The file is empty."));
  it("with unknown limits it lets the server decide (but still refuses an empty file)", () => {
    expect(validateVideoFile(file("x.xyz", 10), null)).toBeNull();
    expect(validateVideoFile(file("x.mp4", 0), null)).toBe("The file is empty.");
  });
  it("formats sizes", () => { expect(formatMB(1536 * 1024)).toBe("1.5 MB"); expect(formatMB(250 * 1024 * 1024)).toBe("250 MB"); });
});

describe("errorMessage", () => {
  it("reads a FastAPI string detail", () => expect(errorMessage(413, JSON.stringify({ detail: "This file is too large." }))).toBe("This file is too large."));
  it("joins validation errors", () => expect(errorMessage(422, JSON.stringify({ detail: [{ msg: "a" }, { msg: "b" }] }))).toBe("a b"));
  it("reads settings errors", () => expect(errorMessage(422, JSON.stringify({ detail: { errors: { x: "bad", y: "worse" } } }))).toBe("bad worse"));
  it("falls back to short plain text, then to a generic sentence", () => {
    expect(errorMessage(502, "Bad gateway")).toBe("Bad gateway");
    expect(errorMessage(500, "<html>" + "x".repeat(400))).toBe("The server refused the upload (error 500).");
  });
});

// A scripted XMLHttpRequest, so progress and failures can be driven exactly.
class FakeXHR {
  static last: FakeXHR; status = 0; responseText = ""; sent: FormData | null = null; opened: [string, string] | null = null;
  upload: { onprogress: ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null; onerror: (() => void) | null = null; onabort: (() => void) | null = null;
  constructor() { FakeXHR.last = this; }
  open(m: string, u: string) { this.opened = [m, u]; }
  send(f: FormData) { this.sent = f; }
  abort() { this.onabort?.(); }
  respond(status: number, body: unknown) { this.status = status; this.responseText = typeof body === "string" ? body : JSON.stringify(body); this.onload?.(); }
}
afterEach(() => vi.unstubAllGlobals());

describe("uploadVideo", () => {
  const go = (loc: Parameters<typeof uploadVideo>[1], progress = vi.fn()) => {
    vi.stubGlobal("XMLHttpRequest", FakeXHR);
    return { ...uploadVideo(file("a.mp4", 10), loc, progress), progress };
  };

  it("posts to the new endpoint with the file and typed coordinates", async () => {
    const { promise } = go({ location_lat: 23.0225, location_lng: 72.5714, location_label: "Ashram Road" });
    const x = FakeXHR.last;
    expect(x.opened).toEqual(["POST", "/api/uploads"]);
    expect(x.sent!.get("location_lat")).toBe("23.0225"); expect(x.sent!.get("location_lng")).toBe("72.5714");
    expect(x.sent!.get("location_label")).toBe("Ashram Road"); expect(x.sent!.get("camera_id")).toBeNull();
    expect((x.sent!.get("file") as File).name).toBe("a.mp4");
    x.respond(202, { job_id: "j1", ws_url: "/ws/jobs/j1", upload: {} });
    await expect(promise).resolves.toMatchObject({ job_id: "j1" });
  });

  it("sends a camera instead of coordinates when one is chosen", () => {
    go({ camera_id: "c1" });
    const f = FakeXHR.last.sent!;
    expect(f.get("camera_id")).toBe("c1"); expect(f.get("location_lat")).toBeNull();
  });

  it("reports REAL transferred bytes", () => {
    const { progress } = go({ camera_id: "c1" });
    FakeXHR.last.upload.onprogress!({ lengthComputable: true, loaded: 300, total: 1000 });
    FakeXHR.last.upload.onprogress!({ lengthComputable: false, loaded: 0, total: 0 });       // ignored: unknown total
    expect(progress.mock.calls).toEqual([[300, 1000]]);
  });

  it("turns the server's refusal into its own words", async () => {
    const { promise } = go({ camera_id: "c1" });
    FakeXHR.last.respond(413, { detail: "This file is too large. The maximum allowed size is 1 MB (change it in Settings)." });
    await expect(promise).rejects.toMatchObject({ message: expect.stringContaining("maximum allowed size is 1 MB"), status: 413, aborted: false });
  });

  it("explains a network failure", async () => {
    const { promise } = go({ camera_id: "c1" });
    FakeXHR.last.onerror!();
    await expect(promise).rejects.toMatchObject({ message: expect.stringContaining("Could not reach the server"), status: null });
  });

  it("can be cancelled mid-upload and says so", async () => {
    const { promise, abort } = go({ camera_id: "c1" });
    abort();
    const err = await promise.catch((e) => e) as UploadFailure;
    expect(err.aborted).toBe(true); expect(err.message).toBe("The upload was cancelled.");
  });

  it("an unreadable success body is an error, not a crash", async () => {
    const { promise } = go({ camera_id: "c1" });
    FakeXHR.last.respond(202, "not json");
    await expect(promise).rejects.toMatchObject({ message: "The server's answer could not be read." });
  });
});
