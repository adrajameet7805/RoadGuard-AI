import type { ReactNode } from "react";
import { Link, Navigate, Outlet, useLocation } from "react-router-dom";
import { ShieldAlert } from "lucide-react";
import { RouteLoadingFallback } from "@/components/RouteLoadingFallback";
import { Card } from "@/components/ui/Card";
import { useAuth } from "@/hooks/useAuth";
import { isSafeRedirectPath, type UserRole } from "@/lib/auth";

interface Props {
  requiredRole?: UserRole;
  children?: ReactNode;
}

export function ProtectedRoute({ requiredRole, children }: Props) {
  const { authEnabled, statusChecked, loading, user, sessionExpired, hasRole } = useAuth();
  const location = useLocation();

  if (!statusChecked || loading) {
    return <RouteLoadingFallback />;
  }

  if (authEnabled && !user) {
    const dest = isSafeRedirectPath(`${location.pathname}${location.search}`, "/dashboard");
    const params = new URLSearchParams();
    if (dest !== "/dashboard") params.set("redirect", dest);
    if (sessionExpired) params.set("expired", "1");
    const qs = params.toString();
    return <Navigate to={qs ? `/login?${qs}` : "/login"} replace />;
  }

  if (authEnabled && requiredRole && !hasRole(requiredRole)) {
    return (
      <div className="mx-auto max-w-md py-12">
        <Card className="flex flex-col items-center gap-3 text-center">
          <ShieldAlert className="size-7 text-danger-text" aria-hidden="true" />
          <h1 className="text-lg font-semibold text-fg">Access restricted</h1>
          <p className="text-sm text-fg-2">
            Your account ({user?.role}) does not have the required <code className="text-fg">{requiredRole}</code> permission for this page.
          </p>
          <Link to="/dashboard" className="text-sm font-medium text-primary-text hover:underline">
            Return to Overview
          </Link>
        </Card>
      </div>
    );
  }

  return children ? <>{children}</> : <Outlet />;
}
