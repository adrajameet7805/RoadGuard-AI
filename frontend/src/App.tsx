import { Suspense, lazy } from "react";
import { Routes, Route } from "react-router-dom";
import { SeoManager } from "@/components/SeoManager";
import { RouteLoadingFallback } from "@/components/RouteLoadingFallback";
import { Landing } from "@/pages/Landing";

// The dashboard shell (sidebar/topbar) AND every internal page are
// lazy-loaded: the landing page's JS bundle (what a first-time visitor and
// every search crawler downloads) stays small and free of Leaflet,
// Recharts, framer-motion (pulled in by the shell's ToastProvider), and
// the dashboard's data-fetching code. This also means pages that import
// browser-only libraries (Leaflet) are never evaluated during the
// build-time SSR prerender pass, since that pass only renders the "/" route.
const AppShell = lazy(() => import("@/components/layout/AppShell").then((m) => ({ default: m.AppShell })));
const Dashboard = lazy(() => import("@/pages/Dashboard").then((m) => ({ default: m.Dashboard })));
const LiveMonitoring = lazy(() => import("@/pages/LiveMonitoring").then((m) => ({ default: m.LiveMonitoring })));
const IncidentMap = lazy(() => import("@/pages/IncidentMap").then((m) => ({ default: m.IncidentMap })));
const Incidents = lazy(() => import("@/pages/Incidents").then((m) => ({ default: m.Incidents })));
const Analytics = lazy(() => import("@/pages/Analytics").then((m) => ({ default: m.Analytics })));
const Reports = lazy(() => import("@/pages/Reports").then((m) => ({ default: m.Reports })));
const Upload = lazy(() => import("@/pages/Upload").then((m) => ({ default: m.Upload })));
const Settings = lazy(() => import("@/pages/Settings").then((m) => ({ default: m.Settings })));
const About = lazy(() => import("@/pages/About").then((m) => ({ default: m.About })));

export function App() {
  return (
    <>
      <SeoManager />
      <Routes>
        {/* Marketing landing page: its own layout, no sidebar/topbar, eagerly
            bundled and the only route that gets static-prerendered. */}
        <Route path="/" element={<Landing />} />

        {/* Everything below shares the dashboard shell and is code-split.
            The shell itself is wrapped in its own Suspense so navigating
            from Landing into the app shows a full-page loading fallback
            exactly once, while the shell chunk downloads. */}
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
            path="/map"
            element={<Suspense fallback={<RouteLoadingFallback />}><IncidentMap /></Suspense>}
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
            path="/reports"
            element={<Suspense fallback={<RouteLoadingFallback />}><Reports /></Suspense>}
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
            path="/about"
            element={<Suspense fallback={<RouteLoadingFallback />}><About /></Suspense>}
          />
        </Route>
      </Routes>
    </>
  );
}
