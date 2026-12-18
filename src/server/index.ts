import { readFileSync } from "node:fs";
import { Store } from "./store.ts";
import { createApp } from "./app.ts";

process.umask(0o077);
const origin = process.env.PUBLIC_ORIGIN ?? "http://localhost:5173";
if (process.env.NODE_ENV === "production" && !origin.startsWith("https://")) {
  throw new Error(
    "Production requires an HTTPS PUBLIC_ORIGIN and a TLS reverse proxy.",
  );
}
const store = new Store(
  process.env.DATABASE_PATH ?? "data/dashboard.sqlite",
  process.env.INSTANCE_NAME ?? "localhost",
);
if (!store.hasAdmin() && process.env.ADMIN_PASSWORD_FILE) {
  await store.setPassword(
    readFileSync(process.env.ADMIN_PASSWORD_FILE, "utf8").trimEnd(),
  );
}
const app = createApp(store, {
  origin,
  staticDir: "dist",
  ssrDir: "dist-ssr",
  trustProxy: process.env.TRUSTED_PROXIES,
});
const server = app.listen(
  Number(process.env.PORT ?? 3000),
  process.env.HOST ?? "127.0.0.1",
  () => {
    console.log(
      "Dashboard API ready. Administrator configured:",
      store.hasAdmin(),
    );
  },
);
for (const signal of ["SIGTERM", "SIGINT"])
  process.on(signal, () => {
    server.close(() => {
      store.close();
      process.exit(0);
    });
  });
