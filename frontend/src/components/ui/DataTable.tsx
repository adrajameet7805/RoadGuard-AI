import { useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, Inbox } from "lucide-react";
import { EmptyState } from "./EmptyState";
import { SkeletonRow } from "./Skeleton";
import { cn } from "@/lib/cn";

export type SortDirection = "asc" | "desc";

export interface DataColumn<T> {
  key: string;
  header: string;
  align?: "left" | "right";
  sortValue?: (row: T) => string | number | null | undefined;
  render: (row: T) => ReactNode;
  className?: string;
}

interface DataTableProps<T> {
  rows: T[];
  columns: DataColumn<T>[];
  rowKey: (row: T) => string;
  caption?: string;
  loading?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyActionLabel?: string;
  onEmptyAction?: () => void;
  onRowClick?: (row: T) => void;
  mobileCard?: (row: T) => ReactNode;
  defaultSortKey?: string;
  defaultSortDir?: SortDirection;
  className?: string;
}

/** Accessible sticky-header DataTable with client sorting, skeleton states, and optional mobile card layout. */
export function DataTable<T>({
  rows,
  columns,
  rowKey,
  caption,
  loading = false,
  emptyTitle = "No records to display",
  emptyDescription = "Nothing matched the current criteria.",
  emptyActionLabel,
  onEmptyAction,
  onRowClick,
  mobileCard,
  defaultSortKey,
  defaultSortDir = "desc",
  className,
}: DataTableProps<T>) {
  const [sortKey, setSortKey] = useState<string | null>(defaultSortKey ?? null);
  const [sortDir, setSortDir] = useState<SortDirection>(defaultSortDir);

  if (loading) {
    return (
      <div aria-busy="true" aria-label="Loading table" className={cn("rounded-md border border-line bg-card", className)}>
        {Array.from({ length: 5 }).map((_, i) => (
          <SkeletonRow key={i} />
        ))}
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <EmptyState
        icon={Inbox}
        title={emptyTitle}
        description={emptyDescription}
        actionLabel={emptyActionLabel}
        onAction={onEmptyAction}
      />
    );
  }

  const activeCol = sortKey ? columns.find((c) => c.key === sortKey) : undefined;
  const sortedRows =
    activeCol?.sortValue
      ? [...rows].sort((a, b) => {
          const av = activeCol.sortValue!(a);
          const bv = activeCol.sortValue!(b);
          if (av == null && bv == null) return 0;
          if (av == null) return 1;
          if (bv == null) return -1;
          const cmp =
            typeof av === "number" && typeof bv === "number"
              ? av - bv
              : String(av).localeCompare(String(bv), undefined, { numeric: true });
          return sortDir === "asc" ? cmp : -cmp;
        })
      : rows;

  const toggleSort = (key: string) => {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("desc");
    }
  };

  return (
    <div className={cn("rounded-md border border-line bg-card", className)}>
      {mobileCard && (
        <div className="divide-y divide-line md:hidden">
          {sortedRows.map((row) => (
            <div key={rowKey(row)} className="p-4">
              {mobileCard(row)}
            </div>
          ))}
        </div>
      )}

      <div className={cn("overflow-x-auto", mobileCard && "hidden md:block")}>
        <table className="w-full text-left text-sm">
          {caption && <caption className="sr-only">{caption}</caption>}
          <thead className="sticky top-0 z-10 border-b border-line bg-card text-xs text-muted">
            <tr>
              {columns.map((col) => {
                const sortable = Boolean(col.sortValue);
                const active = sortKey === col.key;
                const Icon = !active ? ArrowUpDown : sortDir === "asc" ? ArrowUp : ArrowDown;
                return (
                  <th
                    key={col.key}
                    scope="col"
                    aria-sort={sortable ? (active ? (sortDir === "asc" ? "ascending" : "descending") : "none") : undefined}
                    className={cn(
                      "px-4 py-3 font-medium whitespace-nowrap",
                      col.align === "right" && "text-right",
                      col.className
                    )}
                  >
                    {sortable ? (
                      <button
                        type="button"
                        onClick={() => toggleSort(col.key)}
                        className={cn(
                          "-mx-2 inline-flex items-center gap-1.5 rounded-sm px-2 py-1 hover:bg-hover",
                          active ? "text-fg" : "text-muted"
                        )}
                      >
                        {col.header}
                        <Icon className="size-3.5" aria-hidden="true" />
                      </button>
                    ) : (
                      col.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {sortedRows.map((row) => (
              <tr
                key={rowKey(row)}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                tabIndex={onRowClick ? 0 : undefined}
                onKeyDown={
                  onRowClick
                    ? (e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onRowClick(row);
                        }
                      }
                    : undefined
                }
                className={cn(
                  "transition-colors",
                  onRowClick && "cursor-pointer hover:bg-hover/60 focus-visible:bg-hover/60 focus-visible:outline-none"
                )}
              >
                {columns.map((col) => (
                  <td
                    key={col.key}
                    className={cn("px-4 py-3 align-middle", col.align === "right" && "text-right", col.className)}
                  >
                    {col.render(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
