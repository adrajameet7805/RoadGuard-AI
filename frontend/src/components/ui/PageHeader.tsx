import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";
import { cn } from "@/lib/cn";

export interface BreadcrumbSegment {
  label: string;
  to?: string;
}

interface PageHeaderProps {
  title: string;
  description?: string;
  breadcrumbs?: BreadcrumbSegment[];
  badge?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

/** Shared page header maintaining consistent visual hierarchy, readable line widths, and responsive actions. */
export function PageHeader({
  title,
  description,
  breadcrumbs,
  badge,
  actions,
  className,
}: PageHeaderProps) {
  return (
    <header className={cn("flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between", className)}>
      <div className="min-w-0">
        {breadcrumbs && breadcrumbs.length > 0 && (
          <nav aria-label="Page breadcrumb" className="mb-1.5 flex flex-wrap items-center gap-1 text-xs text-muted">
            {breadcrumbs.map((b, idx) => (
              <span key={`${b.label}-${idx}`} className="inline-flex items-center gap-1">
                {idx > 0 && <ChevronRight className="size-3" aria-hidden="true" />}
                {b.to ? (
                  <Link to={b.to} className="hover:text-fg hover:underline">
                    {b.label}
                  </Link>
                ) : (
                  <span>{b.label}</span>
                )}
              </span>
            ))}
          </nav>
        )}
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-xl font-semibold tracking-tight text-fg">{title}</h1>
          {badge}
        </div>
        {description && (
          <p className="mt-1 max-w-3xl text-sm text-fg-2 leading-relaxed">{description}</p>
        )}
      </div>
      {actions && (
        <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>
      )}
    </header>
  );
}
