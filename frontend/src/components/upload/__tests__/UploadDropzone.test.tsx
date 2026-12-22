import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { UploadDropzone } from "../UploadDropzone";
import type { UploadConfig } from "@/lib/upload";

const cfg: UploadConfig = { max_upload_mb: 5, allowed_extensions: [".mp4", ".avi", ".mov", ".mkv"] };
const file = (name: string, size: number, type = "video/mp4") => new File([new Uint8Array(size)], name, { type });

// jsdom's URL class has no object-URL support at all: add the two static methods it is missing
// (not vi.stubGlobal: other code in this app, and in mockApi, does `new URL(...)`, which would
// break if the whole global were swapped out for a plain object).
beforeEach(() => {
  URL.createObjectURL = vi.fn(() => "blob:mock");
  URL.revokeObjectURL = vi.fn();
});

function dropzone(over: Partial<Parameters<typeof UploadDropzone>[0]> = {}) {
  const onFile = vi.fn();
  const utils = render(<UploadDropzone file={null} onFile={onFile} config={cfg} error={null} {...over} />);
  return { onFile, ...utils };
}

describe("UploadDropzone: choosing a file", () => {
  it("shows the real allowed formats and size limit from the server, not a hard-coded guess", () => {
    dropzone();
    expect(screen.getByText("Allowed: .mp4, .avi, .mov, .mkv. Up to 5 MB.")).toBeInTheDocument();
  });

  it("when the limits are not known yet, says the server will check instead of guessing them", () => {
    dropzone({ config: null });
    expect(screen.getByText("The allowed formats and size limit are checked by the server.")).toBeInTheDocument();
    expect(screen.queryByText(/Allowed:/)).toBeNull();
  });

  it("accepts a valid file chosen via the input and shows its preview", async () => {
    const { onFile, rerender } = dropzone();
    const f = file("crash.mp4", 2_000_000);
    await userEvent.upload(screen.getByLabelText("Choose a video file"), f);
    expect(onFile).toHaveBeenCalledWith(f);
    rerender(<UploadDropzone file={f} onFile={onFile} config={cfg} error={null} />);
    expect(screen.getByText("crash.mp4")).toBeInTheDocument();
    expect(screen.getByLabelText("Preview of crash.mp4")).toHaveAttribute("src", "blob:mock");
    expect(screen.getByText("1.9 MB")).toBeInTheDocument();                           // real size, from the File object
  });

  it("rejects the wrong file type with the server's own wording, and does not hand it to the parent", () => {
    // fireEvent.change, not userEvent.upload: the real browser's file picker is filtered by
    // `accept`, but a user can still choose "All Files" there, or drag the file in (below) — the
    // app's own check is exactly the safety net for when the OS filter was bypassed.
    const { onFile } = dropzone();
    const input = screen.getByLabelText("Choose a video file");
    fireEvent.change(input, { target: { files: [file("virus.exe", 10, "application/x-msdownload")] } });
    expect(onFile).toHaveBeenCalledWith(null);
    expect(screen.getByRole("alert")).toHaveTextContent("Unsupported file type '.exe'. Allowed formats: .mp4, .avi, .mov, .mkv.");
    expect(input).toHaveAttribute("aria-invalid", "true");
  });

  it("rejects a file over the size limit with the real size and the real limit", async () => {
    dropzone();
    await userEvent.upload(screen.getByLabelText("Choose a video file"), file("big.mp4", 6 * 1024 * 1024));
    expect(screen.getByRole("alert")).toHaveTextContent("This file is too large (6.0 MB). The maximum allowed size is 5 MB");
  });

  it("rejects an empty file", async () => {
    dropzone();
    await userEvent.upload(screen.getByLabelText("Choose a video file"), file("empty.mp4", 0));
    expect(screen.getByRole("alert")).toHaveTextContent("The file is empty.");
  });

  it("picking more than one file (via drop — the input itself only allows one) analyses only the first, and says so", () => {
    const { onFile } = dropzone();
    const zone = screen.getByText(/Drag and drop a video here/).closest("label")!;
    fireEvent.drop(zone, { dataTransfer: { files: [file("a.mp4", 10), file("b.mp4", 10)] } });
    expect(onFile).toHaveBeenCalledWith(expect.objectContaining({ name: "a.mp4" }));
    expect(screen.getByRole("note")).toHaveTextContent("Only one video is analysed at a time, so “a.mp4” was chosen.");
  });

  it("shows a submit-time error (e.g. 'no file chosen') passed down from the page", () => {
    dropzone({ error: "Choose a video to analyse first." });
    expect(screen.getByRole("alert")).toHaveTextContent("Choose a video to analyse first.");
  });

  it("a file-level problem takes priority over the parent's submit error", () => {
    const { rerender } = dropzone({ error: "Choose a video to analyse first." });
    fireEvent.change(screen.getByLabelText("Choose a video file"), { target: { files: [file("virus.exe", 10)] } });
    rerender(<UploadDropzone file={null} onFile={vi.fn()} config={cfg} error="Choose a video to analyse first." />);
    expect(screen.getByRole("alert")).toHaveTextContent("Unsupported file type");
  });
});

