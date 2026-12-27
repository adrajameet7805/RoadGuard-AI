import { Suspense, lazy } from "react";
import { Routes, Route } from "react-router-dom";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { SeoManager } from "@/components/SeoManager";
import { RouteLoadingFallback } from "@/components/RouteLoadingFallback";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { AuthProvider } from "@/hooks/useAuth";
import { Landing } from "@/pages/Landing";

// The dashboard shell (sidebar/topbar) AND every internal page are
// lazy-loaded: the landing page's JS bundle (what a first-time visitor and
// every search crawler downloads) stays small and free of Leaflet,
// Recharts, framer-motion (pulled in by the shell's ToastProvider), and
// the dashboard's data-fetching code. This also means pages that import
// browser-only libraries (Leaflet) are never evaluated during the
// build-time SSR prerender pass, since that pass only renders the "/" route.
const AppShell = lazy(() => import("@/components/layout/AppShell").then((m) => ({ default: m.AppShell })));
const Login = lazy(() => import("@/pages/Login").then((m) => ({ default: m.Login })));
const Dashboard = lazy(() => import("@/pages/Dashboard").then((m) => ({ default: m.Dashboard })));
const LiveMonitoring = lazy(() => import("@/pages/LiveMonitoring").then((m) => ({ default: m.LiveMonitoring })));
const ReviewQueue = lazy(() => import("@/pages/ReviewQueue").then((m) => ({ default: m.ReviewQueue })));
const NearMisses = lazy(() => import("@/pages/NearMisses").then((m) => ({ default: m.NearMisses })));
const IncidentMap = lazy(() => import("@/pages/IncidentMap").then((m) => ({ default: m.IncidentMap })));
const Hotspots = lazy(() => import("@/pages/Hotspots").then((m) => ({ default: m.Hotspots })));
const Incidents = lazy(() => import("@/pages/Incidents").then((m) => ({ default: m.Incidents })));
const Analytics = lazy(() => import("@/pages/Analytics").then((m) => ({ default: m.Analytics })));
const Evaluation = lazy(() => import("@/pages/Evaluation").then((m) => ({ default: m.Evaluation })));
const Reports = lazy(() => import("@/pages/Reports").then((m) => ({ default: m.Reports })));
const Cameras = lazy(() => import("@/pages/Cameras").then((m) => ({ default: m.Cameras })));
const AlertsCenter = lazy(() => import("@/pages/AlertsCenter").then((m) => ({ default: m.AlertsCenter })));
const SystemHealth = lazy(() => import("@/pages/SystemHealth").then((m) => ({ default: m.SystemHealth })));
const AuditLog = lazy(() => import("@/pages/AuditLog").then((m) => ({ default: m.AuditLog })));
const Privacy = lazy(() => import("@/pages/Privacy").then((m) => ({ default: m.Privacy })));
const Upload = lazy(() => import("@/pages/Upload").then((m) => ({ default: m.Upload })));
const Settings = lazy(() => import("@/pages/Settings").then((m) => ({ default: m.Settings })));
const TelegramBot = lazy(() => import("@/pages/TelegramBot").then((m) => ({ default: m.TelegramBot })));
const Users = lazy(() => import("@/pages/Users").then((m) => ({ default: m.Users })));
const About = lazy(() => import("@/pages/About").then((m) => ({ default: m.About })));
const NotFound = lazy(() => import("@/pages/NotFound").then((m) => ({ default: m.NotFound })));

