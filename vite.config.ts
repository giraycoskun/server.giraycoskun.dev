import { defineConfig } from "vite";
import type { NextFunction, Request, Response } from "express";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import compression from "compression";

const apiProxy = {
  "/api": "http://127.0.0.1:3000",
  "/icons": "http://127.0.0.1:3000",
};

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: "preview-compression",
      configurePreviewServer(server) {
        const compress = compression();
        server.middlewares.use((req, res, next) => {
          compress(
            req as unknown as Request,
            res as unknown as Response,
            next as NextFunction,
          );
        });
      },
    },
  ],
  server: {
    proxy: apiProxy,
    // Pre-transform the home page's module chain while the dev server is
    // starting, so the first visitor does not wait on transform time on top
    // of network round trips.
    warmup: { clientFiles: ["/src/main.tsx", "/src/App.tsx", "/src/data/data.ts", "/src/index.css"] },
  },
  preview: {
    proxy: apiProxy,
  },
  // Discover these eagerly instead of on first request, so a cold start
  // pre-bundles once instead of re-bundling and reloading mid-navigation.
  optimizeDeps: { include: ["react", "react-dom", "react-router-dom", "lucide-react"] },
});
