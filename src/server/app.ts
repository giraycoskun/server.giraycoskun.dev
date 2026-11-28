import express from "express";
import type { Request, Response, NextFunction } from "express";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { z, ZodError } from "zod";
import { configSchema, exportSchema, configCategories } from "../data/catalog.ts";
import type { DashboardConfig, CatalogEntry } from "../data/catalog.ts";
import { Store } from "./store.ts";
import { getNetworkInfo } from "./network-info.ts";
import { isLocalNetwork } from "./client-network.ts";

export function createApp(
  store: Store,
  options: { origin: string; staticDir?: string; trustProxy?: string },
) {
  const app = express();
  const origin = new URL(options.origin).origin;
  const secure = origin.startsWith("https:");
  const cookieName = secure ? "__Host-dashboard" : "dashboard";
  const icons = readdirSync(resolve("public"))
    .filter((file) => /^[\w-]+\.(svg|png)$/.test(file))
    .sort();
  const cookie = (req: Request) =>
    req.headers.cookie
      ?.split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${cookieName}=`))
      ?.slice(cookieName.length + 1) ?? "";
  const authenticated = (req: Request) => store.authenticated(cookie(req));
  const cookieOptions = {
    httpOnly: true,
    secure,
    sameSite: "strict" as const,
    path: "/",
  };
  app.disable("x-powered-by");
  if (options.trustProxy)
    app.set(
      "trust proxy",
      options.trustProxy.split(",").map((value) => value.trim()),
    );
  app.use((_req, res, next) => {
    res.set({
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "X-Frame-Options": "DENY",
    });
    next();
  });
  app.use("/api", (_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  });
  const sameOrigin = (req: Request) => {
    const header = req.headers.origin;
    if (!header) return false;
    if (header === origin) return true;
    // Vite's proxy rewrites Host to the upstream, so the portal supplies the
    // browser-facing host in X-Forwarded-Host. Nginx preserves Host instead.
    const forwarded = req.headers["x-forwarded-host"];
    const host = (Array.isArray(forwarded) ? forwarded[0] : forwarded)
      ?.split(",")[0]
      .trim() || req.headers.host;
    const forwardedProto = req.headers["x-forwarded-proto"];
    const proto = (Array.isArray(forwardedProto) ? forwardedProto[0] : forwardedProto)
      ?.split(",")[0]
      .trim() || req.protocol;
    try {
      const parsed = new URL(header);
      return parsed.host === host && parsed.protocol === `${proto}:`;
    } catch {
      return false;
    }
  };
  app.use("/api", (req, res, next) => {
    if (
      !["GET", "HEAD"].includes(req.method) &&
      (!sameOrigin(req) || !req.is("application/json"))
    ) {
      res
        .status(403)
        .json({ error: "Request origin or content type rejected." });
      return;
    }
    next();
  });
  app.use(express.json({ limit: "1mb" }));

  const requireAdmin = (req: Request, res: Response, next: NextFunction) => {
    if (!authenticated(req)) {
      res.status(401).json({ error: "Sign in to continue." });
      return;
    }
    next();
  };
  const validate = (input: unknown) => {
    const config = configSchema.parse(input);
    const used = [
      config.settings.logo,
      config.settings.favicon,
      ...config.services.map((entry) => entry.icon),
      ...config.projects.map((entry) => entry.icon),
    ];
    if (used.some((icon) => !icons.includes(icon)))
      throw new Error("UNKNOWN_ICON");
    return config;
  };

  app.get("/api/health", (_req, res) => {
    store.read();
    res.json({ status: "ok" });
  });
  app.get("/api/session", (req, res) =>
    res.json({
      authenticated: authenticated(req),
      configured: store.hasAdmin(),
    }),
  );
  const attempts = new Map<string, { count: number; until: number }>();
  app.post("/api/login", async (req, res) => {
    const { password } = z
      .object({ password: z.string().min(1).max(1024) })
      .parse(req.body);
    const now = Date.now();
    for (const [key, value] of attempts)
      if (value.until <= now) attempts.delete(key);
    const key = req.ip ?? "unknown";
    const attempt = attempts.get(key) ?? {
      count: 0,
      until: now + 15 * 60 * 1000,
    };
    if (attempt.count >= 10 || attempts.size >= 10000) {
      res
        .set("Retry-After", "900")
        .status(429)
        .json({ error: "Too many sign-in attempts. Try again in 15 minutes." });
      return;
    }
    attempt.count++;
    attempts.set(key, attempt);
    if (!(await store.checkPassword(password))) {
      res
        .status(401)
        .json({ error: "Invalid password or administrator not configured." });
      return;
    }
    attempts.delete(key);
    store.logout(cookie(req));
    res
      .cookie(cookieName, store.newSession(), {
        ...cookieOptions,
        maxAge: 8 * 60 * 60 * 1000,
      })
      .json({ authenticated: true });
  });
  app.post("/api/logout", (req, res) => {
    store.logout(cookie(req));
    res.clearCookie(cookieName, cookieOptions).json({ authenticated: false });
  });

  app.get("/api/dashboard", (req, res) => {
    const record = store.read();
    const admin = authenticated(req);
    // Services that only have a local address exist for LAN/Tailscale
    // viewers and signed-in admins; the public internet sees nothing of them.
    const localOnly = (entry: CatalogEntry) => Boolean(entry.localUrl) && !entry.externalUrl;
    const viewerOnLocalNetwork = isLocalNetwork(req.ip);
    const filter = (entries: CatalogEntry[]) =>
      entries
        .filter(
          (entry) =>
            entry.enabled &&
            (admin ||
              (entry.visibility !== "private" &&
                !(localOnly(entry) && !viewerOnLocalNetwork))),
        )
        .map((entry) => {
          if (admin) return entry;
          // Public fields are explicitly allowlisted, including summaries with no URLs.
          // LAN/Tailscale viewers additionally get the local address of public
          // entries, so their "Open locally" button has somewhere to go.
          return {
            id: entry.id,
            title: entry.title,
            description: entry.description,
            icon: entry.icon,
            category: entry.category,
            visibility: entry.visibility,
            enabled: true,
            ...(entry.visibility === "public"
              ? {
                  externalUrl: entry.externalUrl,
                  sourceUrl: entry.sourceUrl,
                  docsUrl: entry.docsUrl,
                  ...(viewerOnLocalNetwork && entry.localUrl
                    ? { localUrl: entry.localUrl }
                    : {}),
                }
              : {}),
          };
        });
    res.json({
      ...record,
      authenticated: admin,
      config: {
        ...record.config,
        // Older stored configs predate the categories field.
        categories: configCategories(record.config),
        settings: {
          ...record.config.settings,
          privateHost: admin ? record.config.settings.privateHost : "",
          showNetwork: admin && record.config.settings.showNetwork,
        },
        services: filter(record.config.services),
        projects: filter(record.config.projects),
      },
    });
  });
  app.use("/api/admin", requireAdmin);
  app.get("/api/admin/config", (_req, res) => res.json(store.read()));
  app.get("/api/admin/icons", (_req, res) => res.json(icons));
  app.get("/api/admin/history", (_req, res) => res.json(store.history()));
  app.get("/api/admin/network", async (_req, res) =>
    res.json(await getNetworkInfo()),
  );
  app.put("/api/admin/config", (req, res) => {
    const { revision, config, imported } = z
      .object({
        revision: z.number().int().positive(),
        config: z.unknown(),
        imported: z.boolean().optional(),
      })
      .strict()
      .parse(req.body);
    const before = store.read().config;
    const checked = validate(config);
    const changed = (Object.keys(checked) as (keyof DashboardConfig)[]).filter(
      (key) => JSON.stringify(before[key]) !== JSON.stringify(checked[key]),
    );
    const saved = store.save(
      checked,
      revision,
      `${imported ? "Imported" : "Updated"}: ${changed.join(", ") || "no content changes"}`,
    );
    if (!saved) {
      res
        .status(409)
        .json({
          error:
            "Another edit was saved. Reload the latest configuration before saving again.",
        });
      return;
    }
    res.json(saved);
  });
  app.get("/api/admin/export", (_req, res) => {
    res
      .attachment("dashboard-content.json")
      .json({ schemaVersion: 1, config: store.read().config });
  });
  app.post("/api/admin/import-preview", (req, res) => {
    const file = exportSchema.parse(req.body);
    res.json({ ...file, config: validate(file.config) });
  });
  app.get("/api/admin/legacy-preview", (_req, res) => {
    const legacy = JSON.parse(
      readFileSync(new URL("../data/catalog.json", import.meta.url), "utf8"),
    );
    const entries = (items: CatalogEntry[]) =>
      items.map((entry) => ({
        ...entry,
        visibility: entry.externalUrl ? "public" : "summary",
        enabled: true,
      }));
    res.json({
      schemaVersion: 1,
      config: validate({
        ...store.read().config,
        services: entries(legacy.services),
        projects: entries(legacy.projects),
        // The old landing page hardcoded these links; keep migration complete.
        links: [
          { name: "GitHub", url: "https://github.com/giraycoskun", icon: "github" },
          { name: "LinkedIn", url: "https://linkedin.com/in/giraycoskun", icon: "linkedin" },
          { name: "CV / Resume", url: "/cv-18-11-2025.pdf", icon: "file" },
          { name: "Personal Website", url: "https://giraycoskun.com", icon: "link" },
        ],
      }),
    });
  });
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "API route not found." });
  });
  // Never serve an obsolete address snapshot, including after a deployment upgrade.
  app.get(["/network-info", "/network-info.json"], (_req, res) => {
    res.sendStatus(404);
  });
  if (options.staticDir) {
    app.use(
      express.static(resolve(options.staticDir), {
        index: false,
        dotfiles: "deny",
      }),
    );
    app.get(
      ["/", "/ports", "/commands", "/admin", "/admin/login"],
      (_req, res) => {
        res
          .set("Cache-Control", "no-cache")
          .sendFile(resolve(options.staticDir!, "index.html"));
      },
    );
    app.use((req, res, next) => {
      if (req.method === "GET" && req.accepts("html")) {
        res
          .set("Cache-Control", "no-cache")
          .sendFile(resolve(options.staticDir!, "index.html"));
        return;
      }
      next();
    });
  }
  app.use((_req, res) => {
    res.status(404).send("Not found");
  });
  app.use(
    (
      error: Error & { status?: number },
      _req: Request,
      res: Response,
      _next: NextFunction,
    ) => {
      if (res.headersSent) {
        _next(error);
        return;
      }
      if (error instanceof ZodError) {
        res
          .status(400)
          .json({
            error: error.issues
              .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
              .join("; "),
          });
        return;
      }
      if (error.message === "UNKNOWN_ICON") {
        res.status(400).json({ error: "Choose a bundled icon." });
        return;
      }
      if (error.status === 400 || error.status === 413) {
        res
          .status(error.status)
          .json({ error: "Invalid JSON or request too large." });
        return;
      }
      console.error("Request failed:", error.message);
      res
        .status(500)
        .json({ error: "The server could not complete this request." });
    },
  );
  return app;
}
