import { defineConfig } from "vite";
import type { NextFunction, Request, Response } from "express";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import compression from "compression";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { brotliCompressSync } from "node:zlib";
import { request as httpRequest } from "node:http";
import type { OutgoingHttpHeaders } from "node:http";

const apiProxy = {
  "/api": "http://127.0.0.1:3000",
  "/icons": "http://127.0.0.1:3000",
};

export default defineConfig(({ isSsrBuild }) => ({
  plugins: [
    react(),
    tailwindcss(),
    !isSsrBuild && {
      name: "precompress-assets",
      writeBundle({ dir }, bundle) {
        if (!dir) return;
        for (const name of Object.keys(bundle)) {
          if (!/^assets\/[^/]+\.(js|css)$/.test(name)) continue;
          const path = join(dir, name);
          writeFileSync(`${path}.br`, brotliCompressSync(readFileSync(path)));
        }
      },
    },
    {
      name: "preview-compression",
      configurePreviewServer(server) {
        // The orb portal serves the preview; delegate the landing document to
        // the API server so previews exercise the same SSR path as production.
        server.middlewares.use((req, res, next) => {
          if (req.method !== "GET" && req.method !== "HEAD") return next();
          const requestUrl = req.url ?? "/";
          let pathname: string;
          try {
            pathname = new URL(requestUrl, "http://preview.local").pathname;
          } catch {
            return next();
          }
          if (pathname !== "/") return next();
          const proxy = httpRequest(
            {
              host: "127.0.0.1",
              port: 3000,
              method: req.method,
              path: requestUrl,
              headers: req.headers,
            },
            (upstream) => {
              res.writeHead(
                upstream.statusCode ?? 502,
                upstream.headers as OutgoingHttpHeaders,
              );
              upstream.pipe(res);
            },
          );
          proxy.on("error", () => {
            if (!res.headersSent) next();
            else res.destroy();
          });
          req.pipe(proxy);
        });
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
  publicDir: isSsrBuild ? false : "public",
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
  ...(isSsrBuild
    ? {
        // Bundle only the icons we render instead of loading the entire library on first request.
        ssr: { noExternal: ["lucide-react"] },
        build: {
          rollupOptions: {
            output: {
              entryFileNames: "entry-server.js",
              chunkFileNames: "chunks/[name]-[hash].js",
              assetFileNames: "assets/[name]-[hash][extname]",
            },
          },
        },
      }
    : {}),
}));
