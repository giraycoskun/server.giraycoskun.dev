# Server Dashboard

A self-hosted dashboard for services and projects, with an admin board that edits content at runtime. The same application can run on multiple servers; each installation keeps its own name, catalog, links, credentials, and SQLite database.

## What changed

The dashboard is no longer tied to a build-time catalog or to `localhost`:

- The landing page, Port Mapper, social links, title, logo, and favicon come from `/api/dashboard`.
- `/admin` edits the instance name, branding, links, services, and projects without a rebuild.
- Private entries require an administrator session, including on LAN and Tailscale.
- Each installation owns a SQLite file; deployments use the same image with separate volumes.
- The old dual-build (`dist-local` / `dist-external`) and source-pulling webhook deployment were retired.

## Architecture

```text
Browser
  └── proxy container (Nginx, TLS on host :80/:443, renders nginx.conf)
        └── dashboard container (Node/Express, one per installation)
              ├── serves dist/ (React SPA)
              ├── /api/dashboard (filtered public/private content)
              ├── /api/admin/* (authenticated, validated edits)
              └── /data/dashboard.sqlite (persistent volume)
```

The server is a single Node process. SQLite is opened with WAL mode and a busy timeout; run one application writer per database volume. Do not put the SQLite file on a shared network filesystem.

## Local development

Requirements: Node.js **24.13+** (for the built-in `node:sqlite`) and pnpm 12.

```bash
pnpm install
pnpm dev:api     # API on http://127.0.0.1:3000
pnpm dev         # Vite on http://localhost:5173, proxies /api
```

Set the first administrator password. The password is read from stdin, never from a command-line argument:

```bash
printf '%s\n' 'a-long-unique-password' | pnpm admin:password
```

Then open `http://localhost:5173/admin` and sign in.

The dev database is `data/dashboard.sqlite` (ignored by Git). A fresh instance starts empty and private; nothing from the old catalog is seeded automatically.

### Import the existing catalog

In **Admin → Backup**, choose **Preview existing catalog**. The preview shows every imported entry, its local/external/source URLs, and its visibility:

- services with an external URL become **Public**;
- local-only services become **Public summary** (name, description, and icon, no links or port);
- the four links from the old landing page are included.

Nothing is written until you confirm **Replace and save**. Review the preview first, especially if you are importing on a new server such as `stabi`.

## Admin board

| Section | What it changes |
| --- | --- |
| General | Server name, browser title, description, owner byline, logo, favicon |
| Services / Projects | Add, edit, delete, reorder, enable/disable, URLs, port, icon, visibility |
| Links | Public social/useful links and their order |
| Access | Private service hostname, network display, browser reachability checks |
| Backup | Content export/import, legacy catalog preview, saved-change history |

Saves are transactional and revision-checked. A second tab that saves an older revision receives `409 Conflict` instead of overwriting the newer content. Each save is recorded in the change history.

Content exports contain private URLs but never passwords or sessions. Operational database backups are separate and protected.

## Visibility model

| Visibility | Anonymous response | Signed-in response |
| --- | --- | --- |
| Private | Omitted entirely | Full entry |
| Public | Name, description, icon, external/source URLs | Full entry |
| Public summary | Name, description, icon only | Full entry |

Private data, local URLs, internal ports, categories, the private hostname, and network addresses never appear in anonymous API responses. The API sends `Cache-Control: private, no-store`; do not put it behind a shared cache.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PUBLIC_ORIGIN` | `http://localhost:5173` | Exact browser origin; required to be HTTPS when `NODE_ENV=production` |
| `PORT` | `3000` | API/static listen port |
| `HOST` | `127.0.0.1` | Bind address; Docker uses `0.0.0.0` |
| `DATABASE_PATH` | `data/dashboard.sqlite` | SQLite file; Docker uses `/data/dashboard.sqlite` |
| `INSTANCE_NAME` | `Server` | Name used only when creating a new database |
| `ADMIN_PASSWORD_FILE` | unset | Optional file read once to bootstrap the first password |
| `TRUSTED_PROXIES` | unset | Comma-separated proxy IPs/CIDRs; leave empty unless the proxy is trusted. Behind a proxy this is also how the app sees real client networks |

