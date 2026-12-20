import express from "express";
import type { Request, Response, NextFunction } from "express";
import compression from "compression";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { randomBytes } from "node:crypto";
import { z, ZodError } from "zod";
import {
  CUSTOM_ICON_PREFIX,
  MAX_ICON_BYTES,
  configSchema,
  exportSchema,
  configCategories,
  configMachines,
  configNetworks,
} from "../data/catalog.ts";
import { iconUrl } from "../data/catalog-shared.ts";
import type { ClientLocation } from "../data/catalog-shared.ts";
import type {
  DashboardConfig,
  DashboardData,
  CatalogEntry,
} from "../data/catalog.ts";
import { Store } from "./store.ts";
import { attachMonitorStatuses, getUptimeKumaMonitors } from "./uptime-kuma.ts";
import { isLocalNetwork } from "./client-network.ts";

const ICON_NAME = /^[\w-]+\.(svg|png)$/;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const uploadIconSchema = z.object({
  filename: z.string().trim().min(1).max(200),
  data: z.string().min(1).max(700_000),
}).strict();

function validateIconUpload(filename: string, data: string) {
  const ext = /\.([A-Za-z0-9]+)$/.exec(filename)?.[1].toLowerCase();
  if (ext !== "svg" && ext !== "png")
    return { error: "Upload an SVG or PNG icon." } as const;
  if (!BASE64.test(data))
    return { error: "The icon file is not valid base64 data." } as const;
  const content = Buffer.from(data, "base64");
  if (!content.length)
    return { error: "The icon file is empty." } as const;
  if (content.length > MAX_ICON_BYTES)
    return { error: "Choose an icon smaller than 512 KB." } as const;
  if (ext === "png") {
    if (!content.subarray(0, 8).equals(PNG_SIGNATURE))
      return { error: "The uploaded file is not a valid PNG image." } as const;
    return { ext, mime: "image/png", content } as const;
  }
  const text = content.toString("utf8");
  if (!Buffer.from(text, "utf8").equals(content) || !/<svg[\s>]/i.test(text))
    return { error: "The uploaded file is not a valid SVG image." } as const;
  if (/<\s*script\b|<\s*foreignObject\b|<!ENTITY\b|javascript\s*:|[\s"'/]on[a-z]+\s*=/i.test(text))
    return {
      error: "SVG icons cannot contain scripts or event handlers.",
    } as const;
  return { ext, mime: "image/svg+xml", content } as const;
}

type SsrEntry = {
  render(
    url: string,
    data: DashboardData,
    location: ClientLocation,
    year: number,
  ): string;
};

const SSR_HEAD_MARKER = "<!--ssr-head-->";

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);
}

function serializeInlineJson(value: unknown) {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function renderSsrDocument(
  template: string,
  markup: string,
  data: DashboardData,
  location: ClientLocation,
  year: number,
) {
  const root = '<div id="root"></div>';
  if (!template.includes(root))
    throw new Error("index.html is missing the root container.");
  if (!template.includes(SSR_HEAD_MARKER))
    throw new Error("index.html is missing the SSR head marker.");
  const titlePattern = /<title>[\s\S]*?<\/title>/;
  if (!titlePattern.test(template))
    throw new Error("index.html is missing the title element.");
  const iconPattern = /<link\b(?=[^>]*\brel="icon")[^>]*>/;
  const iconTag = template.match(iconPattern)?.[0];
  if (!iconTag || !/\bhref="[^"]*"/.test(iconTag))
    throw new Error("index.html is missing the icon link href.");
  const settings = data.config.settings;
  const dataScript = `<script id="__SSR_DATA__" type="application/json">${serializeInlineJson(
    { data, location, year },
  )}</script>`;
  let html = template.replace(root, () => `<div id="root">${markup}</div>`);
  html = html.replace(titlePattern, () =>
    `<title>${escapeHtml(settings.title)}</title>`,
  );
  html = html.replace(iconPattern, (tag) =>
    tag.replace(
      /\bhref="[^"]*"/,
      () => `href="${escapeHtml(iconUrl(settings.favicon))}"`,
    ),
  );
  return html.replace(SSR_HEAD_MARKER, () => dataScript);
}

function recordTiming(res: Response, name: string, start: number) {
  const duration = (performance.now() - start).toFixed(2);
  res.append("Server-Timing", `${name};dur=${duration}`);
}

