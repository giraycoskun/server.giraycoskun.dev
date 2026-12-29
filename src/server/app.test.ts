import { test } from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { createServer, request as httpRequest } from "node:http";
import { backup } from "node:sqlite";
import { randomBytes } from "node:crypto";
import { brotliCompressSync } from "node:zlib";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StaticRouter } from "react-router-dom";
import { Store, SESSION_TTL_MS } from "./store.ts";
import { nextReleaseVersion, updatePackageVersion } from "./release.ts";
import { createApp } from "./app.ts";
import { render as renderLanding } from "../entry-server.tsx";
import { SiteShell } from "../components/site-shell.tsx";
import { APP_VERSION } from "../version.ts";
import { version as packageVersion } from "../../package.json";
import { getAppData } from "../data/data.ts";
import type {
  ConfigRecord,
  DashboardData,
  CatalogEntry,
  Machine,
} from "../data/catalog.ts";
import {
  emptyConfig,
  DEFAULT_CATEGORIES,
  machineKindLabel,
} from "../data/catalog.ts";
import {
  filterDashboardEntries,
  machineHostable,
  parseUptimeKumaStatusPageUrl,
} from "../data/catalog-shared.ts";
import { moveItem, reorderItems } from "../pages/admin-sortable.ts";

const origin = "https://dashboard.example.test";
async function instance(
  t: TestContext,
  name = "stabi",
  path?: string,
  options: { trustProxy?: string; host?: string } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), "dashboard-test-"));
  const ssrDir = mkdtempSync(join(tmpdir(), "dashboard-ssr-test-"));
  const password = randomBytes(24).toString("hex");
  const store = new Store(path ?? join(dir, "dashboard.sqlite"), name);
  if (!store.hasAdmin()) await store.setPassword(password);
  writeFileSync(join(dir, "index.html"), "<html>Dashboard SPA</html>");
  mkdirSync(join(dir, "assets"));
  writeFileSync(join(dir, "assets", "app.js"), "console.log(1);");
  const host = options.host ?? "127.0.0.1";
  const server = createApp(store, {
    origin,
    staticDir: dir,
    ssrDir,
    ...options,
  }).listen(0, host);
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    store.close();
  };
  t.after(async () => {
    await close();
    rmSync(dir, { recursive: true, force: true });
    rmSync(ssrDir, { recursive: true, force: true });
  });
  const request = (route: string, options: RequestInit = {}) =>
    fetch(`http://${host}:${address.port}${route}`, options);
  const send = (
    route: string,
    body: unknown,
    cookie = "",
    method = "POST",
    from = origin,
  ) =>
    request(route, {
      method,
      headers: {
        Origin: from,
        "Content-Type": "application/json",
        Cookie: cookie,
      },
      body: JSON.stringify(body),
    });
  const login = async () => {
    const response = await send("/api/login", { password });
    assert.equal(response.status, 200);
    const setCookie = response.headers.get("set-cookie")!;
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /Secure/);
    assert.match(setCookie, /SameSite=Strict/);
    assert.match(setCookie, new RegExp(`Max-Age=${SESSION_TTL_MS / 1000}`));
    assert.match(setCookie, /Expires=/);
    return setCookie.split(";")[0];
  };
  const read = async (cookie: string): Promise<ConfigRecord> =>
    (
      await request("/api/admin/config", { headers: { Cookie: cookie } })
    ).json();
  return {
    dir,
    ssrDir,
    host,
    port: address.port,
    store,
    close,
    request,
    send,
    login,
    read,
  };
}

test("anonymous reads omit private metadata and every local endpoint; authenticated reads include them", async (t) => {
  const app = await instance(t);
  const cookie = await app.login();
  const record = await app.read(cookie);
  const entry = (
    id: number,
    visibility: CatalogEntry["visibility"],
  ): CatalogEntry => ({
    id,
    title: `entry-${id}`,
    description: `description-${id}`,
    icon: "server.svg",
    enabled: true,
    visibility,
    port: 9123,
    // Category labels are public now: the dashboard renders them as tabs.
    category: "testing",
    localUrl: "http://{host}:9123/private",
    externalUrl: `https://public.example.test/${id}`,
    sourceUrl: "https://source.example.test",
  });
  record.config.services = [
    entry(1, "private"),
    entry(2, "public"),
    entry(3, "summary"),
    { ...entry(4, "public"), enabled: false },
  ];
  record.config.projects = [entry(1, "private"), entry(2, "summary")];
  assert.equal(
    (
      await app.send(
        "/api/admin/config",
        { revision: record.revision, config: record.config },
        cookie,
        "PUT",
      )
    ).status,
    200,
  );
  const response = await app.request("/api/dashboard");
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  const data: DashboardData = await response.json();
  assert.deepEqual(
    data.config.services.map((item) => item.id),
    [2, 3],
  );
  assert.deepEqual(
    data.config.projects.map((item) => item.id),
    [2],
  );
  assert.equal(
    data.config.services[0].externalUrl,
    "https://public.example.test/2",
  );
  // The request arrives from loopback, a local-network viewer, so the public
  // entry includes its local address; the remote-viewer case is covered by
  // the dedicated local-network test below.
  assert.equal(data.config.services[0].localUrl, "http://{host}:9123/private");
  assert.equal(data.config.services[1].externalUrl, undefined);
  assert.equal(data.config.services[1].sourceUrl, undefined);
  assert.doesNotMatch(
    JSON.stringify(data),
    /secret-category|entry-1|entry-4/,
  );
  assert.deepEqual(
    data.config.services.map((item) => item.category),
    ["testing", "testing"],
  );
  assert.deepEqual(
    data.config.services.map((item) => "category" in item),
    [true, true],
  );
  assert.deepEqual(
    data.config.services.map((item) => "port" in item),
    [false, false],
  );
  const privateData: DashboardData = await (
    await app.request("/api/dashboard", { headers: { Cookie: cookie } })
  ).json();
  assert.deepEqual(
    privateData.config.services.map((item) => item.id),
    [1, 2, 3],
  );
  assert.equal(
    privateData.config.services[0].localUrl,
    "http://{host}:9123/private",
  );
  for (const route of [
    "config",
    "export",
    "history",
    "icons",
    "monitoring",
    "legacy-preview",
  ])
    assert.equal((await app.request(`/api/admin/${route}`)).status, 401);
  // The removed network-address probe is gone for signed-in admins too.
  assert.equal(
    (
      await app.request("/api/admin/network", {
        headers: { Cookie: cookie },
      })
    ).status,
    404,
  );
});

test("local-only services are visible only from LAN, Tailscale, or a signed-in admin", async (t) => {
  const app = await instance(t, "stabi", undefined, { trustProxy: "127.0.0.1" });
  const cookie = await app.login();
  const record = await app.read(cookie);
  record.config.services = [
    {
      id: 1,
      title: "lan-only",
      description: "only reachable at home",
      icon: "server.svg",
      enabled: true,
      visibility: "public",
      localUrl: "http://192.168.1.10:8080",
    },
    {
      id: 2,
      title: "everywhere",
      description: "public service",
      icon: "server.svg",
      enabled: true,
      visibility: "public",
      localUrl: "http://192.168.1.11:8080",
      externalUrl: "https://public.example.test",
    },
    {
      id: 3,
      title: "summary-card",
      description: "no links published",
      icon: "server.svg",
      enabled: true,
      visibility: "summary",
    },
  ];
  assert.equal(
    (
      await app.send(
        "/api/admin/config",
        { revision: record.revision, config: record.config },
        cookie,
        "PUT",
      )
    ).status,
    200,
  );

  const view = async (ip: string) => {
    const response = await app.request("/api/dashboard", {
      headers: { "X-Forwarded-For": ip },
    });
    assert.equal(response.status, 200);
    const data: DashboardData = await response.json();
    return data.config.services;
  };

  // Public internet: the LAN-only service disappears, and no local URL leaks.
  const remote = await view("203.0.113.7");
  assert.deepEqual(remote.map((item) => item.id), [2, 3]);
  assert.equal(remote[0].localUrl, undefined);
  assert.doesNotMatch(JSON.stringify(remote), /192\.168\.|lan-only/);

  // Home LAN and Tailscale ranges see the local service with its local URL.
  for (const ip of ["192.168.1.20", "10.0.0.7", "100.101.2.3", "fd7a:115c:a1e0:1111::5"]) {
    const local = await view(ip);
    assert.deepEqual(local.map((item) => item.id), [1, 2, 3], `viewer ${ip}`);
    assert.equal(local[0].localUrl, "http://192.168.1.10:8080", `viewer ${ip}`);
    assert.equal(local[1].localUrl, "http://192.168.1.11:8080", `viewer ${ip}`);
  }

  // A signed-in admin keeps full access from anywhere.
  const fromAnywhere = await app.request("/api/dashboard", {
    headers: { Cookie: cookie, "X-Forwarded-For": "203.0.113.7" },
  });
  const adminData: DashboardData = await fromAnywhere.json();
  assert.deepEqual(adminData.config.services.map((item) => item.id), [1, 2, 3]);
  assert.equal(adminData.config.services[0].localUrl, "http://192.168.1.10:8080");

  // A forwarded header from a non-trusted socket is ignored: the request
  // arrives from loopback here, so spoofing a public address cannot happen
  // while the proxy itself is untrusted.
});

