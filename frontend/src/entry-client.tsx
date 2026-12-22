import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { App } from "./App";
import "@fontsource-variable/inter";
import "./styles/index.css";

const rootEl = document.getElementById("root")!;

const tree = (
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>
);

// Only the landing page ("/") is build-time prerendered (see
// scripts/prerender.mjs) — its static HTML is real markup, so React must
// hydrate it rather than throw it away and re-render, or we lose the fast
// first paint prerendering exists to provide. Every other route is a plain
// client-rendered SPA (code-split per route — see App.tsx), so for those
// the root div is empty on load and a normal render is correct.
if (window.location.pathname === "/" && rootEl.hasChildNodes()) {
  ReactDOM.hydrateRoot(rootEl, tree);
} else {
  ReactDOM.createRoot(rootEl).render(tree);
}
