import React from "react";
import { renderToString } from "react-dom/server";
import { StaticRouter } from "react-router-dom/server";
import { App } from "./App";

/**
 * render(url) — used exclusively by scripts/prerender.mjs at build time
 * (Node, not a browser) to produce the landing page's static HTML. Only
 * ever called with url="/": React Router will match the Landing route,
 * which is the only route whose component tree is safe to run in Node
 * (every other page lazy-imports browser-only libraries like Leaflet,
 * which is exactly why they're React.lazy() in App.tsx — a dynamic
 * import() is never triggered unless that route actually renders).
 */
export function render(url: string): string {
  return renderToString(
    <React.StrictMode>
      <StaticRouter location={url}>
        <App />
      </StaticRouter>
    </React.StrictMode>
  );
}

// Re-exported so the plain-Node prerender script has one source of truth
// for title/description/JSON-LD, instead of duplicating this data in a
// second file.
export { routeMeta, defaultMeta, landingJsonLd, SITE_URL } from "./lib/route-meta";