test("the LAN version matches the anonymous LAN view and the admin version keeps private entries", () => {
  const entries: CatalogEntry[] = [
    {
      id: 1,
      title: "private",
      icon: "server.svg",
      enabled: true,
      visibility: "private",
      localUrl: "http://192.168.1.10:1",
      externalUrl: "https://private.example.test",
      port: 1234,
    },
    {
      id: 2,
      title: "public",
      icon: "server.svg",
      enabled: true,
      visibility: "public",
      tags: ["Web", "API"],
      localUrl: "http://192.168.1.10:2",
      externalUrl: "https://public.example.test",
      sourceUrl: "https://source.example.test",
      docsUrl: "https://docs.example.test",
      port: 2345,
    },
    {
      id: 3,
      title: "summary",
      icon: "server.svg",
      enabled: true,
      visibility: "summary",
      tags: ["iOS"],
      localUrl: "http://192.168.1.10:3",
      externalUrl: "https://summary.example.test",
      sourceUrl: "https://summary-source.example.test",
      docsUrl: "https://summary-docs.example.test",
      port: 3456,
      monitorStatus: { state: "up", monitor: "Summary" },
    },
    {
      id: 4,
      title: "local-only",
      icon: "server.svg",
      enabled: true,
      visibility: "public",
      localUrl: "http://192.168.1.10:4",
    },
    {
      id: 5,
      title: "disabled",
      icon: "server.svg",
      enabled: false,
      visibility: "public",
      externalUrl: "https://disabled.example.test",
    },
  ];
  const lan = filterDashboardEntries(entries, {
    admin: false,
    viewerOnLocalNetwork: true,
  });
  assert.deepEqual(lan.map((entry) => entry.id), [2, 3, 4]);
  const byId = new Map(lan.map((entry) => [entry.id, entry]));
  assert.equal(byId.get(2)?.localUrl, "http://192.168.1.10:2");
  assert.equal(byId.get(2)?.externalUrl, "https://public.example.test");
  assert.equal(byId.get(2)?.sourceUrl, "https://source.example.test");
  assert.equal(byId.get(2)?.docsUrl, "https://docs.example.test");
  assert.deepEqual(byId.get(2)?.tags, ["Web", "API"]);
  assert.equal(byId.get(3)?.localUrl, undefined);
  assert.equal(byId.get(3)?.externalUrl, undefined);
  assert.equal(byId.get(3)?.sourceUrl, undefined);
  assert.equal(byId.get(3)?.docsUrl, undefined);
  assert.deepEqual(byId.get(3)?.tags, ["iOS"]);
  assert.deepEqual(byId.get(3)?.monitorStatus, {
    state: "up",
    monitor: "Summary",
  });
  assert.equal(byId.get(4)?.localUrl, "http://192.168.1.10:4");
  assert.equal("port" in byId.get(2)!, false);

  const remote = filterDashboardEntries(entries, {
    admin: false,
    viewerOnLocalNetwork: false,
  });
  assert.deepEqual(remote.map((entry) => entry.id), [2, 3]);
  assert.equal(remote[0].localUrl, undefined);
  assert.deepEqual(remote[0].tags, ["Web", "API"]);

  const admin = filterDashboardEntries(entries, {
    admin: true,
    viewerOnLocalNetwork: false,
  });
  assert.deepEqual(admin.map((entry) => entry.id), [1, 2, 3, 4]);
  assert.equal(admin[0].localUrl, "http://192.168.1.10:1");
  assert.equal(admin[0].port, 1234);
});

test("project tags are validated and published with visible projects", async (t) => {
  const app = await instance(t);
  const cookie = await app.login();
  const record = await app.read(cookie);
  record.config.projects = [
    {
      id: 1,
      title: "Tally",
      description: "Habit tracker",
      category: "Swift",
      tags: ["iOS", "Swift"],
      icon: "default-project.svg",
      visibility: "public",
      enabled: true,
      externalUrl: "https://tally.example.test",
    },
    {
      id: 2,
      title: "Private Project",
      description: "Internal only",
      tags: ["Internal"],
      icon: "default-project.svg",
      visibility: "private",
      enabled: true,
    },
  ];
  assert.equal(
    (
      await app.send(
        "/api/admin/config",
        { revision: record.revision, config: record.config },
        cookie,
        "PUT",
      )
    ).status,
    200,
  );
  const anonymous: DashboardData = await (
    await app.request("/api/dashboard")
  ).json();
  assert.deepEqual(anonymous.config.projects.map((item) => item.id), [1]);
  assert.deepEqual(anonymous.config.projects[0].tags, ["iOS", "Swift"]);
  assert.doesNotMatch(JSON.stringify(anonymous), /Private Project|Internal/);
  const signedIn: DashboardData = await (
    await app.request("/api/dashboard", { headers: { Cookie: cookie } })
  ).json();
  assert.deepEqual(
    signedIn.config.projects.map((item) => item.tags),
    [["iOS", "Swift"], ["Internal"]],
  );
  for (const tags of [
    ["Web", "web"],
    [""],
    ["x".repeat(25)],
    Array.from({ length: 13 }, (_, index) => `tag-${index}`),
  ]) {
    const invalid = structuredClone(record.config);
    invalid.projects = [{ ...invalid.projects[0], tags }];
    assert.equal(
      (
        await app.send(
          "/api/admin/config",
          { revision: 2, config: invalid },
          cookie,
          "PUT",
        )
      ).status,
      400,
      JSON.stringify(tags),
    );
  }
});