function iconBaseName(filename: string) {
  return (
    filename
      .replace(/\.[^.]+$/, "")
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^\w-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "icon"
  );
}

export function createApp(
  store: Store,
  options: {
    origin: string;
    staticDir?: string;
    ssrDir?: string;
    trustProxy?: string;
  },
) {
  const app = express();
  if (options.staticDir && options.ssrDir) {
    const ssrRelative = relative(
      resolve(options.staticDir),
      resolve(options.ssrDir),
    );
    if (!ssrRelative.startsWith("..") && !isAbsolute(ssrRelative))
      throw new Error("SSR output must live outside the static directory.");
  }
  const origin = new URL(options.origin).origin;
  const secure = origin.startsWith("https:");
  const cookieName = secure ? "__Host-dashboard" : "dashboard";
  const bundledIcons = readdirSync(resolve("public"))
    .filter((file) => ICON_NAME.test(file))
    .sort();
  const listIcons = () => [
    ...bundledIcons,
    ...store.iconNames().filter((name) => !bundledIcons.includes(name)),
  ];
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
  app.use(compression());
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
  // Forwarded headers are spoofable, so only honor them when the request's
  // direct peer is a trusted proxy: one of the configured TRUSTED_PROXIES, or
  // loopback (the on-host Vite/portal dev proxy; anything already on the host
  // bypasses the app entirely anyway). Remote clients and unconfigured proxies
  // get their client-supplied forwarded headers ignored.
  const trustedProxies = (options.trustProxy ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  const peerIsTrustedProxy = (req: Request) => {
    const peer = (req.socket.remoteAddress ?? "").replace(/^::ffff:/, "");
    if (peer === "::1" || /^127\./.test(peer)) return true;
    return trustedProxies.some((entry) => {
      if (entry === peer) return true;
      const [base, bits] = entry.split("/");
      if (!bits || base.includes(":") || peer.includes(":")) return false;
      const toLong = (ip: string) =>
        ip
          .split(".")
          .reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
      const mask = bits === "0" ? 0 : (~0 << (32 - Number(bits))) >>> 0;
      return (toLong(peer) & mask) === (toLong(base) & mask);
    });
  };
  const firstHeaderValue = (value: string | string[] | undefined) => {
    const raw = Array.isArray(value) ? value[0] : value;
    return raw?.split(",")[0].trim() || undefined;
  };
  // Vite's proxy rewrites Host to the upstream, so the portal supplies the
  // browser-facing host in X-Forwarded-Host. Nginx preserves Host instead.
  const requestHost = (req: Request) =>
    (peerIsTrustedProxy(req)
      ? firstHeaderValue(req.headers["x-forwarded-host"])
      : undefined) ?? firstHeaderValue(req.headers.host);
  const requestProtocol = (req: Request) =>
    (peerIsTrustedProxy(req)
      ? firstHeaderValue(req.headers["x-forwarded-proto"])
      : undefined) ?? req.protocol;
  const sameOrigin = (req: Request) => {
    const header = req.headers.origin;
    if (!header) return false;
    if (header === origin) return true;
    try {
      const parsed = new URL(header);
      return (
        parsed.host === requestHost(req) &&
        parsed.protocol === `${requestProtocol(req)}:`
      );
    } catch {
      return false;
    }
  };
  const requestLocation = (req: Request): ClientLocation => {
    const canonical = new URL(origin);
    const host = requestHost(req);
    if (host && host.toLowerCase() === canonical.host.toLowerCase())
      return { origin: canonical.origin, hostname: canonical.hostname };
    try {
      const parsed = new URL(`${requestProtocol(req)}://${host ?? canonical.host}`);
      return { origin: parsed.origin, hostname: parsed.hostname };
    } catch {
      return { origin: canonical.origin, hostname: canonical.hostname };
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
    if (used.some((icon) => !bundledIcons.includes(icon) && !store.hasIcon(icon)))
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
    const locked = attempt.count >= 10 || attempts.size >= 10000;
    // Verify the password even when the bucket is full: a proxy misconfiguration
    // must not lock the real administrator out; only wrong passwords get 429.
    if (!(await store.checkPassword(password))) {
      if (locked) {
        res
          .set("Retry-After", "900")
          .status(429)
          .json({ error: "Too many sign-in attempts. Try again in 15 minutes." });
        return;
      }
      attempt.count++;
      attempts.set(key, attempt);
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

  const dashboardData = async (
    req: Request,
    res: Response,
  ): Promise<DashboardData> => {
    const readStart = performance.now();
    const record = store.read();
    recordTiming(res, "config", readStart);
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
            machineId: entry.machineId,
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
    const monitorStart = performance.now();
    const monitors = await getUptimeKumaMonitors(
      record.config.monitoring.uptimeKuma,
      "dashboard",
    );
    recordTiming(res, "monitor", monitorStart);
    const services = attachMonitorStatuses(
      filter(record.config.services),
      monitors,
    );
    const projects = attachMonitorStatuses(
      filter(record.config.projects),
      monitors,
    );
    const machines = configMachines(record.config);
    const networks = configNetworks(record.config);
    // The full machine and network topology is public so the map looks the
    // same for anonymous and signed-in viewers.
    return {
      ...record,
      authenticated: admin,
      config: {
        ...record.config,
        // Older stored configs predate the categories field.
        categories: configCategories(record.config),
        settings: record.config.settings,
        // The public dashboard carries monitor statuses, not the (possibly
        // internal) Uptime Kuma URL or slug.
        monitoring: admin
          ? record.config.monitoring
          : { uptimeKuma: { enabled: false, url: "", slug: "" } },
        machines,
        networks,
        services,
        projects,
      },
    };
  };
  app.get("/api/dashboard", async (req, res) => {
    res.json(await dashboardData(req, res));
  });
  app.use("/api/admin", requireAdmin);
  // Older stored configs predate machines and networks; normalize so the
  // admin draft always has the complete shape it edits.
  const adminRecord = () => {
    const record = store.read();
    return {
      ...record,
      config: {
        ...record.config,
        machines: configMachines(record.config),
        networks: configNetworks(record.config),
      },
    };
  };
  app.get("/api/admin/config", (_req, res) => res.json(adminRecord()));
  app.get("/api/admin/icons", (_req, res) => res.json(listIcons()));
  app.post("/api/admin/icons", (req, res) => {
    const { filename, data } = uploadIconSchema.parse(req.body);
    const parsed = validateIconUpload(filename, data);
    if ("error" in parsed) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    let name: string;
    do {
      name = `${CUSTOM_ICON_PREFIX}${iconBaseName(filename)}-${randomBytes(6).toString("hex")}.${parsed.ext}`;
    } while (store.hasIcon(name));
    store.addIcon(name, parsed.mime, parsed.content);
    res.status(201).json({ name });
  });
  app.get("/api/admin/history", (_req, res) => res.json(store.history()));
  app.get("/api/admin/monitoring", async (_req, res) => {
    const config = store.read().config;
    const settings = config.monitoring.uptimeKuma;
    const monitors = await getUptimeKumaMonitors(settings, "admin");
    const summarize = (entries: CatalogEntry[]) =>
      attachMonitorStatuses(entries, monitors).map((entry) => ({
        id: entry.id,
        title: entry.title,
        enabled: entry.enabled,
        monitorStatus: entry.monitorStatus ?? null,
      }));
    res.json({
      enabled: settings.enabled,
      configured: Boolean(settings.url && settings.slug),
      monitors: monitors.map(({ id, name, state }) => ({ id, name, state })),
      services: summarize(config.services),
      projects: summarize(config.projects),
    });
  });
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
      .json({ schemaVersion: 1, config: adminRecord().config });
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
  // Uploaded icons are stored in the database, not on disk. They are public
  // assets referenced by visible entries; SVG responses are sandboxed so a
  // directly opened file cannot run scripts on this origin.
  app.get("/icons/:file", (req, res, next) => {
    const name = req.params.file;
    if (!ICON_NAME.test(name)) {
      next();
      return;
    }
    const icon = store.getIcon(name);
    if (!icon) {
      next();
      return;
    }
    res.set({
      "Content-Type": icon.mime,
      "Cache-Control": "public, max-age=604800",
      ...(icon.mime === "image/svg+xml"
        ? {
            "Content-Security-Policy":
              "default-src 'none'; style-src 'unsafe-inline'; sandbox",
          }
        : {}),
    });
    res.send(icon.content);
  });
  if (options.staticDir) {
    let loadedSsr: { mtimeMs: number; entry: SsrEntry } | undefined;
    let ssrLoadErrorMtime: number | undefined;
    const loadSsrEntry = async (): Promise<SsrEntry | undefined> => {
      if (!options.ssrDir) return undefined;
      const entryPath = resolve(options.ssrDir, "entry-server.js");
      let mtimeMs: number;
      try {
        mtimeMs = statSync(entryPath).mtimeMs;
      } catch {
        return undefined;
      }
      if (loadedSsr?.mtimeMs === mtimeMs) return loadedSsr.entry;
      try {
        const entryUrl = pathToFileURL(entryPath);
        entryUrl.searchParams.set("mtime", String(mtimeMs));
        const imported = (await import(entryUrl.href)) as Partial<SsrEntry>;
        if (typeof imported.render !== "function")
          throw new Error("SSR entry does not export render().");
        const entry: SsrEntry = { render: imported.render };
        loadedSsr = { mtimeMs, entry };
        return entry;
      } catch (error) {
        if (ssrLoadErrorMtime !== mtimeMs) {
          ssrLoadErrorMtime = mtimeMs;
          console.error(
            "SSR renderer failed to load; falling back to the client app.",
            error,
          );
        }
        return undefined;
      }
    };
    // The landing page is rendered with the same viewer-filtered payload as
    // /api/dashboard and hydrated from the embedded state. Because the HTML
    // can contain private or LAN-only entries, it must never be stored by a
    // shared cache.
    app.get("/", async (req, res, next) => {
      const loadStart = performance.now();
      const ssr = await loadSsrEntry();
      if (!ssr) {
        next();
        return;
      }
      try {
        const template = readFileSync(
          resolve(options.staticDir!, "index.html"),
          "utf8",
        );
        recordTiming(res, "template", loadStart);
        const data = await dashboardData(req, res);
        const renderStart = performance.now();
        const location = requestLocation(req);
        const year = new Date().getFullYear();
        const markup = ssr.render(req.originalUrl || "/", data, location, year);
        const html = renderSsrDocument(template, markup, data, location, year);
        recordTiming(res, "render", renderStart);
        res
          .set("Cache-Control", "private, no-store")
          .type("html")
          .send(html);
      } catch (error) {
        console.error("SSR render failed; falling back to the client app.", error);
        next();
      }
    });
    // Hashed build assets never change under the same name; cache them hard so
    // repeat visits skip revalidation. Everything else revalidates via ETag.
    const assets = resolve(options.staticDir, "assets");
    const assetCache = { immutable: true, maxAge: "1y" };
    app.use(
      "/assets",
      (req, res, next) => {
        if (!["GET", "HEAD"].includes(req.method) || !/^\/[\w-]+\.(js|css)$/.test(req.path))
          return next();
        res.vary("Accept-Encoding");
        if (req.acceptsEncodings("br", "identity") !== "br") return next();
        res.sendFile(`${req.path.slice(1)}.br`, {
          ...assetCache,
          root: assets,
          headers: {
            "Content-Encoding": "br",
            "Content-Type": req.path.endsWith(".js") ? "text/javascript" : "text/css",
          },
        }, (error?: NodeJS.ErrnoException) => {
          if (error) next(error.code === "ENOENT" ? undefined : error);
        });
      },
      express.static(assets, { ...assetCache, dotfiles: "deny" }),
    );
    app.use(
      express.static(resolve(options.staticDir), {
        index: false,
        dotfiles: "deny",
        setHeaders(res, filePath) {
          if (filePath.endsWith(".html")) {
            res.setHeader("Cache-Control", "no-cache");
            return;
          }
          if (/\.(?:png|svg|jpe?g|webp|gif|ico|pdf|woff2?)$/i.test(filePath))
            res.setHeader("Cache-Control", "public, max-age=604800");
        },
      }),
    );
    app.get(
      [
        "/",
        "/catalog",
        "/commands",
        "/admin",
        "/admin/login",
      ],
      (_req, res) => {
        res
          .set("Cache-Control", "no-cache")
          .sendFile(resolve(options.staticDir!, "index.html"));
      },
    );
    app.use((req, res, next) => {
      // A missing file (e.g. /assets/nope.js) must 404 instead of getting the
      // SPA shell with 200; only extension-less deep links fall back.
      const lastSegment = req.path.split("/").pop() ?? "";
      if (req.method === "GET" && req.accepts("html") && !lastSegment.includes(".")) {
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
        res
          .status(400)
          .json({ error: "Choose a bundled or uploaded icon." });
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