`INSTANCE_NAME` does not rename an existing instance and does not change the machine's hostname, DNS, or TLS certificate. Use **Admin → General** for the display name.

## Deployment with Docker Compose

The whole stack runs as containers: the dashboard serves the app and API, and a bundled Nginx container terminates TLS in front of it. Nothing is installed on the host system itself.

```bash
cp env.example .env
# Set PUBLIC_ORIGIN and DASHBOARD_DOMAIN to the real HTTPS URL.
mkdir -p certs
# Put fullchain.pem and privkey.pem into ./certs (or set TLS_MOUNT/TLS_CERT/TLS_KEY).
docker compose up -d --build
```

`dashboard` runs on the pinned, app-internal `appnet` network and has no published host port; only the `proxy` container is reachable on the host's 80/443. The database lives in the `dashboard-data` volume. The proxy renders `nginx.conf` (an envsubst template) at startup with `DASHBOARD_DOMAIN`, `TLS_CERT`, and `TLS_KEY` from the environment.

### TLS certificates

Mount an existing pair into `./certs`, or obtain one with the optional certbot profile — it shares the webroot and certificate directory with the proxy:

```bash
docker compose --profile certbot run --rm certbot \
  certonly --webroot -w /var/www/certbot \
  -d stabi.example.com --email you@example.com --agree-tos
docker compose exec proxy nginx -s reload
```

Certbot writes into the `TLS_MOUNT` directory (`./certs` by default), so `fullchain.pem`/`privkey.pem` appear where the proxy already mounts them.

`PUBLIC_ORIGIN` must exactly match the browser URL (scheme and host). Writes require that origin and `Content-Type: application/json`; this is the CSRF boundary.

### Bootstrapping the first administrator

For a new Docker installation, set the password before exposing the instance:

```bash
docker compose run --rm -T dashboard node src/server/manage.ts password < /path/to/password-file
```

Or set `ADMIN_PASSWORD_FILE` to a mounted secret file; it is read only when no administrator exists. Public registration is disabled.

### A second server called `stabi`

Each server runs its own copy of this stack with its own `.env`, certificate, and database volume — the images are identical, the content is not:

```bash
# stabi/.env
PUBLIC_ORIGIN=https://stabi.example.com
DASHBOARD_DOMAIN=stabi.example.com
INSTANCE_NAME=stabi
```

Then open `https://stabi.example.com/admin`, set its password, import or create its content, and rename it under **General**. Changes on `stabi` do not affect `localhost`; the two databases are independent.

## Backups, upgrades, and restore

Create a consistent SQLite backup (never copy a live WAL file by itself):

```bash
pnpm db:backup /safe/path/dashboard-$(date +%Y%m%d-%H%M).sqlite
```

In Docker:

```bash
docker compose exec dashboard node src/server/manage.ts backup /data/backup.sqlite
docker compose cp dashboard:/data/backup.sqlite ./backup.sqlite
```

Before an image upgrade, take a backup. The app checks the schema version on startup and refuses an unknown version rather than modifying it. To restore, stop the app, **delete the leftover `dashboard.sqlite-wal` and `dashboard.sqlite-shm` files before replacing the main file** — a stale WAL can otherwise replay deleted pages over the restored backup — then start the app and confirm the admin login and dashboard. Backups include authentication hashes and private content; protect them.

## API

| Route | Access | Purpose |
| --- | --- | --- |
| `GET /api/health` | public | Process and database health |
| `GET /api/dashboard` | public, filtered | Settings and visible entries |
| `GET /api/session` | public | Signed-in and configured state |
| `POST /api/login` | public, origin-checked, throttled | Create a session |
| `POST /api/logout` | public, origin-checked | Revoke the current session |
| `GET/PUT /api/admin/config` | admin | Read/replace the revisioned configuration |
| `GET /api/admin/history` | admin | Recent saved changes |
| `GET /api/admin/icons` | admin | Bundled icon keys |
| `GET /api/admin/network` | admin | Runtime LAN/Tailscale/public addresses |
| `GET /api/admin/export` | admin | Content export |
| `POST /api/admin/import-preview` | admin | Validate an import without saving |
| `GET /api/admin/legacy-preview` | admin | Preview this repository's old catalog |