test("writes require authentication and exact origin; logout and password reset revoke sessions", async (t) => {
  const app = await instance(t);
  const cookie = await app.login();
  const record = await app.read(cookie);
  const payload = { revision: record.revision, config: record.config };
  assert.equal(
    (await app.send("/api/admin/config", payload, "", "PUT")).status,
    401,
  );
  assert.equal(
    (
      await app.send(
        "/api/admin/config",
        payload,
        cookie,
        "PUT",
        "https://attacker.example.test",
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await app.request("/api/admin/config", {
        method: "PUT",
        headers: {
          Cookie: cookie,
          "Content-Type": "text/plain",
          Origin: origin,
        },
        body: JSON.stringify(payload),
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await app.request("/api/admin/config", {
        method: "PUT",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
    ).status,
    403,
  );
  const portalLogin = (originHost: string, forwardedHost: string) =>
    app.request("/api/login", {
      method: "POST",
      headers: {
        Origin: `https://${originHost}`,
        "Content-Type": "application/json",
        "X-Forwarded-Host": forwardedHost,
        "X-Forwarded-Proto": "https",
      },
      body: JSON.stringify({ password: "wrong password" }),
    });
  assert.equal((await portalLogin("portal.example.test", "portal.example.test")).status, 401);
  assert.equal((await portalLogin("portal.example.test", "attacker.example.test")).status, 403);
  const logout = await app.send("/api/logout", {}, cookie);
  assert.match(
    logout.headers.get("set-cookie") ?? "",
    /Expires=Thu, 01 Jan 1970 00:00:00 GMT/,
  );
  assert.equal(
    (await app.request("/api/admin/config", { headers: { Cookie: cookie } }))
      .status,
    401,
  );
  const second = await app.login();
  await app.store.setPassword(randomBytes(24).toString("hex"));
  assert.equal(
    (await app.request("/api/admin/config", { headers: { Cookie: second } }))
      .status,
    401,
  );
});

test("sessions expire and login attempts are throttled even with spoofed forwarding headers", async (t) => {
  const app = await instance(t);
  const cookie = await app.login();
  const issued = Date.now();
  let now = issued + SESSION_TTL_MS - 60_000;
  t.mock.method(Date, "now", () => now);
  assert.equal(
    (await app.request("/api/admin/config", { headers: { Cookie: cookie } }))
      .status,
    200,
  );
  now = issued + SESSION_TTL_MS + 60_000;
  assert.equal(
    (await app.request("/api/admin/config", { headers: { Cookie: cookie } }))
      .status,
    401,
  );
  for (let attempt = 0; attempt < 10; attempt++) {
    const response = await app.request("/api/login", {
      method: "POST",
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        "X-Forwarded-For": `192.0.2.${attempt}`,
      },
      body: JSON.stringify({ password: "incorrect password" }),
    });
    assert.equal(response.status, 401);
  }
  assert.equal(
    (await app.send("/api/login", { password: "incorrect password" })).status,
    429,
  );
});

test("atomic saves reject stale revisions and unsafe data without changing saved content", async (t) => {
  const app = await instance(t);
  const cookie = await app.login();
  const initial = await app.read(cookie);
  const config = structuredClone(initial.config);
  config.settings.name = "stabi operations";
  config.services = [
    {
      id: 7,
      title: "Metrics",
      icon: "grafana.svg",
      visibility: "private",
      enabled: true,
      port: 3000,
      localUrl: "http://{host}:3000",
    },
  ];
  assert.equal(
    (
      await app.send(
        "/api/admin/config",
        { revision: 1, config },
        cookie,
        "PUT",
      )
    ).status,
    200,
  );
  assert.equal(
    (
      await app.send(
        "/api/admin/config",
        { revision: 1, config: initial.config },
        cookie,
        "PUT",
      )
    ).status,
    409,
  );
  for (const patch of [
    { localUrl: "javascript:alert(1)" },
    { externalUrl: "//evil.example" },
    { externalUrl: "https://user:password@example.com" },
    { port: 65536 },
    { port: 0 },
    { icon: "../../etc/passwd" },
    { icon: "unknown.svg" },
  ]) {
    const invalid = structuredClone(config);
    Object.assign(invalid.services[0], patch);
    assert.equal(
      (
        await app.send(
          "/api/admin/config",
          { revision: 2, config: invalid },
          cookie,
          "PUT",
        )
      ).status,
      400,
    );
  }
  assert.equal(
    (
      await app.send(
        "/api/admin/config",
        {
          revision: 2,
          config: {
            ...config,
            services: [config.services[0], config.services[0]],
          },
        },
        cookie,
        "PUT",
      )
    ).status,
    400,
  );
  assert.equal((await app.read(cookie)).revision, 2);
  assert.deepEqual((await app.read(cookie)).config, config);
  const history = await (
    await app.request("/api/admin/history", { headers: { Cookie: cookie } })
  ).json();
  assert.equal(history.length, 1);
  assert.equal(history[0].revision, 2);
});

test("custom icons upload to the database, validate, save on entries, and serve publicly", async (t) => {
  const app = await instance(t);
  const cookie = await app.login();
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>';
  const svgData = Buffer.from(svg).toString("base64");
  // 1x1 transparent PNG.
  const pngData =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  assert.equal(
    (
      await app.send(
        "/api/admin/icons",
        { filename: "my-icon.svg", data: svgData },
        "",
      )
    ).status,
    401,
  );
  assert.equal(
    (
      await app.send(
        "/api/admin/icons",
        { filename: "my-icon.svg", data: svgData },
        cookie,
        "POST",
        "https://attacker.example.test",
      )
    ).status,
    403,
  );
  for (const body of [
    { filename: "my-icon.gif", data: svgData },
    { filename: "my-icon.png", data: svgData },
    {
      filename: "my-icon.svg",
      data: Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      ).toString("base64"),
    },
    { filename: "my-icon.svg", data: "not base64!" },
    {
      filename: "my-icon.svg",
      data: Buffer.alloc(512 * 1024 + 1, 0x20).toString("base64"),
    },
  ]) {
    assert.equal(
      (await app.send("/api/admin/icons", body, cookie)).status,
      400,
      body.filename,
    );
  }
  const uploadSvg = await app.send(
    "/api/admin/icons",
    { filename: "My Icon.svg", data: svgData },
    cookie,
  );
  assert.equal(uploadSvg.status, 201);
  const { name: svgName } = await uploadSvg.json();
  assert.match(svgName, /^custom-my-icon-[0-9a-f]{12}\.svg$/);
  const uploadPng = await app.send(
    "/api/admin/icons",
    { filename: "pixel.png", data: pngData },
    cookie,
  );
  assert.equal(uploadPng.status, 201);
  const { name: pngName } = await uploadPng.json();
  assert.match(pngName, /^custom-pixel-[0-9a-f]{12}\.png$/);

  const icons: string[] = await (
    await app.request("/api/admin/icons", { headers: { Cookie: cookie } })
  ).json();
  assert.ok(icons.includes("server.svg"));
  assert.ok(icons.includes(svgName));
  assert.ok(icons.includes(pngName));

  const svgResponse = await app.request(`/icons/${svgName}`);
  assert.equal(svgResponse.status, 200);
  assert.equal(svgResponse.headers.get("content-type"), "image/svg+xml");
  assert.match(
    svgResponse.headers.get("cache-control")!,
    /public, max-age=604800/,
  );
  assert.match(svgResponse.headers.get("content-security-policy")!, /sandbox/);
  assert.equal(await svgResponse.text(), svg);
  const pngResponse = await app.request(`/icons/${pngName}`);
  assert.equal(pngResponse.status, 200);
  assert.equal(pngResponse.headers.get("content-type"), "image/png");
  assert.equal(
    Buffer.from(await pngResponse.arrayBuffer()).toString("base64"),
    pngData,
  );
  assert.equal((await app.request("/icons/custom-missing.svg")).status, 404);

  const record = await app.read(cookie);
  const config = structuredClone(record.config);
  config.services = [
    {
      id: 1,
      title: "Custom service",
      icon: svgName,
      visibility: "public",
      enabled: true,
      externalUrl: "https://custom.example.test",
    },
  ];
  config.projects = [
    {
      id: 1,
      title: "Custom project",
      icon: pngName,
      visibility: "summary",
      enabled: true,
    },
  ];
  assert.equal(
    (
      await app.send(
        "/api/admin/config",
        { revision: record.revision, config },
        cookie,
        "PUT",
      )
    ).status,
    200,
  );
  const dashboard: DashboardData = await (
    await app.request("/api/dashboard")
  ).json();
  assert.equal(dashboard.config.services[0].icon, svgName);
  assert.equal(dashboard.config.projects[0].icon, pngName);

  const missing = structuredClone(config);
  missing.services[0].icon = "custom-missing.svg";
  assert.equal(
    (
      await app.send(
        "/api/admin/config",
        { revision: record.revision + 1, config: missing },
        cookie,
        "PUT",
      )
    ).status,
    400,
  );
});

test("eth links and wireguard, warp, and vpn network types are accepted", async (t) => {
  const app = await instance(t);
  const cookie = await app.login();
  const record = await app.read(cookie);
  const config = structuredClone(record.config);
  config.networks = [
    {
      id: 1,
      name: "wg",
      kind: "wireguard",
      mapPosition: { x: 25.5, y: 80 },
    },
    { id: 2, name: "warp", kind: "warp" },
    { id: 3, name: "vpn", kind: "vpn" },
  ];
  config.machines = [
    {
      id: 1,
      name: "wired",
      kind: "server",
      link: "eth",
      networkIds: [1, 2, 3],
      mapPosition: { x: 60, y: 40.5 },
    },
  ];
  assert.equal(
    (
      await app.send(
        "/api/admin/config",
        { revision: record.revision, config },
        cookie,
        "PUT",
      )
    ).status,
    200,
  );
  const saved = await app.read(cookie);
  assert.equal(saved.config.machines[0].link, "eth");
  assert.deepEqual(saved.config.machines[0].mapPosition, { x: 60, y: 40.5 });
  assert.deepEqual(saved.config.networks[0].mapPosition, { x: 25.5, y: 80 });
  for (const mapPosition of [
    { x: -1, y: 50 },
    { x: 50, y: 101 },
    { x: "50", y: 50 },
  ]) {
    const invalid = structuredClone(saved.config);
    invalid.machines[0] = {
      ...invalid.machines[0],
      mapPosition: mapPosition as { x: number; y: number },
    };
    assert.equal(
      (
        await app.send(
          "/api/admin/config",
          { revision: saved.revision, config: invalid },
          cookie,
          "PUT",
        )
      ).status,
      400,
    );
  }
});

test("categories are validated and pre-category configs fall back to the initial set", async (t) => {
  const app = await instance(t);
  const cookie = await app.login();
  const record = await app.read(cookie);

  // Duplicates (case-insensitive) are rejected without changing the store.
  const duplicated = { ...record.config, categories: ["Media", "media"] };
  assert.equal(
    (
      await app.send(
        "/api/admin/config",
        { revision: record.revision, config: duplicated },
        cookie,
        "PUT",
      )
    ).status,
    400,
  );
  assert.equal((await app.read(cookie)).revision, record.revision);

  // "Other" is implicit and cannot be defined as a tab.
  const withOther = { ...record.config, categories: ["Media", "Other"] };
  assert.equal(
    (
      await app.send(
        "/api/admin/config",
        { revision: record.revision, config: withOther },
        cookie,
        "PUT",
      )
    ).status,
    400,
  );

  // The pre-deployment-label defaults are replaced on read; configs that
  // predate the categories field altogether fall back to the new defaults.
  const legacy = JSON.parse(JSON.stringify(emptyConfig("stabi")));
  const legacyDefaults = {
    ...legacy,
    categories: ["Media", "Network", "Home", "Development", "Productivity"],
  };
  app.store.db
    .prepare("UPDATE config SET content = ? WHERE id = 1")
    .run(JSON.stringify(legacyDefaults));
  const migrated: DashboardData = await (
    await app.request("/api/dashboard")
  ).json();
  assert.deepEqual(migrated.config.categories, DEFAULT_CATEGORIES);
  delete legacy.categories;
  app.store.db
    .prepare("UPDATE config SET content = ? WHERE id = 1")
    .run(JSON.stringify(legacy));
  const data: DashboardData = await (await app.request("/api/dashboard")).json();
  assert.deepEqual(data.config.categories, DEFAULT_CATEGORIES);
});

test("removed settings flags are dropped and missing monitoring settings are normalized", async (t) => {
  const app = await instance(t);
  const cookie = await app.login();
  const legacy = JSON.parse(JSON.stringify(emptyConfig("stabi")));
  legacy.settings.showNetwork = true;
  legacy.settings.checkReachability = true;
  legacy.settings.privateHost = "legacy.example.test";
  delete legacy.monitoring;
  app.store.db
    .prepare("UPDATE config SET content = ? WHERE id = 1")
    .run(JSON.stringify(legacy));
  const record: ConfigRecord = await (
    await app.request("/api/admin/config", { headers: { Cookie: cookie } })
  ).json();
  assert.equal("showNetwork" in record.config.settings, false);
  assert.equal("checkReachability" in record.config.settings, false);
  assert.equal("privateHost" in record.config.settings, false);
  assert.doesNotMatch(JSON.stringify(record.config), /legacy\.example\.test/);
  assert.deepEqual(record.config.monitoring, {
    uptimeKuma: { enabled: false, url: "", slug: "default" },
  });
  const saved = await app.send(
    "/api/admin/config",
    { revision: record.revision, config: record.config },
    cookie,
    "PUT",
  );
  assert.equal(saved.status, 200);
  const dashboard: DashboardData = await (
    await app.request("/api/dashboard")
  ).json();
  assert.equal("showNetwork" in dashboard.config.settings, false);
  assert.equal("checkReachability" in dashboard.config.settings, false);
  assert.equal("privateHost" in dashboard.config.settings, false);
  assert.deepEqual(dashboard.config.monitoring, {
    uptimeKuma: { enabled: false, url: "", slug: "" },
  });
});

test("Uptime Kuma status page URLs parse into a base URL and slug", () => {
  assert.deepEqual(
    parseUptimeKumaStatusPageUrl(
      "https://uptime.vps.giraycoskun.dev/status/services",
    ),
    { url: "https://uptime.vps.giraycoskun.dev", slug: "services" },
  );
  assert.deepEqual(
    parseUptimeKumaStatusPageUrl(
      "https://example.com/uptime/status/homelab/?from=bookmark#top",
    ),
    { url: "https://example.com/uptime", slug: "homelab" },
  );
  assert.equal(parseUptimeKumaStatusPageUrl("https://status.example.com"), undefined);
  assert.equal(
    parseUptimeKumaStatusPageUrl("https://status.example.com/status/bad%20slug"),
    undefined,
  );
  assert.equal(
    parseUptimeKumaStatusPageUrl("ftp://status.example.com/status/services"),
    undefined,
  );
});

test("Uptime Kuma status-page monitors attach to visible entries and are cached", async (t) => {
  let statusPageRequests = 0;
  let heartbeatRequests = 0;
  const stub = createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/api/status-page/homelab") {
      statusPageRequests++;
      res.end(
        JSON.stringify({
          publicGroupList: [
            {
              id: 1,
              name: "Core",
              monitorList: [
                {
                  id: 11,
                  name: "Jellyfin",
                  sendUrl: true,
                  url: "https://jellyfin.example.test",
                },
                { id: 12, name: "Private Vault" },
                {
                  id: 13,
                  name: "Grafana",
                  sendUrl: true,
                  url: "https://grafana.example.test/",
                },
                { id: 14, name: "No Beat" },
              ],
            },
          ],
        }),
      );
      return;
    }
    if (req.url === "/api/status-page/heartbeat/homelab") {
      heartbeatRequests++;
      res.end(
        JSON.stringify({
          heartbeatList: {
            "11": [
              { status: 1, time: "2026-12-17 09:00:00" },
              { status: 0, time: "2026-12-17 09:05:00" },
            ],
            "12": [{ status: 2, time: "2026-12-17 09:05:00" }],
            "13": [{ status: 1, time: "2026-12-17 09:05:00" }],
          },
          uptimeList: {},
        }),
      );
      return;
    }
    res.statusCode = 404;
    res.end("{}");
  });
  stub.listen(0, "127.0.0.1");
  await once(stub, "listening");
  t.after(
    () =>
      new Promise<void>((resolve) => {
        stub.close(() => resolve());
      }),
  );
  const address = stub.address();
  assert(address && typeof address !== "string");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const app = await instance(t);
  const cookie = await app.login();
  const record = await app.read(cookie);
  record.config.monitoring = {
    uptimeKuma: { enabled: true, url: baseUrl, slug: "homelab" },
  };
  record.config.services = [
    {
      id: 1,
      title: "Jellyfin",
      description: "Matched by name",
      icon: "server.svg",
      visibility: "public",
      enabled: true,
      externalUrl: "https://different.example.test",
      localUrl: "http://{host}:8096",
    },
    {
      id: 2,
      title: "Metrics",
      description: "Matched by URL",
      icon: "server.svg",
      visibility: "public",
      enabled: true,
      externalUrl: "https://grafana.example.test",
    },
    {
      id: 3,
      title: "Private Vault",
      description: "Private entry",
      icon: "server.svg",
      visibility: "private",
      enabled: true,
    },
    {
      id: 4,
      title: "No Beat",
      description: "Monitor without heartbeat yet",
      icon: "server.svg",
      visibility: "public",
      enabled: true,
    },
    {
      id: 5,
      title: "Unmonitored",
      description: "No matching monitor",
      icon: "server.svg",
      visibility: "public",
      enabled: true,
    },
  ];
  record.config.projects = [
    {
      id: 1,
      title: "Jellyfin",
      description: "Project matched by name",
      icon: "default-project.svg",
      visibility: "public",
      enabled: true,
      externalUrl: "https://project.example.test",
    },
  ];
  const saved = await app.send(
    "/api/admin/config",
    { revision: record.revision, config: record.config },
    cookie,
    "PUT",
  );
  assert.equal(saved.status, 200);

  const anonymous: DashboardData = await (
    await app.request("/api/dashboard")
  ).json();
  assert.deepEqual(
    anonymous.config.services.map((entry) => entry.id),
    [1, 2, 4, 5],
  );
  const byId = new Map(
    anonymous.config.services.map((entry) => [entry.id, entry]),
  );
  assert.deepEqual(byId.get(1)?.monitorStatus, {
    state: "down",
    monitor: "Jellyfin",
  });
  assert.deepEqual(byId.get(2)?.monitorStatus, {
    state: "up",
    monitor: "Grafana",
  });
  assert.deepEqual(byId.get(4)?.monitorStatus, {
    state: "pending",
    monitor: "No Beat",
  });
  assert.equal(byId.get(5)?.monitorStatus, undefined);
  assert.deepEqual(anonymous.config.projects[0].monitorStatus, {
    state: "down",
    monitor: "Jellyfin",
  });
  assert.deepEqual(anonymous.config.monitoring, {
    uptimeKuma: { enabled: false, url: "", slug: "" },
  });
  assert.doesNotMatch(
    JSON.stringify(anonymous),
    /Private Vault|127\.0\.0\.1|homelab/,
  );
  assert.equal(statusPageRequests, 1);
  assert.equal(heartbeatRequests, 1);

  // A second request within the cache window reuses the fetched result.
  await (await app.request("/api/dashboard")).json();
  assert.equal(statusPageRequests, 1);
  assert.equal(heartbeatRequests, 1);

  const admin: DashboardData = await (
    await app.request("/api/dashboard", { headers: { Cookie: cookie } })
  ).json();
  assert.deepEqual(admin.config.monitoring, {
    uptimeKuma: { enabled: true, url: baseUrl, slug: "homelab" },
  });
  assert.deepEqual(
    admin.config.services.find((entry) => entry.id === 3)?.monitorStatus,
    { state: "pending", monitor: "Private Vault" },
  );
  assert.equal(statusPageRequests, 1);
  assert.equal(heartbeatRequests, 1);

  const preview = await (
    await app.request("/api/admin/monitoring", {
      headers: { Cookie: cookie },
    })
  ).json();
  assert.equal(preview.enabled, true);
  assert.equal(preview.configured, true);
  assert.deepEqual(
    preview.monitors.map((monitor: { name: string; state: string }) => [
      monitor.name,
      monitor.state,
    ]),
    [
      ["Jellyfin", "down"],
      ["Private Vault", "pending"],
      ["Grafana", "up"],
      ["No Beat", "pending"],
    ],
  );
  const previewServices = new Map(
    preview.services.map((entry: { id: number }) => [entry.id, entry]),
  );
  assert.deepEqual(previewServices.get(1), {
    id: 1,
    title: "Jellyfin",
    enabled: true,
    monitorStatus: { state: "down", monitor: "Jellyfin" },
  });
  assert.deepEqual(previewServices.get(2), {
    id: 2,
    title: "Metrics",
    enabled: true,
    monitorStatus: { state: "up", monitor: "Grafana" },
  });
  assert.deepEqual(previewServices.get(3), {
    id: 3,
    title: "Private Vault",
    enabled: true,
    monitorStatus: { state: "pending", monitor: "Private Vault" },
  });
  assert.deepEqual(previewServices.get(4), {
    id: 4,
    title: "No Beat",
    enabled: true,
    monitorStatus: { state: "pending", monitor: "No Beat" },
  });
  assert.deepEqual(previewServices.get(5), {
    id: 5,
    title: "Unmonitored",
    enabled: true,
    monitorStatus: null,
  });
  assert.deepEqual(preview.projects[0], {
    id: 1,
    title: "Jellyfin",
    enabled: true,
    monitorStatus: { state: "down", monitor: "Jellyfin" },
  });
});

