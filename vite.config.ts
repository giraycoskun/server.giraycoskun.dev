import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    proxy: { "/api": "http://127.0.0.1:3000" },
    // Pre-transform the home page's module chain while the dev server is
    // starting, so the first visitor does not wait on transform time on top
    // of network round trips.
    warmup: { clientFiles: ["/src/main.tsx", "/src/App.tsx", "/src/data/data.ts", "/src/index.css"] },
  },
  // Discover these eagerly instead of on first request, so a cold start
  // pre-bundles once instead of re-bundling and reloading mid-navigation.
  optimizeDeps: { include: ["react", "react-dom", "react-router-dom", "lucide-react"] },
});
