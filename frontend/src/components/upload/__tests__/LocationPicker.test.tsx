import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { LocationPicker } from "../LocationPicker";
import type { LocationInput } from "@/lib/alerts";
import type { Camera } from "@/lib/types";

// The real LocationMap pulls in react-leaflet + tiles, which need real layout; these tests are
// about LocationPicker's own wiring (what it passes to the map, and what it does with a pick),
// so the map itself is replaced by a tiny stand-in with a button that "clicks" a fixed point.
vi.mock("../LocationMap", () => ({
  default: ({ position, onPick }: { position: [number, number] | null; onPick: (lat: number, lng: number) => void }) => (
    <div data-testid="fake-map">
      <span data-testid="map-position">{position ? `${position[0]},${position[1]}` : "none"}</span>
      <button type="button" onClick={() => onPick(23.1, 72.6)}>Click map at 23.1,72.6</button>
    </div>
  ),
}));

const empty: LocationInput = { mode: "coords", cameraId: "", lat: "", lng: "", label: "" };
const cam = (over: Partial<Camera> = {}): Camera => ({ id: "c1", name: "Ashram Road North", latitude: 23.03, longitude: 72.58, source_type: "webcam", notes: null, is_sample: false, ...over });

function picker(over: Partial<Parameters<typeof LocationPicker>[0]> = {}) {
  const onChange = vi.fn();
  const utils = render(<LocationPicker value={empty} onChange={onChange} cameras={[]} errors={{}} {...over} />);
  return { onChange, ...utils };
}

/** A typed field is CONTROLLED (value={value.label}), so a mock onChange that never feeds the
 * value back in only ever "sees" one keystroke at a time — this wrapper holds real state, the
 * way the Upload page does, so multi-character typing accumulates normally. */
function statefulPicker(over: Partial<Parameters<typeof LocationPicker>[0]> = {}) {
  const onChange = vi.fn();
  function Harness() {
    const [value, setValue] = useState<LocationInput>(over.value ?? empty);
    return <LocationPicker value={value} onChange={(v) => { onChange(v); setValue(v); }} cameras={over.cameras ?? []} errors={over.errors ?? {}} disabled={over.disabled} />;
  }
  const utils = render(<Harness />);
  return { onChange, ...utils };
}

describe("LocationPicker: no saved cameras", () => {
  it("skips the camera/map choice entirely and goes straight to the map + coordinates, with nothing pre-filled", async () => {
    picker();
    expect(screen.queryByText("A saved camera")).toBeNull();
    expect(await screen.findByTestId("fake-map")).toBeInTheDocument();
    expect(screen.getByTestId("map-position")).toHaveTextContent("none");
    expect(screen.getByLabelText("Latitude")).toHaveValue("");
    expect(screen.getByLabelText("Longitude")).toHaveValue("");
  });

  it("typing latitude and longitude reports them back through onChange (nothing is guessed)", async () => {
    const { onChange } = statefulPicker();
    await userEvent.type(screen.getByLabelText("Latitude"), "23.0225");
    await userEvent.type(screen.getByLabelText("Longitude"), "72.5714");
    expect(onChange).toHaveBeenLastCalledWith({ ...empty, lat: "23.0225", lng: "72.5714" });
  });

  it("an optional place name is just forwarded as typed", async () => {
    const { onChange } = statefulPicker();
    await userEvent.type(screen.getByLabelText(/Place name/), "Ashram Road junction");
    expect(onChange).toHaveBeenLastCalledWith({ ...empty, label: "Ashram Road junction" });
  });

  it("clicking the map reports the picked point as the lat/lng strings", async () => {
    const { onChange } = picker();
    await userEvent.click(await screen.findByRole("button", { name: /Click map/ }));
    expect(onChange).toHaveBeenCalledWith({ ...empty, lat: "23.1", lng: "72.6" });
  });

  it("passes a valid typed point to the map, but never a half-typed or out-of-range one", async () => {
    const { rerender } = picker({ value: { ...empty, lat: "23.0225", lng: "72.5714" } });
    expect(await screen.findByTestId("map-position")).toHaveTextContent("23.0225,72.5714");
    rerender(<LocationPicker value={{ ...empty, lat: "23.0225", lng: "" }} onChange={vi.fn()} cameras={[]} errors={{}} />);
    expect(screen.getByTestId("map-position")).toHaveTextContent("none");
    rerender(<LocationPicker value={{ ...empty, lat: "999", lng: "72.5714" }} onChange={vi.fn()} cameras={[]} errors={{}} />);
    expect(screen.getByTestId("map-position")).toHaveTextContent("none");
  });

  it("shows a field-level error with the right aria-describedby linkage", () => {
    picker({ errors: { lat: "Latitude must be a number between -90 and 90." } });
    const lat = screen.getByLabelText("Latitude");
    expect(lat).toHaveAttribute("aria-invalid", "true");
    expect(lat).toHaveAttribute("aria-describedby", "loc-lat-err");
    expect(screen.getByText("Latitude must be a number between -90 and 90.")).toHaveAttribute("id", "loc-lat-err");
    expect(screen.getByLabelText("Longitude")).toHaveAttribute("aria-invalid", "false");
  });

  it("disables every field while an upload is in progress", () => {
    picker({ disabled: true });
    expect(screen.getByLabelText("Latitude")).toBeDisabled();
    expect(screen.getByLabelText("Longitude")).toBeDisabled();
    expect(screen.getByLabelText(/Place name/)).toBeDisabled();
  });
});

