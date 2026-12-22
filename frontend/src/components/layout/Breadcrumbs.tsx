import { Link, useLocation } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { breadcrumbsFor } from "@/lib/nav";

export function Breadcrumbs() {
  const crumbs = breadcrumbsFor(useLocation().pathname);
  return (
    <nav aria-label="Breadcrumb" className="min-w-[5rem] shrink max-[399px]:hidden">
      <ol className="flex items-center gap-1.5 text-sm">
        {crumbs.map((c, i) => {
          const last = i === crumbs.length - 1;
          return (
            <li key={c.label} className={`flex items-center gap-1.5 ${last ? "min-w-0" : "hidden sm:flex"}`}>
              {i > 0 && <ChevronRight className="hidden size-3.5 shrink-0 text-muted sm:block" aria-hidden="true" />}
              {last
                ? <span aria-current="page" className="truncate font-medium text-fg">{c.label}</span>
                : c.to
                  ? <Link to={c.to} className="text-muted hover:text-fg">{c.label}</Link>
                  : <span className="text-muted">{c.label}</span>}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
