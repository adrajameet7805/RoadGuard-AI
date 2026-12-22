// scripts/prerender.mjs — runs after both the client build (dist/) and the
// SSR build (dist-ssr/, via `vite build --ssr src/entry-server.tsx`).
//
// It renders the landing page ("/") to an HTML string in Node and splices
// that string into the already-built dist/index.html, replacing the
// <!--app-html--> placeholder. This means search crawlers and the
// Largest-Contentful-Paint metric both see real landing-page markup
// immediately, with zero JavaScript execution required — the client
// bundle then hydrates over it (see entry-client.tsx).
//
// Every other route stays a plain client-rendered SPA (see App.tsx's
// React.lazy() usage) — intentionally: those are in-app dashboard pages,
// not content pages search engines need to index, and several of them
// import browser-only libraries (Leaflet) that cannot run in Node anyway.

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");
const distIndexPath = resolve(root, "dist/index.html");
const ssrEntryPath = resolve(root, "dist-ssr/entry-server.js");

if (!existsSync(distIndexPath)) {
  console.error("prerender: dist/index.html not found — run `vite build` first.");
  process.exit(1);
}
if (!existsSync(ssrEntryPath)) {
  console.error("prerender: dist-ssr/entry-server.js not found — run `vite build --ssr src/entry-server.tsx --outDir dist-ssr` first.");
  process.exit(1);
}

const { render } = await import(pathToFileURL(ssrEntryPath).href);

const appHtml = render("/");

const template = readFileSync(distIndexPath, "utf-8");
const finalHtml = template.replace("<!--app-html-->", appHtml);

writeFileSync(distIndexPath, finalHtml, "utf-8");

console.log(`prerender: wrote ${appHtml.length.toLocaleString()} chars of static landing-page HTML into dist/index.html`);
