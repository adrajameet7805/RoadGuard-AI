import { Link } from "react-router-dom";
import { ArrowLeft, Compass } from "lucide-react";
import { Card } from "@/components/ui/Card";

export function NotFound() {
  return (
    <div className="mx-auto flex min-h-[60vh] max-w-lg items-center justify-center px-4 py-12">
      <Card className="w-full text-center">
        <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-elevated">
          <Compass className="size-6 text-info-text" aria-hidden="true" />
        </div>
        <p className="mt-3 text-xs font-semibold uppercase tracking-wider text-muted">404 · Page not found</p>
        <h1 className="mt-1 text-xl font-semibold text-fg">We could not find that view</h1>
        <p className="mt-2 text-sm text-fg-2">
          Check the address or return to the RoadGuard AI dashboard.
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <Link
            to="/dashboard"
            className="inline-flex h-9 items-center gap-1.5 rounded-sm bg-primary-solid px-4 text-sm font-medium text-on-solid hover:bg-primary-solid-hover"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            Back to Overview
          </Link>
        </div>
      </Card>
    </div>
  );
}
