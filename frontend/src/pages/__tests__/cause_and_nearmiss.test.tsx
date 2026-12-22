import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Incidents } from "../Incidents";
import { incident, mockApi, renderPage } from "@/test/utils";

const list = (items: ReturnType<typeof incident>[]) => ({
  items,
  total: items.length,
  page: 1,
  page_size: 10,
});

describe("Probable cause & Near-miss UI", () => {
  it("hides Near-miss filter when near_miss flag is OFF", async () => {
    mockApi({
      "/api/flags": { flags: { near_miss: { enabled: false } } },
      "/api/incidents": list([incident({ id: "acc1" })]),
    });
    renderPage(<Incidents />, "/incidents");
    await screen.findByText("overlap + speed drop + sudden stop");
    expect(screen.queryByLabelText("Near-misses")).not.toBeInTheDocument();
  });

  it("shows Near-miss filter when flag is ON, renders Near-miss badge, probable causes, and hides Confirm on near-miss", async () => {
    const nm = incident({
      id: "nm-12345678",
      short_label: "speed drop",
      confidence: 25,
      severity: "Low",
      status: "unverified",
      is_near_miss: true,
      probable_causes: ["Undetermined"],
    });
    const acc = incident({
      id: "acc-12345678",
      short_label: "collision + speed drop",
      is_near_miss: false,
      probable_causes: [
        "Rear-end / sudden-deceleration impact",
        "Hard braking / stationary hazard",
      ],
    });

    mockApi({
      "/api/flags": {
        flags: {
          near_miss: { enabled: true },
          probable_cause: { enabled: true },
        },
      },
      "/api/incidents": list([acc, nm]),
      "/api/incidents/nm-12345678": nm,
      "/api/incidents/nm-12345678/history": [],
      "/api/incidents/acc-12345678": acc,
      "/api/incidents/acc-12345678/history": [],
    });

    renderPage(<Incidents />, "/incidents");
    expect(await screen.findByLabelText("Near-misses")).toBeInTheDocument();

    // Near-miss row hides the Confirm button while Accident row keeps it
    expect(screen.queryByLabelText("Confirm incident nm-12345")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Confirm incident acc-1234")).toBeInTheDocument();
    expect(screen.getByText("Near-miss")).toBeInTheDocument();

    // Open Accident detail -> multi-cause pills + Confirm accident button shown
    await userEvent.click(screen.getByRole("button", { name: /Open incident acc-1234/i }));
    expect(await screen.findByText("Rear-end / sudden-deceleration impact")).toBeInTheDocument();
    expect(screen.getByText("Hard braking / stationary hazard")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Confirm accident/i })).toBeInTheDocument();

    // Close and open Near-miss detail -> Undetermined fallback + Confirm accident hidden
    await userEvent.click(screen.getByRole("button", { name: /close/i }));
    await userEvent.click(screen.getByRole("button", { name: /Open incident nm-12345/i }));
    expect(await screen.findByText("Undetermined")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Confirm accident/i })).not.toBeInTheDocument();
    expect(screen.getByText(/never counted in confirmed accident totals/i)).toBeInTheDocument();
  });
});
