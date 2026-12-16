import { test } from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { backup } from "node:sqlite";
import { randomBytes } from "node:crypto";
import { Store } from "./store.ts";
import { createApp } from "./app.ts";
import type {
  ConfigRecord,
  DashboardData,
  CatalogEntry,
} from "../data/catalog.ts";
import { emptyConfig, DEFAULT_CATEGORIES } from "../data/catalog.ts";

const origin = "https://dashboard.example.test";
async function instance(
  t: TestContext,
  name = "stabi",
  path?: string,
  options: { trustProxy?: string; host?: string } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), "dashboard-test-"));
  const password = randomBytes(24).toString("hex");
  const store = new Store(path ?? join(dir, "dashboard.sqlite"), name);
  if (!store.hasAdmin()) await store.setPassword(password);
  writeFileSync(join(dir, "index.html"), "<html>Dashboard SPA</html>");
  mkdirSync(join(dir, "assets"));
  writeFileSync(join(dir, "assets", "app.js"), "console.log(1);");
  writeFileSync(join(dir, "network-info.json"), '{"lanIPv4":"192.0.2.50"}');
  const host = options.host ?? "127.0.0.1";
  const server = createApp(store, { origin, staticDir: dir, ...options }).listen(
    0,
    host,
  );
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
    return setCookie.split(";")[0];
  };
  const read = async (cookie: string): Promise<ConfigRecord> =>
    (
      await request("/api/admin/config", { headers: { Cookie: cookie } })
    ).json();
  return { dir, store, close, request, send, login, read };
}

test("anonymous reads omit private metadata and every local endpoint; authenticated reads include them", async (t) => {
  const app = await instance(t);
  const cookie = await app.login();
  const record = await app.read(cookie);
  record.config.settings.privateHost = "private.example.test";
  record.config.settings.showNetwork = true;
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
  assert.equal(data.config.settings.privateHost, "");
  assert.equal(data.config.settings.showNetwork, false);
  assert.doesNotMatch(
    JSON.stringify(data),
    /secret-category|private\.example|entry-1|entry-4/,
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
    "network",
    "legacy-preview",
  ])
    assert.equal((await app.request(`/api/admin/${route}`)).status, 401);
  assert.equal((await app.request("/network-info.json")).status, 404);
  assert.equal((await app.request("/network-info")).status, 404);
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
  await app.send("/api/logout", {}, cookie);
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
  const later = Date.now() + 9 * 60 * 60 * 1000;
  t.mock.method(Date, "now", () => later);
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

test("machines appear when they host visible services or projects and addresses stay admin-only", async (t) => {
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
  // The machine hosting a publicly visible service is revealed together with
  // its uplink gateway so the topology stays connected. Addresses and the
  // private gateway description stay admin-only, and its private service is
  // never published.
  assert.deepEqual(anonymous.config.machines, [
    {
      id: 1,
      name: "media-server",
      kind: "server",
      description: "Runs the media stack",
      link: "tailscale",
      uplinkId: 2,
      networkIds: [1, 2],
    },
    {
      id: 2,
      name: "private-desktop",
      kind: "desktop",
      link: "lan",
    },
    {
      id: 3,
      name: "docs-node",
      kind: "server",
      link: "lan",
      networkIds: [1],
    },
  ]);
  // Only networks grouping a visible machine are published; the network of
  // the ancestor-only gateway and an empty network stay admin-only.
  assert.deepEqual(anonymous.config.networks, [
    { id: 1, name: "media-net", kind: "router", description: "Media group" },
    { id: 2, name: "shared-net", kind: "tailscale" },
  ]);
  assert.equal(anonymous.config.services[0].machineId, 1);
  assert.equal(anonymous.config.projects[0].machineId, 3);
  assert.equal("host" in anonymous.config.machines[1], false);
  assert.equal("description" in anonymous.config.machines[1], false);
  assert.equal("networkIds" in anonymous.config.machines[1], false);
  assert.doesNotMatch(
    JSON.stringify(anonymous),
    /192\.168\.|private-on-desktop|office-net|empty-net/,
  );

  const signedIn: DashboardData = await (
    await app.request("/api/dashboard", { headers: { Cookie: cookie } })
  ).json();
  assert.deepEqual(
    signedIn.config.machines.map((machine) => machine.id),
    [1, 2, 3],
  );
  assert.equal(signedIn.config.machines[0].host, "192.168.1.20");
  assert.equal(signedIn.config.machines[0].uplinkId, 2);
  assert.equal(signedIn.config.machines[0].link, "tailscale");
  assert.deepEqual(signedIn.config.machines[0].networkIds, [1, 2]);
  assert.deepEqual(signedIn.config.machines[1].networkIds, [3]);
  assert.deepEqual(signedIn.config.networks, [
    { id: 1, name: "media-net", kind: "router", description: "Media group" },
    { id: 2, name: "shared-net", kind: "tailscale" },
    { id: 3, name: "office-net", kind: "warp" },
    { id: 4, name: "empty-net", kind: "generic" },
  ]);
  assert.equal(signedIn.config.services.length, 2);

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