`/network-info` and `/network-info.json` return `404`; address snapshots are no longer published.

## Tests and checks

```bash
pnpm test      # API integration tests, including privacy and multi-instance cases
pnpm lint
pnpm build
```

The tests cover anonymous field filtering, session expiry/revocation, origin checks, stale revisions, unsafe URLs and icons, legacy migration counts, import/export, SPA deep links, independent instances, restart persistence, and backup restore.

## Project structure

| Path | Purpose |
| --- | --- |
| `src/App.tsx` | Landing page and router |
| `src/pages/admin.tsx` | Admin board |
| `src/pages/ports.tsx` | Port Mapper |
| `src/data/catalog.ts` | Shared schemas, types, and empty-instance defaults |
| `src/data/data.ts` | Runtime API client and dashboard data hooks |
| `src/server/app.ts` | Express routes, filtering, validation, sessions |
| `src/server/store.ts` | SQLite schema, transactional saves, password hashes, sessions |
| `src/server/index.ts` | Production/dev entrypoint |
| `src/server/manage.ts` | Password and backup CLI |
| `src/server/app.test.ts` | API integration tests |
| `src/data/catalog.json` | Legacy catalog used only by the import preview |
| `Dockerfile`, `compose.yaml` | Portable image and single-instance Compose setup |
| `nginx.conf` | Reverse-proxy template |
| `.amp/services.yaml` | Orb services: Vite and the API |

## Security notes

- Passwords use scrypt with a per-installation salt; sessions are random tokens stored as SHA-256 hashes and expire after eight hours.
- Cookies are `HttpOnly`, `SameSite=Strict`, and `Secure` when `PUBLIC_ORIGIN` is HTTPS. The production cookie uses the `__Host-` prefix.
- Login is throttled per peer address. Only set `TRUSTED_PROXIES` when the proxy overwrites forwarding headers.
- Writes are checked against `PUBLIC_ORIGIN` or the browser-facing host supplied by the reverse proxy. Proxies must preserve `Host` or overwrite `X-Forwarded-Host` and `X-Forwarded-Proto`.
- Private data requires sign-in. Network location is not treated as authentication for private entries.
- Services that only have a local address are served to LAN and Tailscale viewers (loopback, RFC 1918, link-local, and the Tailscale `100.64/10` + unique-local ranges) and hidden from the public internet; public entries also expose their local URL to those viewers so "Open locally" works. The client network is the socket address, or the `X-Forwarded-For` chain when `TRUSTED_PROXIES` is set — a spoofable header must never be trusted from an untrusted proxy.
- The admin board does not run shell commands, install services, or probe arbitrary URLs. Network information is read-only and admin-only.
- Browser reachability checks are optional and are labelled as reachability from the current browser, not service health. They are disabled by default.

## Orb setup

`.agents/setup` installs dependencies and creates the data directory. `.agents/resume` ensures the declared Vite and API services are running. In an orb, use:

```bash
amp orb services ensure
```

The portal is declared for the Vite service. The API stays on loopback and is reached through Vite's `/api` proxy.

## VPS deployment

Komodo stack `server-dashboard` builds `compose.komodo.yaml` on central
from main. GitHub sends signed push events to the VPS dashboard hook.
Keep force deploy enabled for source-only changes. Traefik owns TLS.
Update TRUSTED_PROXIES if Traefik's proxy network IP changes.

On a fresh volume only, import the hosted inventory once with
`sudo docker exec server-dashboard-dashboard-1 node src/server/manage.ts seed`.
This loads src/data/hosted.json. The legacy preview in Admin loads a different
catalog. Use Admin for subsequent changes. Preserve the dashboard-data volume.
Set or rotate the password from a Bash shell on central with

```bash
read -rsp 'Dashboard password: ' password
printf '%s\n' "$password" | sudo docker exec -i server-dashboard-dashboard-1 node src/server/manage.ts password
unset password
```
