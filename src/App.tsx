import {
  ExternalLink,
  FileText,
  Github,
  Linkedin,
  LogIn,
  Settings,
} from "lucide-react";
import { getAppData, useDashboard, useEmbeddedDashboard } from "./data/data.ts";
import { iconUrl, filterDashboardEntries } from "./data/catalog-shared.ts";
import type {
  CatalogEntry,
  ClientLocation,
  DashboardData,
  Machine,
} from "./data/catalog-shared.ts";
import { MachineIcon } from "./components/machine-icon.tsx";
import { MACHINE_TINTS } from "./components/machine-visuals.ts";
import { APP_VERSION } from "./version.ts";
import { NetworkMap } from "./components/network-map.tsx";
import type { NetworkMachine } from "./components/network-map.tsx";
import { EntryGrid, SectionRule } from "./components/catalog-cards.tsx";
import { useState, useEffect, useMemo, lazy, Suspense, type ComponentType } from "react";
import {
  BrowserRouter as Router,
  Routes,
  Route,
  Link,
  useLocation,
} from "react-router-dom";

function PageUnavailable() {
  return (
    <main className="grid min-h-screen place-items-center bg-slate-950 px-6 text-center text-white">
      <div role="alert">
        <h1 className="text-2xl font-bold">Couldn’t load this page</h1>
        <p className="mt-2 text-white/65">Check your connection and try again.</p>
        <div className="mt-6 flex items-center justify-center gap-5 text-sm font-semibold">
          <button type="button" onClick={() => location.reload()} className="rounded-full border border-indigo-300/30 bg-indigo-500/20 px-5 py-2 text-indigo-100">
            Retry
          </button>
          <a href="/" className="text-white/75">Back to dashboard</a>
        </div>
      </div>
    </main>
  );
}

const entryPath = globalThis.location?.pathname;
function lazyPage(load: () => Promise<{ default: ComponentType }>) {
  return lazy(async () => {
    const path = globalThis.location?.pathname;
    try {
      return await load();
    } catch (error) {
      if (!path) throw error;
      // A deploy can retire a route chunk. A direct load never retries itself.
      if (navigator.onLine && path !== entryPath && path === location.pathname) {
        location.reload();
        // Keep the current route visible until the replacement document arrives.
        return new Promise<never>(() => {});
      }
      return { default: PageUnavailable };
    }
  });
}

const BashCommandsPage = lazyPage(() => import("./pages/commands.tsx"));
const NotFound = lazyPage(() => import("./pages/404.tsx"));
const AdminPage = lazyPage(() => import("./pages/admin.tsx"));
const CatalogPage = lazyPage(() => import("./pages/catalog.tsx"));
const MachinePage = lazyPage(() => import("./pages/machine.tsx"));

type MachineFilter = number | "all" | "unassigned";
type MachineTab = { key: MachineFilter; label: string };

function isUnassignedEntry(entry: CatalogEntry, machines: Machine[]) {
  return (
    entry.machineId === undefined ||
    !machines.some((machine) => machine.id === entry.machineId)
  );
}

function machineTabsFor(
  entries: CatalogEntry[],
  machines: Machine[],
): MachineTab[] {
  const tabs: MachineTab[] = [{ key: "all", label: "All" }];
  for (const machine of machines) {
    if (entries.some((entry) => entry.machineId === machine.id))
      tabs.push({ key: machine.id, label: machine.name });
  }
  tabs.push({ key: "unassigned", label: "Unassigned" });
  return tabs;
}

function filterEntriesByMachine(
  entries: CatalogEntry[],
  machines: Machine[],
  filter: MachineFilter,
) {
  if (filter === "all") return entries;
  if (filter === "unassigned")
    return entries.filter((entry) => isUnassignedEntry(entry, machines));
  return entries.filter((entry) => entry.machineId === filter);
}