test("slow monitoring does not block the dashboard and fills the cache later", async (t) => {
  let requests = 0;
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  let releaseRefresh!: () => void;
  const refresh = new Promise<void>((resolve) => { releaseRefresh = resolve; });
  const stub = createServer((req, res) => {
    requests++;
    if (req.url?.includes("/heartbeat/")) {
      if (requests <= 2) {
        setTimeout(() => res.end('{"heartbeatList":{"1":[{"status":1}]}}'), 400);
      } else {
        void refresh.then(() => res.end('{"heartbeatList":{"1":[{"status":0}]}}'));
      }
    } else {
      res.end('{"publicGroupList":[{"monitorList":[{"id":1,"name":"Media"}]}]}');
    }
  });
  stub.listen(0, "127.0.0.1");
  await once(stub, "listening");
  t.after(() => { stub.close(); });
  const address = stub.address();
  assert(address && typeof address !== "string");
  const app = await instance(t);
  const cookie = await app.login();
  const { revision, config } = await app.read(cookie);
  config.monitoring.uptimeKuma = {
    enabled: true, url: `http://127.0.0.1:${address.port}`, slug: "slow",
  };
  config.services = [{
    id: 1, title: "Media", description: "Media", icon: "server.svg",
    visibility: "public", enabled: true, externalUrl: "https://media.example.test",
  }];
  const saved = await app.send("/api/admin/config", { revision, config }, cookie, "PUT");
  assert.equal(saved.status, 200);
  const response = await app.request("/api/dashboard");
  assert.match(response.headers.get("server-timing") ?? "", /^config;dur=[\d.]+, monitor;dur=[\d.]+$/);
  const first: DashboardData = await response.json();
  assert.equal(first.config.services[0].monitorStatus, undefined);
  const preview = await app.request("/api/admin/monitoring", { headers: { Cookie: cookie } });
  assert.equal((await preview.json()).monitors[0].state, "up");
  const next: DashboardData = await (await app.request("/api/dashboard")).json();
  assert.equal(next.config.services[0].monitorStatus?.state, "up");
  assert.equal(requests, 2);

  now += 30_000;
  const refreshing: DashboardData = await (await app.request("/api/dashboard")).json();
  assert.equal(refreshing.config.services[0].monitorStatus?.state, "up");
  now += 30_000;
  const expired: DashboardData = await (await app.request("/api/dashboard")).json();
  assert.equal(expired.config.services[0].monitorStatus, undefined);
  releaseRefresh();
  const updated = await app.request("/api/admin/monitoring", { headers: { Cookie: cookie } });
  assert.equal((await updated.json()).monitors[0].state, "down");
  assert.equal(requests, 4);
});

