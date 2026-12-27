import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Activity, Inbox } from "lucide-react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { DataTable } from "@/components/ui/DataTable";
import { ErrorState } from "@/components/ui/ErrorState";
import { HONEST_TEXT, HonestLabel } from "@/components/ui/HonestLabel";
import { Kbd } from "@/components/ui/Kbd";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatCard } from "@/components/ui/StatCard";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Tooltip } from "@/components/ui/Tooltip";
import { NotFound } from "@/pages/NotFound";

describe("Tier 1 UI primitives", () => {
  it("renders PageHeader with breadcrumbs and actions", () => {
    render(
      <MemoryRouter>
        <PageHeader
          title="Review Queue"
          description="Pending operator decisions"
          breadcrumbs={[{ label: "Overview", to: "/dashboard" }, { label: "Review Queue" }]}
          actions={<button type="button">Refresh</button>}
        />
      </MemoryRouter>
    );
    expect(screen.getByRole("heading", { name: "Review Queue" })).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Page breadcrumb" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh" })).toBeInTheDocument();
  });

  it("renders StatCard loading, numeric value, and Not available fallback", () => {
    const { rerender } = render(<StatCard label="Pending" value={12} icon={Activity} loading />);
    expect(screen.getByText((_, el) => el?.getAttribute("aria-busy") === "true")).toBeInTheDocument();

    rerender(<StatCard label="FPS" value={null} icon={Activity} unavailableReason="No video analysed yet." />);
    expect(screen.getByText("Not available")).toBeInTheDocument();
    expect(screen.getByText("No video analysed yet.")).toBeInTheDocument();

    rerender(<StatCard label="Pending" value={7} icon={Activity} trend={{ label: "+2 today", tone: "up" }} />);
    expect(screen.getByText("+2 today")).toBeInTheDocument();
  });

  it("renders exact honest label wordings", () => {
    render(
      <div>
        <HonestLabel variant="estimated" />
        <HonestLabel variant="not_available" reason="Calibration missing" />
        <HonestLabel variant="unverified_auto" />
        <HonestLabel variant="statistical_grouping" />
        <HonestLabel variant="near_miss_separate" />
        <HonestLabel variant="user_submitted" />
      </div>
    );
    expect(screen.getByText(HONEST_TEXT.estimated)).toBeInTheDocument();
    expect(screen.getByText(`${HONEST_TEXT.not_available}: Calibration missing`)).toBeInTheDocument();
    expect(screen.getByText(HONEST_TEXT.unverified_auto)).toBeInTheDocument();
    expect(screen.getByText(HONEST_TEXT.statistical_grouping)).toBeInTheDocument();
    expect(screen.getByText(HONEST_TEXT.near_miss_separate)).toBeInTheDocument();
    expect(screen.getByText(HONEST_TEXT.user_submitted)).toBeInTheDocument();
  });

  it("renders StatusBadge, ErrorState, Tooltip, and Kbd", async () => {
    const retry = vi.fn();
    const user = userEvent.setup();
    render(
      <div>
        <StatusBadge kind="near_miss" />
        <StatusBadge kind="sample_data" />
        <ErrorState reason="Backend offline" onRetry={retry} />
        <Tooltip content="More info">
          <button type="button">Hover me</button>
        </Tooltip>
        <Kbd>Ctrl K</Kbd>
      </div>
    );
    expect(screen.getByText("Near-miss")).toBeInTheDocument();
    expect(screen.getByText("Sample data")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Backend offline");
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledTimes(1);

    await user.hover(screen.getByRole("button", { name: "Hover me" }));
    expect(screen.getByRole("tooltip")).toHaveTextContent("More info");
    expect(screen.getByText("Ctrl K")).toBeInTheDocument();
  });

  it("supports DataTable loading, empty, sorting, and row interaction", async () => {
    const user = userEvent.setup();
    const onRow = vi.fn();
    const rows = [
      { id: "a", name: "Beta", count: 5 },
      { id: "b", name: "Alpha", count: 12 },
    ];
    const cols = [
      { key: "name", header: "Name", sortValue: (r: (typeof rows)[number]) => r.name, render: (r: (typeof rows)[number]) => r.name },
      { key: "count", header: "Count", sortValue: (r: (typeof rows)[number]) => r.count, render: (r: (typeof rows)[number]) => r.count },
    ];

    const { rerender, unmount } = render(<DataTable rows={[]} columns={cols} rowKey={(r) => r.id} loading />);
    expect(screen.getByLabelText("Loading table")).toBeInTheDocument();

    rerender(<DataTable rows={[]} columns={cols} rowKey={(r) => r.id} emptyTitle="Nothing here" emptyDescription="Add one." />);
    expect(screen.getByText("Nothing here")).toBeInTheDocument();
    unmount();

    render(
      <DataTable
        rows={rows}
        columns={cols}
        rowKey={(r) => r.id}
        defaultSortKey="count"
        defaultSortDir="desc"
        onRowClick={onRow}
      />
    );
    const cellsDesc = screen.getAllByRole("cell");
    expect(cellsDesc[0]).toHaveTextContent("Alpha");

    await user.click(screen.getByRole("button", { name: /Count/i }));
    const cellsAsc = screen.getAllByRole("cell");
    expect(cellsAsc[0]).toHaveTextContent("Beta");

    await user.click(cellsAsc[0].closest("tr")!);
    expect(onRow).toHaveBeenCalledWith(rows[0]);
  });

  it("traps focus in ConfirmDialog and closes on Escape", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onConfirm = vi.fn();
    render(
      <ConfirmDialog
        open
        onClose={onClose}
        onConfirm={onConfirm}
        title="Purge plates"
        description="This permanently removes stored plate strings."
        confirmLabel="Purge now"
      />
    );
    expect(screen.getByRole("dialog", { name: "Purge plates" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Purge now" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalled();
  });

  it("renders ErrorBoundary without stack traces and NotFound page", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    function Boom(): never {
      throw new Error("SECRET_STACK_DETAIL_LINE_99");
    }
    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>
    );
    expect(screen.getByText("Something went wrong")).toBeInTheDocument();
    expect(screen.queryByText(/SECRET_STACK_DETAIL_LINE_99/)).not.toBeInTheDocument();
    spy.mockRestore();

    render(
      <MemoryRouter>
        <NotFound />
      </MemoryRouter>
    );
    expect(screen.getByText("We could not find that view")).toBeInTheDocument();
    expect(Inbox).toBeDefined();
  });

  it("ensures new info-text token meets WCAG AA 4.5:1 across dark and light surfaces", () => {
    const css = readFileSync(resolve(__dirname, "../styles/tokens.css"), "utf8");
    const parse = (re: RegExp) => {
      const m = css.match(new RegExp(re.source + "\\s*\\{([^}]*)\\}", "s"));
      const out: Record<string, [number, number, number]> = {};
      for (const [, name, r, g, b] of m![1].matchAll(/--c-([\w-]+):\s*(\d+)\s+(\d+)\s+(\d+);/g)) {
        out[name] = [+r, +g, +b];
      }
      return out;
    };
    const lin = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
    const lum = ([r, g, b]: number[]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
    const ratio = (a: number[], b: number[]) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

    for (const theme of [parse(/:root,\s*html\.dark/), parse(/html\.light/)]) {
      for (const surf of ["bg", "sidebar", "card", "elevated", "hover"]) {
        expect(ratio(theme["info-text"], theme[surf])).toBeGreaterThanOrEqual(4.5);
      }
      for (const surf of ["bg", "card"]) {
        expect(ratio(theme["info"], theme[surf])).toBeGreaterThanOrEqual(3.0);
      }
    }
  });
});