function MachineCategoryTabs({
  tabs,
  active,
  onSelect,
}: {
  tabs: MachineTab[];
  active: MachineFilter;
  onSelect: (key: MachineFilter) => void;
}) {
  if (tabs.length <= 1) return null;
  return (
    <div className="flex flex-col items-center gap-3">
      {tabs
        .filter((tab) => tab.key === "all")
        .map((tab) => (
          <button
            key={String(tab.key)}
            type="button"
            aria-pressed={tab.key === active}
            onClick={() => onSelect(tab.key)}
            className={`rounded-full border px-4 py-1.5 text-sm font-semibold transition ${tab.key === active ? "border-white bg-white text-slate-900 shadow-sm" : "border-white/10 bg-white/[0.05] text-white/60 hover:bg-white/15 hover:text-white"}`}
          >
            {tab.label}
          </button>
        ))}
      <div className="flex flex-wrap justify-center gap-2">
        {tabs
          .filter((tab) => tab.key !== "all")
          .map((tab) => (
            <button
              key={String(tab.key)}
              type="button"
              aria-pressed={tab.key === active}
              onClick={() => onSelect(tab.key)}
              className={`rounded-full border px-4 py-1.5 text-sm font-semibold transition ${tab.key === active ? "border-white bg-white text-slate-900 shadow-sm" : "border-white/10 bg-white/[0.05] text-white/60 hover:bg-white/15 hover:text-white"}`}
            >
              {tab.label}
            </button>
          ))}
      </div>
    </div>
  );
}

function GithubBrandIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 .5C5.65.5.75 5.4.75 11.75c0 4.85 3.15 8.95 7.52 10.4.55.1.75-.24.75-.53 0-.26-.01-1.14-.02-2.07-3.06.67-3.71-1.48-3.71-1.48-.5-1.27-1.22-1.61-1.22-1.61-.99-.68.07-.67.07-.67 1.09.08 1.66 1.12 1.66 1.12.98 1.68 2.57 1.2 3.2.92.1-.72.38-1.2.69-1.48-2.44-.28-5-1.22-5-5.43 0-1.2.43-2.18 1.12-2.95-.11-.28-.49-1.4.11-2.92 0 0 .92-.29 3.02 1.12.88-.24 1.82-.37 2.75-.37.93 0 1.87.13 2.75.37 2.1-1.41 3.02-1.12 3.02-1.12.6 1.52.22 2.64.11 2.92.7.77 1.12 1.75 1.12 2.95 0 4.22-2.56 5.15-5 5.43.39.34.74 1.01.74 2.04 0 1.48-.01 2.67-.01 3.03 0 .29.2.64.76.53C19.1 20.7 22.25 16.6 22.25 11.75 22.25 5.4 17.35.5 12 .5z" />
    </svg>
  );
}

function LinkedinBrandIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M4.98 3.5C3.88 3.5 3 4.38 3 5.48c0 1.1.88 1.98 1.98 1.98h.02C6.08 7.46 7 6.58 7 5.48 7 4.38 6.08 3.5 4.98 3.5zM3.5 8.99h3v11.01h-3V8.99zM9.49 8.99h2.88v1.5h.04c.4-.76 1.38-1.56 2.84-1.56 3.04 0 3.6 2 3.6 4.6v6.47h-3v-5.73c0-1.37-.02-3.13-1.91-3.13-1.91 0-2.2 1.5-2.2 3.03v5.83h-3V8.99z" />
    </svg>
  );
}

function MailBrandIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M24 5.457v13.909c0 .904-.732 1.636-1.636 1.636h-3.819V11.73L12 16.64l-6.545-4.91v9.273H1.636A1.636 1.636 0 0 1 0 19.366V5.457c0-2.023 2.309-3.178 3.927-1.964L5.455 4.64 12 9.548l6.545-4.91 1.528-1.145C21.69 2.28 24 3.434 24 5.457z" />
    </svg>
  );
}

type AppProps = {
  initialData?: DashboardData;
  initialLocation?: ClientLocation;
  initialYear?: number;
};

