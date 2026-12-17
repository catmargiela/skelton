// Web app build: sources in web/, output in dist/web (served by `skelton ui`).
// In development (`npm run dev:web`), /api is forwarded to a running `skelton ui --no-open`.
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: "web",
  base: "./",
  plugins: [react(), tailwindcss()],
  // One bundle is fine: it is read from the local disk, never downloaded over a network.
  build: { outDir: "../dist/web", emptyOutDir: true, chunkSizeWarningLimit: 1500 },
  server: { host: "127.0.0.1", proxy: { "/api": "http://127.0.0.1:4747" } },
});
