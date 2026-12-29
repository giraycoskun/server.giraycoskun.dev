# localhost Dashboard

[![CI](https://github.com/giraycoskun/server.giraycoskun.dev/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/giraycoskun/server.giraycoskun.dev/actions/workflows/ci.yml) [![Website](https://img.shields.io/badge/website-vps.giraycoskun.dev-4f46e5)](https://vps.giraycoskun.dev)

A dashboard for the home network, deployed on a single VPS at **[vps.giraycoskun.dev](https://vps.giraycoskun.dev)**. The landing page draws the LAN as a topology — internet, router, and every machine — and groups services under the machine that hosts them. A runtime admin board edits all of it without a rebuild.

## What it does

- The landing page shows a responsive LAN map: internet above an unnamed gateway core, with every machine orbiting that center. Hovering a network highlights and lists its connected machines; hovering a machine previews all of its hosted services and projects. Clicking a node opens that machine's page.
- **`/machine/:id`** shows a machine's hosted services and projects, its link type and uplink, and links to open each entry. **`/catalog`** lists all services and projects grouped by machine.
- **Admin → Machines** adds, removes, and reorders machines, attaches services and projects, and sets each machine's uplink. Each machine has a kind (server, desktop, laptop, NAS, gateway, cloud, and so on; **Cloud** covers managed deployment environments such as Vercel and Cloudflare Pages), an optional description, and an optional LAN IP or hostname for `{host}` substitution in hosted local URLs.
- Machines can connect directly to **Internet (WAN)** or use another machine as their uplink, with a link type of LAN, Eth, Wi-Fi, Tailscale, WireGuard, or Tunnel. This models intermediate gateways and remote links on the map.
- **Admin → Networks** groups machines into named networks. Assign a machine to one or more networks from its editor in **Machines**; each network appears on the topology map as a dashed square connected by lines to all of its machines, with two-way traffic dots. Networks use a type and icon: Generic, Local router, Tailscale, WireGuard, WARP, or VPN.
- **Admin → Map** shows the topology on a canvas where machines and networks can be dragged (or moved with the keyboard) to custom positions. Positions are saved in the configuration and applied to the desktop map; **Reset to automatic** clears them.
- Saving the admin board updates open dashboard tabs immediately, so added, removed, or re-linked nodes appear without a reload.
- Services and projects are grouped under their machine on the catalog and machine pages; anything unattached appears under **Unassigned**. Projects come before services on the landing, catalog, and machine pages. Each landing section has machine-category tabs (All on top, then hosting machines plus Unassigned), and service cards show both their hosting machine and their deployment label (Docker, systemd, and so on). Project cards can show technology-stack and category tags such as iOS, Web, or API.
- Services, projects, logos, and favicons can pick a bundled icon or upload a custom SVG/PNG icon (up to 512 KB) from the admin board. Uploaded icons are stored in SQLite, validated, and served from `/icons/`.
- Social, CV, and website links sit above the network map on the first row, with Bash Commands and All services & projects on the second row. On phones the pills use shorter labels so both rows stay intact.
- Settings, machines, services, projects, links, branding, and credentials live in one SQLite database on the VPS. Nothing is baked into the build.
- Private entries require an administrator session, including on LAN and Tailscale. The full machine and network topology is public, so anonymous visitors get the same map view.
- Signed-in administrators get a **LAN version** checkbox on the dashboard to switch between the public view and the view anonymous LAN/Tailscale visitors receive (checked keeps local links and local-only entries; private entries stay hidden in both views).
- **Admin → Monitoring** optionally reads monitor states from a public Uptime Kuma status page and shows Up, Down, Pending, or Maintenance badges on service and project cards. Monitors match entries by URL or case-insensitive name, and the server caches the status page for 30 seconds. Pasting a full `/status/<slug>` page URL fills the base URL and slug automatically, and the Monitoring tab previews each service and project with its monitoring label.
- Production runs through the Komodo stack (`compose.komodo.yaml`) behind Traefik; a standalone two-container Compose stack (`compose.yaml`) remains available for manual deployments.

## Architecture

```text
Browser
  └── proxy container (Nginx, TLS on host :80/:443, renders nginx.conf)
        └── dashboard container (Node/Express)
              ├── server-renders / from dist-ssr/ with the viewer's filtered data
              ├── serves dist/ (React SPA: LAN diagram, services, projects)
              ├── /api/dashboard (public topology, filtered services and projects)
              ├── /api/admin/* (authenticated, validated edits)
              └── /data/dashboard.sqlite (persistent volume)
```

The VPS runs one deployment. The server is a single Node process. SQLite is opened with WAL mode and a busy timeout; run one application writer per database volume. Do not put the SQLite file on a shared network filesystem. The landing page `/` is server-rendered with the same viewer-filtered data as `/api/dashboard` and hydrated from embedded state; the SSR bundle lives in `dist-ssr/`, outside the statically served `dist/` tree.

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

Nothing is written until you confirm **Replace and save**. Review the preview before replacing the live content.

## Admin board

| Section | What it changes |
| --- | --- |
| General | Dashboard name, browser title, description, owner byline, logo, favicon, upload custom icons |
| Machines | Add, edit, delete, and reorder LAN machines, assign each to one or more networks, attach services and projects, and set each machine's uplink and link type (LAN, Eth, Wi-Fi, Tailscale, WireGuard, Tunnel) |
| Networks | Add, edit, delete, and reorder network groups with per-network types (Generic, Local router, Tailscale, WireGuard, WARP, VPN); each appears as a dashed square connected to its machines on the topology map with two-way traffic |
| Map | Drag machines and networks to customize desktop topology positions, or reset to the automatic layout; positions are saved with the configuration |
| Services / Projects | Add, edit, delete, reorder, enable/disable, URLs, port, bundled or uploaded icon, category, project tags, hosting machine, visibility |
| Links | Public social/useful links and their order |
| Monitoring | Enable Uptime Kuma statuses, base URL, public status page slug with `/status/<slug>` URL auto-fill, and a service/project label preview |
| Backup | Content export/import, legacy catalog preview, saved-change history, instance ID |

Saves are transactional and revision-checked. A second tab that saves an older revision receives `409 Conflict` instead of overwriting the newer content. Each save is recorded in the change history.

Content exports contain private URLs but never passwords or sessions. Operational database backups are separate and protected.

## Visibility model

| Visibility | Anonymous response | Signed-in response |
| --- | --- | --- |
| Private | Omitted entirely | Full entry |
| Public | Name, description, icon, external/source URLs | Full entry |
| Public summary | Name, description, icon only | Full entry |

Private entries, local URLs from the public internet, and internal ports never appear in anonymous API responses. Machines and networks, including host values used for local-link substitution and descriptions, are public. Local URLs replace `{host}` with the hosting machine's LAN IP or hostname, falling back to the dashboard hostname. The API sends `Cache-Control: private, no-store`; do not put it behind a shared cache.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PUBLIC_ORIGIN` | `http://localhost:5173` | Exact browser origin; required to be HTTPS when `NODE_ENV=production` |
| `PORT` | `3000` | API/static listen port |
| `HOST` | `127.0.0.1` | Bind address; Docker uses `0.0.0.0` |
| `DATABASE_PATH` | `data/dashboard.sqlite` | SQLite file; Docker uses `/data/dashboard.sqlite` |
| `INSTANCE_NAME` | `localhost` | Name used only when creating a new database |
| `ADMIN_PASSWORD_FILE` | unset | Optional file read once to bootstrap the first password |
| `TRUSTED_PROXIES` | unset | Comma-separated proxy IPs/CIDRs; leave empty unless the proxy is trusted. Behind a proxy this is also how the app sees real client networks |

`INSTANCE_NAME` does not rename an existing instance and does not change the machine's hostname, DNS, or TLS certificate. Use **Admin → General** for the display name.

## Deploying on the VPS

The production VPS deploys through Komodo and Traefik (see [VPS deployment](#vps-deployment)). The standalone two-container stack below remains available as a fallback: the dashboard serves the app and API, and a bundled Nginx container terminates TLS in front of it.

```bash
cp env.example .env   # already points at https://vps.giraycoskun.dev
mkdir -p certs
# Put fullchain.pem and privkey.pem into ./certs (or set TLS_MOUNT/TLS_CERT/TLS_KEY).
docker compose up -d --build
```

Then open `https://vps.giraycoskun.dev/admin`, set the administrator password, and build the home network in **Machines** and **Services**.

`dashboard` runs on the pinned, app-internal `appnet` network and has no published host port; only the `proxy` container is reachable on the host's 80/443. The database lives in the `dashboard-data` volume. The proxy renders `nginx.conf` (an envsubst template) at startup with `DASHBOARD_DOMAIN`, `TLS_CERT`, and `TLS_KEY` from the environment.

### TLS certificates

Mount an existing pair into `./certs`, or obtain one with the optional certbot profile — it shares the webroot and certificate directory with the proxy:

```bash
docker compose --profile certbot run --rm certbot \
  certonly --webroot -w /var/www/certbot \
  -d vps.giraycoskun.dev --email you@example.com --agree-tos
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

Before an image upgrade, take a backup. The app checks the schema version on startup and refuses an unknown version rather than modifying it. To restore, stop the app, **delete the leftover `dashboard.sqlite-wal` and `dashboard.sqlite-shm` files before replacing the main file** — a stale WAL can otherwise replay deleted pages over the restored backup — then start the app and confirm the admin login and dashboard. Backups include authentication hashes, private content, and uploaded icons; protect them.

## API

| Route | Access | Purpose |
| --- | --- | --- |
| `GET /api/health` | public | Process and database health |
| `GET /api/dashboard` | public, filtered | Settings, machines and networks, visible entries, and matched Uptime Kuma states |
| `GET /api/session` | public | Signed-in and configured state |
| `POST /api/login` | public, origin-checked, throttled | Create a session |
| `POST /api/logout` | public, origin-checked | Revoke the current session |
| `GET/PUT /api/admin/config` | admin | Read/replace the revisioned configuration |
| `GET /api/admin/history` | admin | Recent saved changes |
| `GET /api/admin/monitoring` | admin | Matched Uptime Kuma labels for configured services and projects |
| `GET /api/admin/icons` | admin | Bundled and uploaded icon keys |
| `POST /api/admin/icons` | admin | Upload a custom SVG/PNG icon (stored in SQLite) |
| `GET /icons/:name` | public | Serve an uploaded icon |
| `GET /api/admin/export` | admin | Content export |
| `POST /api/admin/import-preview` | admin | Validate an import without saving |
| `GET /api/admin/legacy-preview` | admin | Preview this repository's old catalog |

## Tests and checks

```bash
pnpm test      # API integration tests, including privacy, monitoring, and entry-visibility cases
pnpm lint
pnpm build
```

The tests cover anonymous field filtering, public topology and private-entry visibility, server-rendered landing HTML hydration state and escaping, SSR rebuild reloads, static-path containment, Uptime Kuma status-page URL parsing, monitor parsing, matching, preview and caching, machine, uplink, and project-hosting validation, release version bumps, session expiry/revocation, origin checks, stale revisions, unsafe URLs and icons, legacy migration counts, import/export, SPA deep links, restart persistence, and backup restore.

## Project structure

| Path | Purpose |
| --- | --- |
| `src/App.tsx` | Landing page, LAN diagram, and router |
| `src/entry-server.tsx` | Server entry used to render the landing page |
| `src/pages/admin.tsx` | Admin board, including the Machines tab |
| `src/pages/machine.tsx` | Per-machine services and projects page |
| `src/pages/catalog.tsx` | All services and projects grouped by machine |
| `src/components/catalog-cards.tsx` | Shared catalog card and grid |
| `src/components/machine-icon.tsx` | Machine kind icons and labels |
| `src/data/catalog.ts` | Shared schemas, types, and empty-instance defaults |
| `src/data/data.ts` | Runtime API client and dashboard data hooks |
| `src/server/app.ts` | Express routes, filtering, validation, sessions |
| `src/server/store.ts` | SQLite schema, transactional saves, password hashes, sessions |
| `src/server/uptime-kuma.ts` | Cached public status-page client and monitor matching |
| `src/server/index.ts` | Production/dev entrypoint |
| `src/server/manage.ts` | Password, backup, and hosted seed CLI |
| `src/server/release.ts` | Release version calculation and package version bump CLI |
| `src/server/app.test.ts` | API integration tests |
| `src/data/catalog.json` | Legacy catalog used only by the import preview |
| `src/data/hosted.json` | One-time hosted inventory imported by `manage.ts seed` |
| `Dockerfile`, `compose.yaml` | Portable image and standalone Compose setup |
| `compose.komodo.yaml` | Komodo stack deployed behind Traefik |
| `nginx.conf` | Reverse-proxy template |
| `.amp/services.yaml` | Orb services: production Vite preview and the API |
| `.github/workflows/release.yml` | Manual main-branch release and GitHub Release workflow |

## Security notes

- Passwords use scrypt with a per-installation salt; sessions are random tokens stored as SHA-256 hashes and expire after thirty days. Logout and password changes revoke sessions immediately.
- Cookies are persistent (30-day `Max-Age`), `HttpOnly`, `SameSite=Strict`, and `Secure` when `PUBLIC_ORIGIN` is HTTPS, so a valid admin session survives a browser restart. The production cookie uses the `__Host-` prefix.
- Login is throttled per peer address. Only set `TRUSTED_PROXIES` when the proxy overwrites forwarding headers.
- Writes are checked against `PUBLIC_ORIGIN` or the browser-facing host supplied by the reverse proxy. Proxies must preserve `Host` or overwrite `X-Forwarded-Host` and `X-Forwarded-Proto`.
- Private data requires sign-in. Network location is not treated as authentication for private entries.
- Anonymous viewers receive the full machine and network topology so the map matches the signed-in view; machine hosts and descriptions are public.
- Services that only have a local address are served to LAN and Tailscale viewers (loopback, RFC 1918, link-local, and the Tailscale `100.64/10` + unique-local ranges) and hidden from the public internet; public entries also expose their local URL to those viewers so "Open locally" works. The client network is the socket address, or the `X-Forwarded-For` chain when `TRUSTED_PROXIES` is set — a spoofable header must never be trusted from an untrusted proxy.
- The admin board does not run shell commands, install services, or probe arbitrary URLs. Uptime Kuma monitoring only reads the configured public status page server-side; monitor states attach only to entries the viewer can see, and the monitoring URL is hidden from anonymous dashboard responses.
- Icon uploads accept SVG or PNG up to 512 KB. SVG scripts and event handlers are rejected, and uploaded SVGs are served with a sandboxed Content-Security-Policy.
- Server-rendered landing HTML is personalized per viewer and sent with `Cache-Control: private, no-store`; the SSR bundle is built outside `dist/` into `dist-ssr/` and is not statically served.

## Orb setup

`.agents/setup` installs dependencies and creates the data directory. `.agents/resume` ensures the declared Vite and API services are running. In an orb, use:

```bash
amp orb services ensure
```

The portal is declared for the Vite service. Preview proxies `/` to the Express API server so the portal exercises the same server-rendered landing page as production; `/api` and `/icons` are proxied as before. Vite dev (`pnpm dev`) remains the client-side development server.

## Releases

Releases are cut manually from `main` with the **Release** GitHub Actions
workflow (`.github/workflows/release.yml`). Pushing to `main` or merging a pull
request does not bump the version or create a release.

### Run a release

1. Open **Actions → Release → Run workflow** on GitHub and select the `main`
   branch.
2. Choose the version bump with `bump`:
   - `patch` for backward-compatible fixes (`2.1.0` → `2.1.1`).
   - `minor` for backward-compatible features (`2.1.0` → `2.2.0`).
   - `major` for breaking changes (`2.1.0` → `3.0.0`).
3. Optionally enter an exact `version` such as `2.3.0` or `v2.3.0`. An exact
   version overrides `bump` and must be greater than the current `package.json`
   version.
4. Select **Run workflow** and wait for the job to complete.

The same inputs can be dispatched from the GitHub CLI:

```bash
gh workflow run release.yml --ref main -f bump=minor
gh workflow run release.yml --ref main -f version=2.3.0
```

Versions use `MAJOR.MINOR.PATCH`. The workflow rejects an invalid version, a
version not greater than the current `package.json` version, or a `vX.Y.Z` tag
that already exists. The `main` branch is required; dispatches from any other
branch fail.

### What the workflow does

1. Updates `package.json`; the footer version updates automatically from that
   file.
2. Runs `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm test`, and
   `pnpm build`. Validation or check failures stop the release before anything
   is committed or tagged.
3. Commits `package.json` as `chore(release): vX.Y.Z`, creates an annotated tag
   `vX.Y.Z`, and pushes the commit and tag atomically to `main`.
4. Creates a GitHub Release at `vX.Y.Z` with generated release notes.
5. Fast-forwards `dev` to the release commit when `dev` has not diverged. If
   `dev` has new commits, it is left unchanged and the workflow logs a notice.
6. Writes a summary with the GitHub Release link.

Concurrent release runs are serialized by the workflow's `release-main`
concurrency group.

### Permissions and CI

The workflow requests `contents: write` so it can push the release commit and
tag and create the GitHub Release. It uses the built-in GitHub token by default.

Pushes made with the built-in token do not trigger other GitHub Actions
workflows, so the release workflow runs the same lint, test, and build checks
itself. To also trigger the normal `ci.yml` workflow on the release commit, add
a repository secret named `RELEASE_TOKEN` containing a fine-grained personal
access token with **Contents: Read and write** access. The workflow uses
`RELEASE_TOKEN` for checkout, push, and GitHub Release creation when present and
falls back to the built-in token otherwise.

### Verify and recover

After the workflow finishes:

1. Check the summary link and the Releases page, or run
   `gh release view vX.Y.Z`.
2. Confirm `main` and `dev` point at the release commit:
   `git ls-remote origin refs/heads/main refs/heads/dev`.
3. Production deploys from `main` through Komodo. After the deployment
   finishes, verify `https://vps.giraycoskun.dev/api/health` returns
   `{"status":"ok"}` and the live footer shows the new version.

If GitHub Release creation or the `dev` sync fails after the atomic push, the
release commit and tag are already on `main`. Recover without re-tagging:

```bash
gh release create vX.Y.Z --verify-tag --title "vX.Y.Z" --generate-notes
git fetch origin
git push origin origin/main:refs/heads/dev
```

The `dev` push only succeeds when it is a fast-forward; otherwise merge `main`
into `dev` through the normal branch workflow. Never move, overwrite, delete,
or reuse a published release tag. To correct a bad release, revert the change on
`main` and cut a new patch version through the workflow.

## VPS deployment

Komodo stack `server-dashboard` builds `compose.komodo.yaml` on central
from main. GitHub sends signed push events to the VPS dashboard hook.
Keep force deploy enabled for source-only changes. Traefik owns TLS.
Update TRUSTED_PROXIES if Traefik's proxy network IP changes.

For slow loads, open the document request in the browser's Network panel and
check `Server-Timing`. Both `/` and `/api/dashboard` report the SQLite config
read (`config`) and time spent waiting for Uptime Kuma (`monitor`) in ms.
The landing page also reports loading the renderer and HTML (`template`) and
generating the page (`render`). These timings exclude proxy and network time.
After 30 seconds the next request refreshes Kuma in the background. The dashboard
can reuse badges less than 60 seconds old during that refresh. Without recent
data it waits up to 200 ms, then omits badges. A failed refresh clears badges
and backs off for five seconds. The admin preview waits for any pending refresh.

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