test("Uptime Kuma monitoring validates settings and hides statuses when upstream fails", async (t) => {
  const failing = createServer((_req, res) => {
    res.statusCode = 503;
    res.end("unavailable");
  });
  failing.listen(0, "127.0.0.1");
  await once(failing, "listening");
  t.after(
    () =>
      new Promise<void>((resolve) => {
        failing.close(() => resolve());
      }),
  );
  const address = failing.address();
  assert(address && typeof address !== "string");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const app = await instance(t);
  const cookie = await app.login();
  const record = await app.read(cookie);
  record.config.services = [
    {
      id: 1,
      title: "Jellyfin",
      description: "Media",
      icon: "server.svg",
      visibility: "public",
      enabled: true,
      externalUrl: "https://jellyfin.example.test",
    },
  ];
  const invalid = {
    ...record.config,
    monitoring: { uptimeKuma: { enabled: true, url: "", slug: "default" } },
  };
  const rejected = await app.send(
    "/api/admin/config",
    { revision: record.revision, config: invalid },
    cookie,
    "PUT",
  );
  assert.equal(rejected.status, 400);
  const saved = await app.send(
    "/api/admin/config",
    {
      revision: record.revision,
      config: {
        ...record.config,
        monitoring: {
          uptimeKuma: { enabled: true, url: baseUrl, slug: "default" },
        },
      },
    },
    cookie,
    "PUT",
  );
  assert.equal(saved.status, 200);
  const response = await app.request("/api/dashboard");
  assert.equal(response.status, 200);
  const data: DashboardData = await response.json();
  assert.equal(data.config.services[0].monitorStatus, undefined);
  const preview = await (
    await app.request("/api/admin/monitoring", {
      headers: { Cookie: cookie },
    })
  ).json();
  assert.equal(preview.enabled, true);
  assert.equal(preview.configured, true);
  assert.deepEqual(preview.monitors, []);
  assert.deepEqual(preview.services[0].monitorStatus, null);
});

test("legacy preview preserves both ID namespaces; import and export never include credentials", async (t) => {
  const app = await instance(t);
  const cookie = await app.login();
  const original = await app.read(cookie);
  const response = await app.request("/api/admin/legacy-preview", {
    headers: { Cookie: cookie },
  });
  assert.equal(response.status, 200);
  const preview = await response.json();
  assert.equal(preview.config.services.length, 28);
  assert.equal(preview.config.projects.length, 6);
  assert.equal(
    preview.config.services.filter(
      (item: CatalogEntry) => item.visibility === "public",
    ).length,
    16,
  );
  assert.equal(
    preview.config.services.filter(
      (item: CatalogEntry) => item.visibility === "summary",
    ).length,
    12,
  );
  assert.equal(preview.config.links.length, 4);
  assert.equal(preview.config.links[2].url, "/cv-18-11-2025.pdf");
  assert.deepEqual(
    preview.config.projects.find((item: CatalogEntry) => item.title === "Tally")
      ?.tags,
    ["iOS", "Swift"],
  );
  assert.deepEqual(await app.read(cookie), original);
  assert.equal(
    (
      await app.send(
        "/api/admin/import-preview",
        { ...preview, schemaVersion: 2 },
        cookie,
      )
    ).status,
    400,
  );
  assert.equal(
    (await app.send("/api/admin/import-preview", preview, cookie)).status,
    200,
  );
  const saved = await app.send(
    "/api/admin/config",
    { config: preview.config, revision: 1, imported: true },
    cookie,
    "PUT",
  );
  assert.equal(saved.status, 200);
  const next: ConfigRecord = await saved.json();
  assert.equal(next.instanceId, original.instanceId);
  assert.equal(next.config.settings.name, "stabi");
  const exported = await (
    await app.request("/api/admin/export", { headers: { Cookie: cookie } })
  ).json();
  assert.deepEqual(Object.keys(exported).sort(), ["config", "schemaVersion"]);
  assert.deepEqual(exported.config, next.config);
  assert.equal(
    (await app.request("/api/admin/config", { headers: { Cookie: cookie } }))
      .status,
    200,
  );
  // Reordering, disabling, and deleting remain in the stored document and dashboard projection.
  next.config.services = [
    next.config.services[2],
    { ...next.config.services[0], enabled: false },
  ];
  assert.equal(
    (
      await app.send(
        "/api/admin/config",
        { config: next.config, revision: 2 },
        cookie,
        "PUT",
      )
    ).status,
    200,
  );
  assert.deepEqual(
    (await app.read(cookie)).config.services.map((entry) => entry.id),
    [preview.config.services[2].id, preview.config.services[0].id],
  );
  const dashboard: DashboardData = await (
    await app.request("/api/dashboard")
  ).json();
  assert.equal(dashboard.config.services.length, 1);
});

test("separate instances, restarts, and a consistent database restore preserve independent edits", async (t) => {
  const home = await instance(t, "localhost");
  const stabi = await instance(t);
  const cookie = await stabi.login();
  const record = await stabi.read(cookie);
  record.config.settings.description = "Operations on stabi only";
  assert.equal(
    (
      await stabi.send(
        "/api/admin/config",
        { config: record.config, revision: record.revision },
        cookie,
        "PUT",
      )
    ).status,
    200,
  );
  const homeData: DashboardData = await (
    await home.request("/api/dashboard")
  ).json();
  assert.equal(homeData.config.settings.name, "localhost");
  assert.equal(homeData.config.settings.description, "");
  assert.notEqual(homeData.instanceId, record.instanceId);
  const iconSvg = '<svg xmlns="http://www.w3.org/2000/svg" />';
  const iconUpload = await stabi.send(
    "/api/admin/icons",
    {
      filename: "stabi.svg",
      data: Buffer.from(iconSvg).toString("base64"),
    },
    cookie,
  );
  assert.equal(iconUpload.status, 201);
  const { name: iconName } = await iconUpload.json();
  const backupPath = join(stabi.dir, "backup.sqlite");
  await backup(stabi.store.db, backupPath);
  await stabi.close();
  const restarted = await instance(
    t,
    "Do not reseed",
    join(stabi.dir, "dashboard.sqlite"),
  );
  const restored = await instance(t, "Do not reseed", backupPath);
  for (const app of [restarted, restored]) {
    const data: DashboardData = await (
      await app.request("/api/dashboard")
    ).json();
    assert.equal(data.config.settings.name, "stabi");
    assert.equal(data.config.settings.description, "Operations on stabi only");
    assert.equal(data.revision, 2);
    assert.equal(data.instanceId, record.instanceId);
    assert.equal(
      (await app.request("/api/admin/config", { headers: { Cookie: cookie } }))
        .status,
      200,
    );
    const iconResponse = await app.request(`/icons/${iconName}`);
    assert.equal(iconResponse.status, 200);
    assert.equal(await iconResponse.text(), iconSvg);
  }
});

test("SPA deep links work, unknown APIs return JSON, and a fresh install has no public registration", async (t) => {
  const app = await instance(t);
  for (const route of [
    "/",
    "/catalog",
    "/machine/1",
    "/commands",
    "/admin",
    "/admin/login",
  ]) {
    const response = await app.request(route);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /Dashboard SPA/);
  }
  const unknownPage = await app.request("/does-not-exist", {
    headers: { Accept: "text/html" },
  });
  assert.equal(unknownPage.status, 200);
  assert.match(await unknownPage.text(), /Dashboard SPA/);
  const response = await app.request("/api/not-a-route");
  assert.equal(response.status, 404);
  assert.match(response.headers.get("content-type")!, /application\/json/);
  assert.equal(
    (await app.send("/api/register", { password: "any password" })).status,
    404,
  );
  assert.equal((await app.request("/api/health")).status, 200);
});

const ssrTemplate = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <link rel="icon" type="image/svg+xml" href="/server.svg" />
    <title>Server dashboard</title>
    <!--ssr-head-->
    <script id="early-dashboard-fetch">/* early */</script>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/assets/app.js"></script>
  </body>