function HomeServerLanding({
  initialData,
  initialLocation,
  initialYear,
}: AppProps = {}) {
  const embedded = useEmbeddedDashboard();
  const seedData = initialData ?? embedded?.data;
  const seedLocation = initialLocation ?? embedded?.location;
  const year = initialYear ?? embedded?.year ?? new Date().getFullYear();
  const { data, error, reload } = useDashboard(seedData);
  const [showLanVersion, setShowLanVersion] = useState(false);
  const viewConfig = useMemo(() => {
    if (!data?.authenticated) return data?.config;
    return {
      ...data.config,
      services: filterDashboardEntries(data.config.services, {
        admin: false,
        viewerOnLocalNetwork: showLanVersion,
      }),
      projects: filterDashboardEntries(data.config.projects, {
        admin: false,
        viewerOnLocalNetwork: showLanVersion,
      }),
    };
  }, [data, showLanVersion]);
  const { machines, networks, projects, remoteServices, localServices } = useMemo(
    () => getAppData(viewConfig, seedLocation),
    [viewConfig, seedLocation],
  );
  const [machineFilter, setMachineFilter] = useState<MachineFilter>("all");
  const [projectFilter, setProjectFilter] = useState<MachineFilter>("all");

  const services = useMemo(
    () => [...remoteServices, ...localServices],
    [remoteServices, localServices],
  );
  const topologyMachines: NetworkMachine[] = useMemo(
    () =>
      machines.map((machine) => ({
        ...machine,
        services: services.filter((service) => service.machineId === machine.id),
        projects: projects.filter((project) => project.machineId === machine.id),
      })),
    [machines, services, projects],
  );

  // Service and project tabs are the machines hosting those entries.
  const machineTabs = useMemo(
    () => machineTabsFor(services, machines),
    [machines, services],
  );
  const projectTabs = useMemo(
    () => machineTabsFor(projects, machines),
    [machines, projects],
  );
  const activeFilter = machineTabs.some((tab) => tab.key === machineFilter)
    ? machineFilter
    : "all";
  const activeProjectFilter = projectTabs.some(
    (tab) => tab.key === projectFilter,
  )
    ? projectFilter
    : "all";
  const visibleServices = useMemo(
    () => filterEntriesByMachine(services, machines, activeFilter),
    [services, machines, activeFilter],
  );
  const visibleProjects = useMemo(
    () => filterEntriesByMachine(projects, machines, activeProjectFilter),
    [projects, machines, activeProjectFilter],
  );

  // Group visible services under the machine that hosts them, preserving the
  // admin-defined machine order. Anything without a valid machine comes last.
  const serviceGroups = useMemo(() => {
    const groups: { key: string; machine?: Machine; services: CatalogEntry[] }[] = [];
    for (const machine of machines) {
      const entries = visibleServices.filter(
        (service) => service.machineId === machine.id,
      );
      if (entries.length)
        groups.push({ key: `machine-${machine.id}`, machine, services: entries });
    }
    const unassigned = visibleServices.filter(
      (service) =>
        !service.machineId ||
        !machines.some((machine) => machine.id === service.machineId),
    );
    if (unassigned.length)
      groups.push({ key: "unassigned", services: unassigned });
    return groups;
  }, [machines, visibleServices]);

  if (!data)
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-950 p-12 text-white" aria-live="polite">
        <div className="text-center">
          <p className="text-white/70">{error || "Loading dashboard…"}</p>
          {error && (
            <button
              type="button"
              onClick={() => void reload()}
              className="mt-4 rounded-full border border-white/15 bg-white/10 px-4 py-2 text-sm font-semibold text-white transition hover:bg-white/20"
            >
              Retry
            </button>
          )}
        </div>
      </main>
    );

  const { settings, links: socialLinks } = data.config;
  const socialIcons = { github: Github, linkedin: Linkedin, file: FileText, link: ExternalLink };
  const nothingPublished =
    projects.length + remoteServices.length + localServices.length === 0;

  return (
    <div className="relative min-h-screen w-full overflow-x-hidden bg-slate-950 text-white">
      <div aria-hidden="true" className="dashboard-background pointer-events-none fixed inset-0" />

      <div className="fixed right-4 top-4 z-50 flex items-center gap-2">
        {data.authenticated && (
          <label
            title="Show the LAN version instead of the public version"
            className={`flex h-10 cursor-pointer select-none items-center gap-2 rounded-full border px-3.5 font-mono text-[10px] font-semibold uppercase tracking-[0.16em] backdrop-blur-sm transition focus-within:ring-2 focus-within:ring-white/30 ${
              showLanVersion
                ? "border-cyan-300/40 bg-cyan-400/15 text-cyan-50"
                : "border-white/10 bg-white/10 text-white/70 hover:bg-white/15 hover:text-white"
            }`}
          >
            <input
              type="checkbox"
              checked={showLanVersion}
              onChange={(event) => setShowLanVersion(event.target.checked)}
              className="h-4 w-4 cursor-pointer accent-cyan-400"
            />
            LAN version
          </label>
        )}
        <Link
          to="/admin"
          aria-label={data.authenticated ? "Admin board" : "Admin sign in"}
          title={data.authenticated ? "Admin board" : "Admin sign in"}
          className="flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-white/10 text-white/70 backdrop-blur-sm transition hover:bg-white/25 hover:text-white focus:outline-none focus:ring-2 focus:ring-white/30"
        >
          {data.authenticated ? <Settings size={18} /> : <LogIn size={18} />}
        </Link>
      </div>

      <div className={`relative mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 ${data.authenticated ? "pb-14 pt-24 sm:py-16" : "py-14 sm:py-16"}`}>
        <header className="mb-8 text-center">
          <div className="inline-block max-w-full text-left">
            <h1 className="flex items-center gap-2 text-3xl font-extrabold leading-tight tracking-tight text-white drop-shadow-lg sm:gap-3 sm:text-5xl md:text-6xl">
              <img
                src={iconUrl(settings.logo)}
                alt="server icon"
                className="h-9 w-9 shrink-0 sm:h-14 sm:w-14"
              />
              <span className="min-w-0 break-words">{settings.name}</span>
            </h1>
            {settings.owner && (
              <p className="mt-1 text-right text-lg font-bold text-white/85 sm:text-xl">
                by {settings.owner}
              </p>
            )}
          </div>
          {settings.description && (
            <p className="mx-auto mt-6 max-w-2xl text-base text-white/65 sm:text-lg">
              {settings.description}
            </p>
          )}
        </header>

        <div className="mb-10 flex flex-col items-center gap-2 md:gap-3">
          {socialLinks.length > 0 && (
            <div className="flex flex-wrap items-center justify-center gap-1.5 md:gap-3">
              {socialLinks.map((link) => {
                const Icon = socialIcons[link.icon];
                const shortName =
                  link.name
                    .replace(/\s*\/.*$/, "")
                    .replace(/^Personal\s+/i, "")
                    .trim() || link.name;
                return (
                  <a
                    key={`${link.name}-${link.url}`}
                    href={link.url}
                    target={link.url.startsWith("/") ? undefined : "_blank"}
                    rel="noopener noreferrer"
                    aria-label={link.name}
                    title={link.name}
                    className="flex items-center justify-center gap-1.5 rounded-full border border-white/10 bg-white/[0.06] px-1.5 py-2 text-xs font-semibold text-white/85 backdrop-blur-sm transition hover:-translate-y-0.5 hover:bg-white/15 hover:text-white focus:outline-none focus:ring-2 focus:ring-white/30 max-[359px]:px-1 max-[359px]:text-[11px] md:gap-2 md:px-5 md:py-2.5 md:text-sm"
                  >
                    <Icon size={16} className="hidden shrink-0 md:block" />
                    <span className="leading-none md:hidden">{shortName}</span>
                    <span className="hidden leading-none md:inline">{link.name}</span>
                  </a>
                );
              })}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-center gap-1.5 md:gap-3">
            <Link
              to="/commands"
              className="flex items-center justify-center gap-1.5 rounded-full border border-white/10 bg-white/[0.03] px-1.5 py-2 text-xs font-semibold text-white/65 transition hover:bg-white/10 hover:text-white focus:outline-none focus:ring-2 focus:ring-white/30 max-[359px]:px-1 max-[359px]:text-[11px] md:gap-2 md:px-5 md:py-2.5 md:text-sm"
            >
              <span className="hidden md:inline" aria-hidden="true">📖</span>
              Bash Commands
            </Link>
            <Link
              to="/catalog"
              aria-label="All services & projects"
              className="flex items-center justify-center gap-1.5 rounded-full border border-indigo-300/25 bg-indigo-500/15 px-1.5 py-2 text-xs font-semibold text-indigo-100 transition hover:bg-indigo-500/25 focus:outline-none focus:ring-2 focus:ring-white/30 max-[359px]:px-1 max-[359px]:text-[11px] md:gap-2 md:px-5 md:py-2.5 md:text-sm"
            >
              <span className="hidden md:inline" aria-hidden="true">🗂️</span><span className="hidden max-[359px]:inline">All</span><span className="inline max-[359px]:hidden md:hidden">All entries</span><span className="hidden md:inline">All services &amp; projects</span>
            </Link>
          </div>
        </div>

        <NetworkMap
          machines={topologyMachines}
          networks={networks}
          unassigned={
            [...services, ...projects].filter((entry) =>
              isUnassignedEntry(entry, machines),
            ).length
          }
        />

        {nothingPublished && (
          <p className="py-16 text-center text-white/60">
            No services or projects published yet.
          </p>
        )}

        {projects.length > 0 && (
          <section aria-label="Projects">
            <SectionRule title="Projects" />
            <MachineCategoryTabs
              tabs={projectTabs}
              active={activeProjectFilter}
              onSelect={setProjectFilter}
            />
            {visibleProjects.length > 0 ? (
              <div className="mt-10">
                <EntryGrid
                  entries={visibleProjects}
                  kind="project"
                  machines={machines}
                />
              </div>
            ) : (
              <p className="py-10 text-center text-sm text-white/45">
                No projects match this view.
              </p>
            )}
          </section>
        )}

        {services.length > 0 && (
          <section aria-label="Services">
            <SectionRule title="Services" />
            <MachineCategoryTabs
              tabs={machineTabs}
              active={activeFilter}
              onSelect={setMachineFilter}
            />
            {serviceGroups.map((group) => (
              <div key={group.key} className="mt-10">
                <div className="mb-4 flex items-center gap-3">
                  <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${group.machine ? MACHINE_TINTS[group.machine.kind] : "border-slate-400/25 bg-slate-500/10 text-slate-300"}`}>
                    <MachineIcon kind={group.machine?.kind ?? "other"} className="h-4 w-4" />
                  </span>
                  <h3 className="text-sm font-semibold text-white/85">
                    {group.machine ? (
                      <Link
                        to={`/machine/${group.machine.id}`}
                        className="transition hover:text-white"
                      >
                        {group.machine.name}
                      </Link>
                    ) : (
                      "Unassigned"
                    )}
                  </h3>
                  <span className="text-xs text-white/35">
                    {group.services.length}{" "}
                    {group.services.length === 1 ? "service" : "services"}
                  </span>
                  <span className="h-px flex-1 bg-white/10" />
                </div>
                <EntryGrid
                  entries={group.services}
                  kind="service"
                  machines={machines}
                />
              </div>
            ))}
            {!serviceGroups.length && (
              <p className="py-10 text-center text-sm text-white/45">
                No services match this view.
              </p>
            )}
          </section>
        )}

      </div>

      <footer className="mt-16 border-t border-white/10 bg-gray-950/55 py-6 text-white backdrop-blur-xl backdrop-saturate-150">
        <div className="container mx-auto grid grid-cols-1 items-center justify-items-center gap-3 px-6 md:grid-cols-[1fr_auto_1fr] md:gap-4">
          <div className="flex items-center space-x-4 md:justify-self-start">
            {settings.email && (
              <a
                href={`mailto:${settings.email}`}
                aria-label="Gmail"
                title="Gmail"
                className="text-gray-300 transition hover:text-white"
              >
                <MailBrandIcon className="h-6 w-6" />
              </a>
            )}
            {socialLinks.map((link) => {
              const Icon = link.icon === "github" ? GithubBrandIcon : link.icon === "linkedin" ? LinkedinBrandIcon : socialIcons[link.icon];
              return (
                <a
                  key={`footer-${link.name}-${link.url}`}
                  href={link.url}
                  target={link.url.startsWith("/") ? undefined : "_blank"}
                  rel="noopener noreferrer"
                  aria-label={link.name}
                  title={link.name}
                  className="text-gray-300 transition hover:text-white"
                >
                  <Icon className="h-6 w-6" />
                </a>
              );
            })}
          </div>
          <p className="font-mono text-xs text-gray-500">{APP_VERSION}</p>
          <p className="text-center text-sm text-gray-400 md:justify-self-end md:text-right">
            © {year} {settings.owner || settings.name}. All rights reserved.
          </p>
        </div>
      </footer>
    </div>
  );
}

function ScrollToTop() {
  const { pathname } = useLocation();

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);

  return null;
}

export function AppRoutes({
  initialData,
  initialLocation,
  initialYear,
}: AppProps = {}) {
  return (
    <>
      <ScrollToTop />
      <Suspense fallback={null}>
        <Routes>
          <Route
            path="/"
            element={
              <HomeServerLanding
                initialData={initialData}
                initialLocation={initialLocation}
                initialYear={initialYear}
              />
            }
          />
          <Route path="/catalog" element={<CatalogPage />} />
          <Route path="/machine/:id" element={<MachinePage />} />
          <Route path="/commands" element={<BashCommandsPage />} />
          <Route path="/admin" element={<AdminPage />} />
          <Route path="/admin/login" element={<AdminPage />} />
          {/* ❌ 404 CATCH-ALL ROUTE */}
          {/* This must be one of the last routes defined */}
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
    </>
  );
}

export default function App() {
  return (
    <Router>
      <AppRoutes />
    </Router>
  );
}