export function App() {
  return (
    <AuthProvider>
      <SeoManager />
      <ErrorBoundary>
        <Routes>
        {/* Marketing landing page: its own layout, no sidebar/topbar, eagerly
            bundled and the only route that gets static-prerendered. */}
        <Route path="/" element={<Landing />} />

        {/* Standalone split-screen login route (not inside AppShell). */}
        <Route
          path="/login"
          element={<Suspense fallback={<RouteLoadingFallback />}><Login /></Suspense>}
        />

        {/* Everything below shares the dashboard shell and is guarded when
            ROADGUARD_FLAG_AUTH=true (transparent pass-through when OFF). */}
        <Route element={<ProtectedRoute />}>
          <Route element={<Suspense fallback={<RouteLoadingFallback />}><AppShell /></Suspense>}>
            <Route
              path="/dashboard"
              element={<Suspense fallback={<RouteLoadingFallback />}><Dashboard /></Suspense>}
            />
            <Route
              path="/live"
              element={<Suspense fallback={<RouteLoadingFallback />}><LiveMonitoring /></Suspense>}
            />
            <Route
              path="/review-queue"
              element={<Suspense fallback={<RouteLoadingFallback />}><ReviewQueue /></Suspense>}
            />
            <Route
              path="/near-misses"
              element={<Suspense fallback={<RouteLoadingFallback />}><NearMisses /></Suspense>}
            />
            <Route
              path="/map"
              element={<Suspense fallback={<RouteLoadingFallback />}><IncidentMap /></Suspense>}
            />
            <Route
              path="/hotspots"
              element={<Suspense fallback={<RouteLoadingFallback />}><Hotspots /></Suspense>}
            />
            <Route
              path="/incidents"
              element={<Suspense fallback={<RouteLoadingFallback />}><Incidents /></Suspense>}
            />
            <Route
              path="/analytics"
              element={<Suspense fallback={<RouteLoadingFallback />}><Analytics /></Suspense>}
            />
            <Route
              path="/evaluation"
              element={<Suspense fallback={<RouteLoadingFallback />}><Evaluation /></Suspense>}
            />
            <Route
              path="/reports"
              element={<Suspense fallback={<RouteLoadingFallback />}><Reports /></Suspense>}
            />
            <Route
              path="/cameras"
              element={<Suspense fallback={<RouteLoadingFallback />}><Cameras /></Suspense>}
            />
            <Route
              path="/alerts"
              element={<Suspense fallback={<RouteLoadingFallback />}><AlertsCenter /></Suspense>}
            />
            <Route
              path="/system-health"
              element={<Suspense fallback={<RouteLoadingFallback />}><SystemHealth /></Suspense>}
            />
            <Route
              path="/audit-log"
              element={<Suspense fallback={<RouteLoadingFallback />}><AuditLog /></Suspense>}
            />
            <Route
              path="/privacy"
              element={
                <ProtectedRoute requiredRole="admin">
                  <Suspense fallback={<RouteLoadingFallback />}><Privacy /></Suspense>
                </ProtectedRoute>
              }
            />
            <Route
              path="/upload"
              element={<Suspense fallback={<RouteLoadingFallback />}><Upload /></Suspense>}
            />
            <Route
              path="/settings"
              element={<Suspense fallback={<RouteLoadingFallback />}><Settings /></Suspense>}
            />
            <Route
              path="/telegram-bot"
              element={
                <ProtectedRoute requiredRole="admin">
                  <Suspense fallback={<RouteLoadingFallback />}><TelegramBot /></Suspense>
                </ProtectedRoute>
              }
            />
            <Route
              path="/users"
              element={
                <ProtectedRoute requiredRole="admin">
                  <Suspense fallback={<RouteLoadingFallback />}><Users /></Suspense>
                </ProtectedRoute>
              }
            />
            <Route
              path="/about"
              element={<Suspense fallback={<RouteLoadingFallback />}><About /></Suspense>}
            />
            <Route
              path="*"
              element={<Suspense fallback={<RouteLoadingFallback />}><NotFound /></Suspense>}
            />
          </Route>
        </Route>
        <Route
          path="*"
          element={<Suspense fallback={<RouteLoadingFallback />}><NotFound /></Suspense>}
        />
      </Routes>
      </ErrorBoundary>
    </AuthProvider>
  );
}