describe("LocationPicker: with saved cameras", () => {
  const cameras = [cam(), cam({ id: "c2", name: "CG Road South", is_sample: true })];

  it("starts in camera mode with nothing pre-selected (a location is never guessed)", () => {
    picker({ value: { ...empty, mode: "camera" }, cameras });
    expect(screen.getByRole("radio", { name: "A saved camera" })).toBeChecked();
    const select = screen.getByLabelText("Camera");
    expect(select).toHaveValue("");
    expect(screen.getByRole("option", { name: "Choose a camera" })).toBeInTheDocument();
  });

  it("marks sample cameras so the operator knows the footage is not real", () => {
    picker({ value: { ...empty, mode: "camera" }, cameras });
    expect(screen.getByRole("option", { name: "Ashram Road North" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "CG Road South (sample)" })).toBeInTheDocument();
  });

  it("choosing a camera reports its id", async () => {
    const { onChange } = picker({ value: { ...empty, mode: "camera" }, cameras });
    await userEvent.selectOptions(screen.getByLabelText("Camera"), "c2");
    expect(onChange).toHaveBeenCalledWith({ ...empty, mode: "camera", cameraId: "c2" });
  });

  it("switching to 'pick on the map' hides the camera select and shows the map", async () => {
    const onChange = vi.fn();
    const { rerender } = render(<LocationPicker value={{ ...empty, mode: "camera" }} onChange={onChange} cameras={cameras} errors={{}} />);
    await userEvent.click(screen.getByRole("radio", { name: /Pick on the map/ }));
    expect(onChange).toHaveBeenCalledWith({ ...empty, mode: "coords" });
    rerender(<LocationPicker value={{ ...empty, mode: "coords" }} onChange={onChange} cameras={cameras} errors={{}} />);
    expect(screen.queryByLabelText("Camera")).toBeNull();
    expect(await screen.findByTestId("fake-map")).toBeInTheDocument();
  });

  it("a missing camera choice is reported against the camera field, not lat/lng", () => {
    picker({ value: { ...empty, mode: "camera" }, cameras, errors: { camera: "Choose a camera, or switch to entering coordinates." } });
    expect(screen.getByLabelText("Camera")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("Choose a camera, or switch to entering coordinates.")).toBeInTheDocument();
  });

  it("disables the mode switch and the camera select together", () => {
    picker({ value: { ...empty, mode: "camera" }, cameras, disabled: true });
    expect(screen.getByRole("radio", { name: "A saved camera" })).toBeDisabled();
    expect(screen.getByLabelText("Camera")).toBeDisabled();
  });
});