</html>`;

async function installFakeSsr(
  app: { dir: string; ssrDir: string },
  source: string,
) {
  mkdirSync(app.ssrDir, { recursive: true });
  writeFileSync(join(app.ssrDir, "package.json"), '{"type":"module"}');
  writeFileSync(join(app.ssrDir, "entry-server.js"), source);
  writeFileSync(join(app.dir, "index.html"), ssrTemplate);
}

test("the landing page is server-rendered with viewer-filtered data and hydrates from embedded state", async (t) => {
  const app = await instance(t);
  const cookie = await app.login();
  const record = await app.read(cookie);
  record.config.settings = {
    ...record.config.settings,
    name: "Stabi Server",
    title: 'A & <B> "C"',
    favicon: "default-project.svg",
  };
  record.config.machines = [
    { id: 1, name: "media", kind: "server", networkIds: [1], link: "lan" },
  ];
  record.config.networks = [{ id: 1, name: "core", kind: "generic" }];
  record.config.services = [
    {
      id: 1,
      title: "Public Service",
      description: "Visible to everyone",
      icon: "server.svg",
      enabled: true,
      visibility: "public",
      machineId: 1,
      externalUrl: "https://public.example.test",
    },
    {
      id: 2,
      title: "Private Service",
      icon: "server.svg",
      enabled: true,
      visibility: "private",
      machineId: 1,
      localUrl: "http://secret.internal:3000",
    },
  ];
  record.config.projects = [
    {
      id: 1,
      title: "Public Project",
      description: "Has </script><script>alert(1)</script> content",
      icon: "default-project.svg",
      enabled: true,
      visibility: "public",
      machineId: 1,
      externalUrl: "https://project.example.test",
    },
  ];
  assert.equal(
    (
      await app.send(
        "/api/admin/config",
        { revision: record.revision, config: record.config },
        cookie,
        "PUT",
      )
    ).status,
    200,
  );
  await installFakeSsr(
    app,
    `export function render(url, data, location, year) {
      return "<main data-url=\\"" + url + "\\" data-auth=\\"" + data.authenticated +
        "\\" data-year=\\"" + year + "\\" data-origin=\\"" + location.origin + "\\">" +
        data.config.settings.name + "|" +
        data.config.services.map((entry) => entry.title).join(",") + "|" +
        data.config.projects.map((entry) => entry.title).join(",") +
        "</main>";
    }`,
  );

  const year = new Date().getFullYear();
  const anonymous = await app.request("/");
  assert.equal(anonymous.status, 200);
  assert.equal(anonymous.headers.get("cache-control"), "private, no-store");
  assert.match(
    anonymous.headers.get("server-timing") ?? "",
    /^template;dur=[\d.]+, config;dur=[\d.]+, monitor;dur=[\d.]+, render;dur=[\d.]+$/,
  );
  const anonHtml = await anonymous.text();
  assert.match(anonHtml, /<title>A &amp; &lt;B&gt; &quot;C&quot;<\/title>/);
  assert.match(
    anonHtml,
    /<link rel="icon" type="image\/svg\+xml" href="\/default-project\.svg" \/>/,
  );
  assert.doesNotMatch(anonHtml, /<!--ssr-head-->/);
  assert.match(
    anonHtml,
    new RegExp(
      `<div id="root"><main data-url="/" data-auth="false" data-year="${year}" data-origin="http://127\\.0\\.0\\.1:\\d+">Stabi Server\\|Public Service\\|Public Project</main></div>`,
    ),
  );
  assert.doesNotMatch(anonHtml, /Private Service/);
  assert.ok(
    anonHtml.indexOf('id="__SSR_DATA__"') <
      anonHtml.indexOf('id="early-dashboard-fetch"'),
  );
  assert.doesNotMatch(
    anonHtml,
    /<script id="__SSR_DATA__" type="application\/json">[\s\S]*<\/script><script>alert\(1\)<\/script>/,
  );
  const script = anonHtml.match(
    /<script id="__SSR_DATA__" type="application\/json">([\s\S]*?)<\/script>/,
  );
  assert(script);
  const embedded = JSON.parse(script[1]);
  assert.equal(embedded.data.authenticated, false);
  assert.equal(embedded.data.config.services.length, 1);
  assert.equal(embedded.data.config.services[0].title, "Public Service");
  assert.equal(
    embedded.data.config.projects[0].description,
    "Has </script><script>alert(1)</script> content",
  );
  assert.equal(embedded.location.hostname, "127.0.0.1");
  assert.match(embedded.location.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(embedded.year, year);

  const signedIn = await app.request("/", { headers: { Cookie: cookie } });
  assert.equal(signedIn.status, 200);
  assert.equal(signedIn.headers.get("cache-control"), "private, no-store");
  const signedInHtml = await signedIn.text();
  assert.match(
    signedInHtml,
    new RegExp(
      `<main data-url="/" data-auth="true" data-year="${year}" data-origin="[^"]+">Stabi Server\\|Public Service,Private Service\\|Public Project</main>`,
    ),
  );
  assert.match(signedInHtml, /Private Service/);

  const query = await app.request("/?view=all");
  assert.equal(query.status, 200);
  assert.match(await query.text(), /data-url="\/\?view=all"/);

  const forwarded = await app.request("/", {
    headers: {
      "X-Forwarded-Host": "alt.example.test:8443",
      "X-Forwarded-Proto": "https",
    },
  });
  assert.equal(forwarded.status, 200);
  assert.match(
    await forwarded.text(),
    /data-origin="https:\/\/alt\.example\.test:8443"/,
  );

  const head = await app.request("/", { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("cache-control"), "private, no-store");
  assert.match(head.headers.get("content-type") ?? "", /text\/html/);

  const otherRoute = await app.request("/catalog");
  assert.equal(otherRoute.status, 200);
  const otherHtml = await otherRoute.text();
  assert.match(otherHtml, /<div id="root"><\/div>/);
  assert.doesNotMatch(otherHtml, /__SSR_DATA__/);
});

test("SSR output lives outside the static root and cannot be fetched through encoded or normalized paths", async (t) => {
  const app = await instance(t);
  await installFakeSsr(
    app,
    `export function render() { return "<main>secret-bundle-check</main>"; }`,
  );
  const rendered = await app.request("/");
  assert.equal(rendered.status, 200);
  assert.match(await rendered.text(), /secret-bundle-check/);
  const rawGet = (path: string) =>
    new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = httpRequest(
        {
          host: app.host,
          port: app.port,
          path,
          method: "GET",
          headers: { Accept: "*/*" },
        },
        (res) => {
          let body = "";
          res.setEncoding("utf8");
          res.on("data", (chunk) => (body += chunk));
          res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
        },
      );
      req.on("error", reject);
      req.end();
    });
  for (const path of [
    "/server/entry-server.js",
    "/%73erver/entry-server.js",
    "//server/entry-server.js",
    "/server%2Fentry-server.js",
    "/icons/../server/entry-server.js",
  ]) {
    const response = await rawGet(path);
    assert.equal(response.status, 404, `${path} must not be served`);
    assert.doesNotMatch(
      response.body,
      /secret-bundle-check|export function render/,
    );
  }
});

test("SSR fails closed when the HTML template loses required anchors", async (t) => {
  const app = await instance(t);
  await installFakeSsr(
    app,
    `export function render() { return "<main>should-not-render</main>"; }`,
  );
  writeFileSync(
    join(app.dir, "index.html"),
    ssrTemplate.replace("<!--ssr-head-->", ""),
  );
  const originalError = console.error;
  console.error = () => {};
  try {
    const response = await app.request("/");
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-cache");
    const html = await response.text();
    assert.match(html, /<div id="root"><\/div>/);
    assert.doesNotMatch(html, /should-not-render|__SSR_DATA__/);
  } finally {
    console.error = originalError;
  }
});

test("SSR reloads a rebuilt server bundle and re-reads the HTML template", async (t) => {
  const app = await instance(t);
  await installFakeSsr(
    app,
    `export function render() { return "<main>build-one</main>"; }`,
  );
  assert.match(await (await app.request("/")).text(), /build-one/);
  const entryPath = join(app.ssrDir, "entry-server.js");
  writeFileSync(
    entryPath,
    `export function render() { return "<main>build-two</main>"; }`,
  );
  const future = new Date(Date.now() + 2000);
  utimesSync(entryPath, future, future);
  assert.match(await (await app.request("/")).text(), /build-two/);
  writeFileSync(
    join(app.dir, "index.html"),
    ssrTemplate.replace("/assets/app.js", "/assets/app2.js"),
  );
  const html = await (await app.request("/")).text();
  assert.match(html, /build-two/);
  assert.match(html, /\/assets\/app2\.js/);
});

test("SSR failures fall back to the client app without caching the error page", async (t) => {
  const app = await instance(t);
  await installFakeSsr(
    app,
    `export function render() { throw new Error("render boom"); }`,
  );
  const originalError = console.error;
  console.error = () => {};
  try {
    const response = await app.request("/");
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-cache");
    const html = await response.text();
    assert.match(html, /<div id="root"><\/div>/);
    assert.doesNotMatch(html, /__SSR_DATA__/);
    assert.match(html, /early-dashboard-fetch/);
  } finally {
    console.error = originalError;
  }
});

test("createApp rejects an SSR output directory inside the static root", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "dashboard-inside-ssr-"));
  const store = new Store(join(dir, "dashboard.sqlite"), "inside");
  t.after(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  assert.throws(
    () =>
      createApp(store, {
        origin,
        staticDir: dir,
        ssrDir: join(dir, "server"),
      }),
    /outside the static directory/,
  );
});

test("the real SSR entry renders the landing page with the supplied year", () => {
  const config = emptyConfig("Stabi");
  config.settings.name = "Stack & Home";
  config.settings.title = "Stack & Home";
  config.settings.owner = "Giray";
  config.machines = [
    {
      id: 1,
      name: "media",
      kind: "server",
      networkIds: [],
      link: "lan",
      host: "192.168.1.20",
    },
  ];
  config.services = [
    {
      id: 1,
      title: "Local App",
      description: "On LAN",
      icon: "server.svg",
      enabled: true,
      visibility: "public",
      machineId: 1,
      localUrl: "http://{host}:8080",
      externalUrl: "https://app.example.test",
    },
  ];
  config.projects = [
    {
      id: 1,
      title: "Tally",
      description: "Habit tracker",
      icon: "default-project.svg",
      enabled: true,
      visibility: "public",
      machineId: 1,
      externalUrl: "https://tally.example.test",
      tags: ["iOS", "Swift"],
    },
  ];
  const data: DashboardData = {
    instanceId: "ssr-test",
    revision: 1,
    authenticated: false,
    config,
  };
  const markup = renderLanding(
    "/",
    data,
    {
      origin: "https://dashboard.example.test",
      hostname: "dashboard.example.test",
    },
    2031,
  );
  assert.match(markup, /Hover a node to scan it/);
  assert.match(markup, /Local App/);
  assert.match(markup, />iOS</);
  assert.match(markup, />Swift</);
  assert.match(markup, /http:\/\/192\.168\.1\.20:8080/);
  // Machine hosts resolve local links without being displayed as labels.
  assert.doesNotMatch(markup.replace(/<[^>]*>/g, " "), /192\.168\.1\.20/);
  assert.match(markup, /2031/);
  assert.match(markup, /Giray/);
  assert.match(markup, /Stack/);
  // The LAN version toggle is only rendered for signed-in administrators.
  assert.doesNotMatch(markup, /type="checkbox"/);
  assert.doesNotMatch(markup, /LAN version/);

  config.services.push({
    id: 2,
    title: "Private Vault",
    description: "Signed in only",
    icon: "server.svg",
    enabled: true,
    visibility: "private",
    machineId: 1,
    localUrl: "http://{host}:3000",
  });
  const signedInMarkup = renderLanding(
    "/",
    { ...data, authenticated: true },
    {
      origin: "https://dashboard.example.test",
      hostname: "dashboard.example.test",
    },
    2031,
  );
  const toggle = signedInMarkup.match(/<input[^>]*type="checkbox"[^>]*>/)?.[0];
  assert.ok(toggle);
  assert.doesNotMatch(toggle, /checked/);
  assert.match(signedInMarkup, /LAN version/);
  // The default signed-in view is the public version: private entries and
  // local links stay hidden until the LAN version checkbox is checked.
  assert.match(signedInMarkup, /Local App/);
  assert.match(signedInMarkup, /https:\/\/app\.example\.test/);
  assert.doesNotMatch(signedInMarkup, /192\.168\.1\.20:8080/);
  assert.doesNotMatch(signedInMarkup, /Private Vault/);
});

