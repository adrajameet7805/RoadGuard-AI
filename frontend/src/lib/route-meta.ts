/**
 * route-meta.ts — single source of truth for per-page SEO metadata.
 *
 * Used two ways:
 *  1. Client-side, by <SeoManager> (src/components/SeoManager.tsx), which
 *     updates document.title/meta tags on every client-side navigation.
 *  2. Build-time, by scripts/prerender.mjs, which writes these same tags
 *     directly into the static HTML for the landing page ("/") so search
 *     crawlers and social-link unfurlers see correct tags WITHOUT running
 *     any JavaScript.
 *
 * Deliberately plain data with no React/JSX imports, so it can be reused
 * from the plain Node prerender script without pulling in a renderer.
 */

export const SITE_URL = "https://roadguard-ai.example.com"; // replace with your real deployed domain

export interface RouteMeta {
  title: string;
  description: string;
  path: string;
}

export const routeMeta: Record<string, RouteMeta> = {
  "/": {
    path: "/",
    title: "RoadGuard AI — real-time, explainable road accident detection",
    description:
      "RoadGuard AI watches dashcam or CCTV footage, tracks every vehicle, and flags likely accidents in real time with an explainable confidence score — built entirely on free, open-source tools.",
  },
  "/dashboard": {
    path: "/dashboard",
    title: "Overview — RoadGuard AI",
    description: "Live KPIs, severity breakdown, and recent accident alerts in one view.",
  },
  "/live": {
    path: "/live",
    title: "Live Monitoring — RoadGuard AI",
    description: "Watch accident detection happen frame by frame with real-time alerts.",
  },
  "/map": {
    path: "/map",
    title: "Incident Map — RoadGuard AI",
    description: "Clustered and heatmapped view of where detected accidents are occurring.",
  },
  "/incidents": {
    path: "/incidents",
    title: "Incidents — RoadGuard AI",
    description: "Search, filter, and review every incident RoadGuard AI has logged.",
  },
  "/analytics": {
    path: "/analytics",
    title: "Analytics — RoadGuard AI",
    description: "Peak accident hours, hotspot locations, and detection accuracy metrics.",
  },
  "/reports": {
    path: "/reports",
    title: "Reports — RoadGuard AI",
    description: "Preview and export PDF/CSV incident and analytics reports from verified database records.",
  },
  "/upload": {
    path: "/upload",
    title: "Upload & Analyze — RoadGuard AI",
    description: "Upload a dashcam or CCTV clip and watch RoadGuard AI analyze it in real time.",
  },
  "/settings": {
    path: "/settings",
    title: "Settings — RoadGuard AI",
    description: "Tune detection sensitivity and alert preferences.",
  },
  "/about": {
    path: "/about",
    title: "Help & Documentation — RoadGuard AI",
    description: "Architecture, methodology, and known limitations of the RoadGuard AI accident detection pipeline.",
  },
  "/login": {
    path: "/login",
    title: "Sign in — RoadGuard AI",
    description: "Sign in to RoadGuard AI to review traffic incidents and manage alerts.",
  },
  "/users": {
    path: "/users",
    title: "Users & Roles — RoadGuard AI",
    description: "Manage operator, viewer, and administrator accounts for RoadGuard AI.",
  },
};

export const defaultMeta: RouteMeta = routeMeta["/"];

/** JSON-LD structured data for the landing page only — a SoftwareApplication
 * entry is the correct schema.org type for a tool like this (not Organization
 * or Product), and we only claim what's actually true (free, no rating fabricated). */
export const landingJsonLd = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: "RoadGuard AI",
  applicationCategory: "SecurityApplication",
  operatingSystem: "Any (runs in a web browser; backend requires Python)",
  description: routeMeta["/"].description,
  offers: {
    "@type": "Offer",
    price: "0",
    priceCurrency: "USD",
  },
};
