import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// Function form so we can tell the client build apart from the SSR build
// (`vite build --ssr src/entry-server.tsx`, used only by the landing-page
// prerender step): manualChunks is a client-bundle-only concept and Vite
// errors if you hand it to an SSR build.
export default defineConfig(({ isSsrBuild }) => ({
  plugins: [react()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    css: false,
  },
  server: {
    port: 5173,
    proxy: {
      "/api": "http://localhost:8000",
      "/media": "http://localhost:8000",
      "/ws": {
        target: "ws://localhost:8000",
        ws: true,
      },
    },
  },
  build: {
    outDir: isSsrBuild ? "dist-ssr" : "dist",
    sourcemap: false,
    // Code splitting: keep heavy, rarely-needed libs (maps, charts) out of
    // the main bundle so the landing page's LCP stays fast. Every internal
    // page is also React.lazy()-loaded (see App.tsx), so this chunking is
    // mostly about Landing's own dependency graph staying minimal.
    rollupOptions: isSsrBuild
      ? undefined
      : {
          output: {
            manualChunks: {
              vendor_react: ["react", "react-dom", "react-router-dom"],
            },
          },
        },
  },
}));