test("custom map layers stay click-through around their nodes", () => {
  const config = emptyConfig("Map");
  config.machines = [
    {
      id: 1,
      name: "casa",
      kind: "server",
      networkIds: [1],
      link: "lan",
      mapPosition: { x: 47.8, y: 57.3 },
    },
  ];
  config.networks = [
    {
      id: 1,
      name: "Tailscale",
      kind: "tailscale",
      mapPosition: { x: 55.4, y: 79 },
    },
  ];
  const markup = renderLanding(
    "/",
    {
      instanceId: "map-layer-test",
      revision: 1,
      authenticated: false,
      config,
    },
    {
      origin: "https://dashboard.example.test",
      hostname: "dashboard.example.test",
    },
    2031,
  );
  // Both full-canvas layers must ignore pointer events so they cannot cover
  // each other's nodes; only the positioned nodes themselves accept input.
  assert.equal(
    (markup.match(/pointer-events-none absolute inset-0 z-10 block w-full/g) ?? [])
      .length,
    2,
  );
  assert.match(markup, /pointer-events-auto absolute flex min-w-0/);
  assert.match(markup, /pointer-events-auto absolute flex w-auto/);
});

test("footers display the package version", () => {
  assert.equal(APP_VERSION, `v${packageVersion}`);
  const home = renderLanding(
    "/",
    {
      instanceId: "version-test",
      revision: 1,
      authenticated: false,
      config: emptyConfig("version-test"),
    },
    {
      origin: "https://dashboard.example.test",
      hostname: "dashboard.example.test",
    },
    2031,
  );
  assert.ok(home.includes(`>${APP_VERSION}<`));
  const shell = renderToStaticMarkup(
    createElement(
      StaticRouter,
      { location: "/catalog" },
      createElement(SiteShell, { owner: "Version Test", children: "Page body" }),
    ),
  );
  assert.ok(shell.includes(`>${APP_VERSION}<`));
});