describe("UploadDropzone: drag and drop", () => {
  it("highlights the drop target while dragging, and clears it on drag-leave", () => {
    dropzone();
    const zone = screen.getByText(/Drag and drop a video here/).closest("label")!;
    fireEvent.dragOver(zone);
    expect(screen.getByText("Drop the video to choose it")).toBeInTheDocument();
    fireEvent.dragLeave(zone);
    expect(screen.getByText(/Drag and drop a video here/)).toBeInTheDocument();
  });

  it("dropping a file chooses it, same validation as picking one", () => {
    const { onFile } = dropzone();
    const zone = screen.getByText(/Drag and drop a video here/).closest("label")!;
    const f = file("dash.mp4", 1000);
    fireEvent.drop(zone, { dataTransfer: { files: [f] } });
    expect(onFile).toHaveBeenCalledWith(f);
  });

  it("a disabled dropzone (mid-upload) ignores drops", () => {
    const { onFile } = dropzone({ disabled: true });
    const zone = screen.getByText(/Drag and drop a video here/).closest("label")!;
    fireEvent.drop(zone, { dataTransfer: { files: [file("dash.mp4", 1000)] } });
    expect(onFile).not.toHaveBeenCalled();
  });
});

describe("UploadDropzone: a file is already chosen", () => {
  it("lets the operator choose a different video, which clears the problem and notice", async () => {
    const onFile = vi.fn();
    const f = file("crash.mp4", 1000);
    const { rerender } = render(<UploadDropzone file={f} onFile={onFile} config={cfg} error={null} />);
    await userEvent.click(screen.getByRole("button", { name: /Choose a different video/ }));
    expect(onFile).toHaveBeenCalledWith(null);
    rerender(<UploadDropzone file={null} onFile={onFile} config={cfg} error={null} />);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("disabled (uploading) hides the 'choose a different video' control", () => {
    render(<UploadDropzone file={file("crash.mp4", 1000)} onFile={vi.fn()} config={cfg} error={null} disabled />);
    expect(screen.queryByRole("button", { name: /Choose a different video/ })).toBeNull();
  });

  it("a format the browser cannot preview still allows analysis, with an honest note", () => {
    render(<UploadDropzone file={file("crash.mkv", 1000)} onFile={vi.fn()} config={cfg} error={null} />);
    fireEvent.error(screen.getByLabelText("Preview of crash.mkv"));
    expect(screen.getByRole("note")).toHaveTextContent("Your browser cannot preview this format. The file can still be analysed.");
    expect(screen.getAllByText("Not available")).toHaveLength(2);                     // length AND resolution, since metadata never loaded
  });

  it("shows length and resolution once the browser reads them, not invented values", () => {
    render(<UploadDropzone file={file("crash.mp4", 1000)} onFile={vi.fn()} config={cfg} error={null} />);
    expect(screen.getAllByText("...")).toHaveLength(2);                               // length + resolution, still loading
    const video = screen.getByLabelText("Preview of crash.mp4") as HTMLVideoElement;
    Object.defineProperty(video, "duration", { value: 13, configurable: true });
    Object.defineProperty(video, "videoWidth", { value: 1280, configurable: true });
    Object.defineProperty(video, "videoHeight", { value: 720, configurable: true });
    fireEvent.loadedMetadata(video);
    expect(screen.getByText("0:13")).toBeInTheDocument();
    expect(screen.getByText("1280×720")).toBeInTheDocument();
  });
});