test("release versions are bumped, validated, and written to package.json", (t) => {
  assert.equal(nextReleaseVersion("2.1.0", "patch"), "2.1.1");
  assert.equal(nextReleaseVersion("2.1.0", "minor"), "2.2.0");
  assert.equal(nextReleaseVersion("2.1.0", "major"), "3.0.0");
  assert.equal(nextReleaseVersion("2.1.0", "patch", "v2.4.0"), "2.4.0");
  assert.throws(
    () => nextReleaseVersion("2.1.0", "patch", "2.1.0"),
    /greater than current version/,
  );
  assert.throws(
    () => nextReleaseVersion("2.1.0", "patch", "2.0.9"),
    /greater than current version/,
  );
  assert.throws(() => nextReleaseVersion("2.1.0", "patch", "2.2"), /MAJOR/);
  assert.throws(() => nextReleaseVersion("2.1.0", "feature"), /patch, minor, or major/);

  const dir = mkdtempSync(join(tmpdir(), "release-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const packagePath = join(dir, "package.json");
  writeFileSync(packagePath, `${JSON.stringify({ name: "release-test", version: "2.1.0" }, null, 2)}\n`);
  updatePackageVersion(packagePath, "2.2.0");
  assert.deepEqual(JSON.parse(readFileSync(packagePath, "utf8")), {
    name: "release-test",
    version: "2.2.0",
  });
  assert.throws(() => updatePackageVersion(packagePath, "2.2"), /MAJOR/);
});

test("getAppData resolves local URLs with the supplied client location", () => {
  const config = emptyConfig("loc");
  config.machines = [
    {
      id: 1,
      name: "media",
      kind: "server",
      host: "192.168.1.20",
      networkIds: [],
      link: "lan",
    },
    {
      id: 2,
      name: "nas",
      kind: "nas",
      networkIds: [],
      link: "lan",
    },
  ];
  config.services = [
    {
      id: 1,
      title: "machine-host",
      icon: "server.svg",
      enabled: true,
      visibility: "public",
      machineId: 1,
      localUrl: "http://{host}:8080",
    },
    {
      id: 2,
      title: "fallback-host",
      icon: "server.svg",
      enabled: true,
      visibility: "public",
      machineId: 2,
      localUrl: "http://{host}:9000",
    },
    {
      id: 3,
      title: "relative",
      icon: "server.svg",
      enabled: true,
      visibility: "public",
      localUrl: "/status",
    },
  ];
  const resolved = getAppData(config, {
    origin: "https://garage.example.test:8443",
    hostname: "garage.example.test",
  });
  const localUrls = Object.fromEntries(
    resolved.localServices.map((entry) => [entry.title, entry.localUrl]),
  );
  assert.equal(localUrls["machine-host"], "http://192.168.1.20:8080");
  assert.equal(localUrls["fallback-host"], "http://garage.example.test:9000");
  assert.equal(localUrls.relative, "https://garage.example.test:8443/status");
});

test("sortable lists move items before and after their drag target", () => {
  const items = ["a", "b", "c", "d"];
  assert.deepEqual(moveItem(items, 0, 2, "after"), ["b", "c", "a", "d"]);
  assert.deepEqual(moveItem(items, 3, 1, "before"), ["a", "d", "b", "c"]);
  assert.deepEqual(moveItem(items, 2, 0, "before"), ["c", "a", "b", "d"]);
  assert.equal(moveItem(items, 1, 1, "after"), items);
  assert.equal(moveItem(items, -1, 2, "before"), items);
  const entries = [{ id: 1 }, { id: 2 }, { id: 3 }];
  assert.deepEqual(
    reorderItems(
      entries,
      (entry) => String(entry.id),
      "3",
      "1",
      "before",
    ).map((entry) => entry.id),
    [3, 1, 2],
  );
});

test("missing assets 404 instead of the SPA shell; real assets cache immutably", async (t) => {
  const app = await instance(t);
  const missing = await app.request("/assets/nope.js", {
    headers: { Accept: "*/*" },
  });
  assert.equal(missing.status, 404);
  assert.doesNotMatch(await missing.text(), /Dashboard SPA/);
  const asset = await app.request("/assets/app.js");
  assert.equal(asset.status, 200);
  assert.match(asset.headers.get("cache-control")!, /immutable/);
  assert.equal(await asset.text(), "console.log(1);");
  const compressed = brotliCompressSync("console.log(1);");
  writeFileSync(join(app.dir, "assets", "app.js.br"), compressed);
  const br = await app.request("/assets/app.js?v=1", {
    headers: { "Accept-Encoding": "gzip, br" },
  });
  assert.equal(br.headers.get("content-encoding"), "br");
  assert.equal(br.headers.get("content-length"), String(compressed.length));
  assert.match(br.headers.get("content-type")!, /javascript/);
  assert.match(br.headers.get("cache-control")!, /immutable/);
  assert.match(br.headers.get("vary")!, /Accept-Encoding/i);
  assert.equal(await br.text(), "console.log(1);");
  const plain = await app.request("/assets/app.js", {
    headers: { "Accept-Encoding": "br;q=0, identity" },
  });
  assert.equal(plain.headers.get("content-encoding"), null);
  assert.equal(await plain.text(), "console.log(1);");
  writeFileSync(join(app.dir, "server.svg"), "<svg />");
  const image = await app.request("/server.svg");
  assert.equal(image.status, 200);
  assert.match(image.headers.get("cache-control")!, /max-age=604800/);
  const deepLink = await app.request("/some/unknown/page", {
    headers: { Accept: "text/html" },
  });
  assert.equal(deepLink.status, 200);
  assert.match(await deepLink.text(), /Dashboard SPA/);
});

test("forwarded headers from non-loopback peers are ignored without TRUSTED_PROXIES", async (t) => {
  const lan = Object.values(networkInterfaces())
    .flat()
    .find((entry) => entry?.family === "IPv4" && !entry.internal)?.address;
  if (!lan) {
    t.skip("no non-loopback interface to act as an untrusted peer");
    return;
  }
  const app = await instance(t, "stabi", undefined, { host: lan });
  const spoofed = await app.request("/api/login", {
    method: "POST",
    headers: {
      Origin: "https://evil.example.test",
      "Content-Type": "application/json",
      "X-Forwarded-Host": "evil.example.test",
      "X-Forwarded-Proto": "https",
    },
    body: JSON.stringify({ password: "wrong" }),
  });
  assert.equal(spoofed.status, 403);
});

test("configured trusted proxies may supply forwarded headers", async (t) => {
  const trusted = await instance(t, "stabi", undefined, {
    trustProxy: "127.0.0.1",
  });
  const throughProxy = await trusted.request("/api/login", {
    method: "POST",
    headers: {
      Origin: "https://evil.example.test",
      "Content-Type": "application/json",
      "X-Forwarded-Host": "evil.example.test",
      "X-Forwarded-Proto": "https",
    },
    body: JSON.stringify({ password: "wrong" }),
  });
  // The origin check passes, so the request reaches the login handler (401 for
  // a wrong password) instead of being rejected as cross-site (403).
  assert.equal(throughProxy.status, 401);
});

test("a full throttle bucket never locks out the real administrator", async (t) => {
  const app = await instance(t);
  for (let attempt = 0; attempt < 10; attempt++) {
    const response = await app.send("/api/login", { password: "wrong" });
    assert.equal(response.status, 401);
  }
  assert.equal(
    (await app.send("/api/login", { password: "wrong" })).status,
    429,
  );
  // The correct password still signs in even though the bucket is full.
  await app.login();
});

test("all machines and networks are published to every viewer while private entries stay hidden", async (t) => {
  const app = await instance(t);
  const cookie = await app.login();
  const record = await app.read(cookie);
  record.config.machines = [
    {
      id: 1,
      name: "media-server",
      kind: "server",
      description: "Runs the media stack",
      host: "192.168.1.20",
      networkIds: [1, 2],
      uplinkId: 2,
      link: "tailscale",
    },
    {
      id: 2,
      name: "private-desktop",
      kind: "desktop",
      host: "192.168.1.30",
      networkIds: [3],
      link: "lan",
    },
    { id: 3, name: "docs-node", kind: "server", networkIds: [1], link: "lan" },
  ];
  record.config.networks = [
    { id: 1, name: "media-net", kind: "router", description: "Media group" },
    { id: 2, name: "shared-net", kind: "tailscale" },
    { id: 3, name: "office-net", kind: "warp" },
    { id: 4, name: "empty-net", kind: "generic" },
  ];
  record.config.services = [
    {
      id: 1,
      title: "public-on-media",
      icon: "server.svg",
      visibility: "public",
      enabled: true,
      machineId: 1,
      externalUrl: "https://public.example.test",
      localUrl: "http://{host}:8080",
    },
    {
      id: 2,
      title: "private-on-desktop",
      icon: "server.svg",
      visibility: "private",
      enabled: true,
      machineId: 2,
    },
  ];
  record.config.projects = [
    {
      id: 1,
      title: "public-docs",
      icon: "default-project.svg",
      visibility: "public",
      enabled: true,
      machineId: 3,
      externalUrl: "https://docs.example.test",
    },
  ];
  assert.equal(
    (
      await app.send(
        "/api/admin/config",
        { revision: record.revision, config: record.config },
        cookie,
        "PUT",
      )
    ).status,
    200,
  );

  const anonymous: DashboardData = await (
    await app.request("/api/dashboard")
  ).json();
  // Every machine and network is published so anonymous viewers see the same
  // topology map, including hosts, descriptions, and network membership.
  assert.deepEqual(anonymous.config.machines, record.config.machines);
  assert.deepEqual(anonymous.config.networks, record.config.networks);
  assert.deepEqual(
    anonymous.config.services.map((item) => item.id),
    [1],
  );
  assert.deepEqual(
    anonymous.config.projects.map((item) => item.id),
    [1],
  );
  assert.equal(anonymous.config.services[0].machineId, 1);
  assert.equal(anonymous.config.projects[0].machineId, 3);
  assert.doesNotMatch(JSON.stringify(anonymous), /private-on-desktop/);

  const signedIn: DashboardData = await (
    await app.request("/api/dashboard", { headers: { Cookie: cookie } })
  ).json();
  assert.deepEqual(signedIn.config.machines, anonymous.config.machines);
  assert.deepEqual(signedIn.config.networks, anonymous.config.networks);
  assert.equal(signedIn.config.machines[0].host, "192.168.1.20");
  assert.equal(signedIn.config.machines[0].uplinkId, 2);
  assert.equal(signedIn.config.machines[0].link, "tailscale");
  assert.deepEqual(signedIn.config.machines[0].networkIds, [1, 2]);
  assert.deepEqual(signedIn.config.machines[1].networkIds, [3]);
  assert.deepEqual(
    signedIn.config.services.map((item) => item.id),
    [1, 2],
  );

  // A stored config from before the machine and network models is normalized
  // on read.
  const legacy = JSON.parse(JSON.stringify(emptyConfig("legacy")));
  delete legacy.machines;
  delete legacy.networks;
  app.store.db
    .prepare("UPDATE config SET content = ? WHERE id = 1")
    .run(JSON.stringify(legacy));
  const adminConfig: ConfigRecord = await (
    await app.request("/api/admin/config", { headers: { Cookie: cookie } })
  ).json();
  assert.deepEqual(adminConfig.config.machines, []);
  assert.deepEqual(adminConfig.config.networks, []);
  const legacyDashboard: DashboardData = await (
    await app.request("/api/dashboard")
  ).json();
  assert.deepEqual(legacyDashboard.config.machines, []);
  assert.deepEqual(legacyDashboard.config.networks, []);

  // Configs from the single-network model promote networkId to networkIds.
  const singleNetwork = JSON.parse(
    JSON.stringify(emptyConfig("legacy-networks")),
  );
  singleNetwork.networks = [{ id: 1, name: "old-net" }];
  singleNetwork.machines = [
    { id: 1, name: "old-machine", kind: "server", link: "lan", networkId: 1 },
  ];
  app.store.db
    .prepare("UPDATE config SET content = ? WHERE id = 1")
    .run(JSON.stringify(singleNetwork));
  const migrated: ConfigRecord = await (
    await app.request("/api/admin/config", { headers: { Cookie: cookie } })
  ).json();
  assert.deepEqual(migrated.config.machines[0].networkIds, [1]);
  assert.equal("networkId" in migrated.config.machines[0], false);
  assert.equal(migrated.config.networks[0].kind, "generic");
  const migratedDashboard: DashboardData = await (
    await app.request("/api/dashboard", { headers: { Cookie: cookie } })
  ).json();
  assert.deepEqual(migratedDashboard.config.machines[0].networkIds, [1]);
  assert.equal("networkId" in migratedDashboard.config.machines[0], false);
});

test("cloud machines are accepted and labeled for managed deployments", async (t) => {
  const app = await instance(t);
  const cookie = await app.login();
  const record = await app.read(cookie);
  const config = structuredClone(record.config);
  config.machines = [
    { id: 1, name: "vercel", kind: "cloud", link: "tunnel", networkIds: [] },
  ];
  const saved = await app.send(
    "/api/admin/config",
    { revision: record.revision, config },
    cookie,
    "PUT",
  );
  assert.equal(saved.status, 200);
  const stored = await app.read(cookie);
  assert.equal(stored.config.machines[0].kind, "cloud");
  assert.equal(machineKindLabel("cloud"), "Cloud");
  const invalid = structuredClone(stored.config);
  invalid.machines[0].kind = "unknown" as Machine["kind"];
  const rejected = await app.send(
    "/api/admin/config",
    { revision: stored.revision, config: invalid },
    cookie,
    "PUT",
  );
  assert.equal(rejected.status, 400);
  assert.equal((await app.read(cookie)).config.machines[0].kind, "cloud");
});

test("machine hostable flags are optional and preserved", async (t) => {
  const app = await instance(t);
  const cookie = await app.login();
  const record = await app.read(cookie);
  const config = structuredClone(record.config);
  config.machines = [
    {
      id: 1,
      name: "router",
      kind: "router",
      hostable: false,
      link: "lan",
      networkIds: [],
    },
    {
      id: 2,
      name: "server",
      kind: "server",
      hostable: true,
      link: "lan",
      networkIds: [],
    },
    { id: 3, name: "legacy", kind: "server", link: "lan", networkIds: [] },
  ];
  const saved = await app.send(
    "/api/admin/config",
    { revision: record.revision, config },
    cookie,
    "PUT",
  );
  assert.equal(saved.status, 200);
  const stored = await app.read(cookie);
  assert.equal(stored.config.machines[0].hostable, false);
  assert.equal(stored.config.machines[1].hostable, true);
  assert.equal(stored.config.machines[2].hostable, undefined);
  assert.equal(machineHostable(stored.config.machines[0]), false);
  assert.equal(machineHostable(stored.config.machines[1]), true);
  assert.equal(machineHostable(stored.config.machines[2]), true);
  const invalid = structuredClone(stored.config);
  invalid.machines[0].hostable = "no" as unknown as boolean;
  const rejected = await app.send(
    "/api/admin/config",
    { revision: stored.revision, config: invalid },
    cookie,
    "PUT",
  );
  assert.equal(rejected.status, 400);
  assert.equal((await app.read(cookie)).config.machines[0].hostable, false);
});

test("machine references and IDs are validated before saving", async (t) => {
  const app = await instance(t);
  const cookie = await app.login();
  const record = await app.read(cookie);
  const config = structuredClone(record.config);
  config.networks = [
    { id: 1, name: "lan", kind: "router" },
    { id: 2, name: "shared", kind: "tailscale" },
  ];
  config.machines = [
    {
      id: 1,
      name: "media-server",
      kind: "server",
      link: "lan",
      networkIds: [1, 2],
    },
    {
      id: 2,
      name: "desktop",
      kind: "desktop",
      link: "tailscale",
      uplinkId: 1,
      networkIds: [],
    },
  ];
  config.services = [
    {
      id: 1,
      title: "attached",
      icon: "server.svg",
      visibility: "private",
      enabled: true,
      machineId: 1,
    },
  ];
  config.projects = [
    {
      id: 1,
      title: "hosted-project",
      icon: "default-project.svg",
      visibility: "public",
      enabled: true,
      machineId: 1,
    },
  ];
  assert.equal(
    (
      await app.send(
        "/api/admin/config",
        { revision: record.revision, config },
        cookie,
        "PUT",
      )
    ).status,
    200,
  );

  const [gateway, desktop] = config.machines;
  const invalid = [
    { ...config, machines: [config.machines[0], config.machines[0]] },
    {
      ...config,
      machines: [{ ...gateway, uplinkId: 1 }, desktop],
    },
    {
      ...config,
      machines: [{ ...gateway, uplinkId: 99 }, desktop],
    },
    {
      ...config,
      machines: [{ ...gateway, uplinkId: 2 }, { ...desktop, uplinkId: 1 }],
    },
    {
      ...config,
      services: [{ ...config.services[0], machineId: 99 }],
    },
    {
      ...config,
      projects: [{ ...config.projects[0], machineId: 99 }],
    },
    {
      ...config,
      machines: [{ ...gateway, networkIds: [99] }, desktop],
    },
    {
      ...config,
      machines: [{ ...gateway, networkIds: [1, 1] }, desktop],
    },
    {
      ...config,
      networks: [
        { id: 1, name: "lan" },
        { id: 1, name: "duplicate" },
      ],
    },
    {
      ...config,
      networks: [{ id: 1, name: "   " }],
    },
  ];
  for (const candidate of invalid) {
    assert.equal(
      (
        await app.send(
          "/api/admin/config",
          { revision: 2, config: candidate },
          cookie,
          "PUT",
        )
      ).status,
      400,
    );
  }
  assert.equal((await app.read(cookie)).revision, 2);
  assert.deepEqual((await app.read(cookie)).config, config);
});
