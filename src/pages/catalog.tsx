import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { getAppData, useDashboard } from "../data/data.ts";
import type { CatalogEntry, Machine } from "../data/catalog-shared.ts";
import { EntryGrid, SectionRule } from "../components/catalog-cards.tsx";
import { MachineIcon } from "../components/machine-icon.tsx";
import { MACHINE_TINTS } from "../components/machine-visuals.ts";
import { SiteShell } from "../components/site-shell.tsx";
import { checkMultipleUrls } from "../util/check.tsx";

type Group = { key: string; machine?: Machine; entries: CatalogEntry[] };
type MachineFilter = number | "all" | "unassigned";

function filterByMachine(
  entries: CatalogEntry[],
  machines: Machine[],
  filter: MachineFilter,
) {
  if (filter === "all") return entries;
  return entries.filter((entry) => {
    const unassigned =
      entry.machineId === undefined ||
      !machines.some((machine) => machine.id === entry.machineId);
    if (filter === "unassigned") return unassigned;
    return entry.machineId === filter;
  });
}

function groupByMachine(entries: CatalogEntry[], machines: Machine[]): Group[] {
  const groups: Group[] = [];
  for (const machine of machines) {
    const hosted = entries.filter((entry) => entry.machineId === machine.id);
    if (hosted.length)
      groups.push({ key: `machine-${machine.id}`, machine, entries: hosted });
  }
  const unassigned = entries.filter(
    (entry) =>
      !entry.machineId ||
      !machines.some((machine) => machine.id === entry.machineId),
  );
  if (unassigned.length) groups.push({ key: "unassigned", entries: unassigned });
  return groups;
}

function MachineGroupHeading({ group }: { group: Group }) {
  return (
    <div className="mb-4 flex items-center gap-3">
      <span
        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${group.machine ? MACHINE_TINTS[group.machine.kind] : "border-slate-400/25 bg-slate-500/10 text-slate-300"}`}
      >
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
        {group.entries.length}{" "}
        {group.entries.length === 1 ? "entry" : "entries"}
      </span>
      <span className="h-px flex-1 bg-white/10" />
      {group.machine?.host && (
        <span className="hidden text-xs text-white/30 sm:inline">
          {group.machine.host}
        </span>
      )}
    </div>
  );
}

export default function CatalogPage() {
  const { data, error, reload } = useDashboard();
  const { machines, projects, remoteServices, localServices } = useMemo(
    () => getAppData(data?.config),
    [data],
  );
  const [machineFilter, setMachineFilter] = useState<MachineFilter>("all");
  const [urlStatuses, setUrlStatuses] = useState<Map<string, boolean>>(new Map());

  const services = useMemo(
    () => [...remoteServices, ...localServices],
    [remoteServices, localServices],
  );
  const machineTabs = useMemo(() => {
    const tabs: { key: MachineFilter; label: string }[] = [
      { key: "all", label: "All" },
    ];
    for (const machine of machines) {
      if (
        services.some((service) => service.machineId === machine.id) ||
        projects.some((project) => project.machineId === machine.id)
      )
        tabs.push({ key: machine.id, label: machine.name });
    }
    if (
      [...services, ...projects].some(
        (entry) =>
          entry.machineId === undefined ||
          !machines.some((machine) => machine.id === entry.machineId),
      )
    )
      tabs.push({ key: "unassigned", label: "Unassigned" });
    return tabs;
  }, [machines, services, projects]);
  const activeFilter = machineTabs.some((tab) => tab.key === machineFilter)
    ? machineFilter
    : "all";
  const visibleServices = useMemo(
    () => filterByMachine(services, machines, activeFilter),
    [services, machines, activeFilter],
  );
  const visibleProjects = useMemo(
    () => filterByMachine(projects, machines, activeFilter),
    [projects, machines, activeFilter],
  );
  const serviceGroups = useMemo(
    () => groupByMachine(visibleServices, machines),
    [visibleServices, machines],
  );
  const projectGroups = useMemo(
    () => groupByMachine(visibleProjects, machines),
    [visibleProjects, machines],
  );

  useEffect(() => {
    if (!data?.config.settings.checkReachability) return;
    const urls = [...services, ...projects].flatMap((entry) => {
      const url = entry.localUrl ?? entry.externalUrl;
      return url ? [url] : [];
    });
    let active = true;
    void checkMultipleUrls(urls).then((statuses) => {
      if (active) setUrlStatuses(statuses);
    });
    return () => {
      active = false;
    };
  }, [data, services, projects]);

  if (!data)
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-950 p-12 text-white" aria-live="polite">
        <div className="text-center">
          <p className="text-white/70">{error || "Loading catalog…"}</p>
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

  const { settings } = data.config;
  const reachability = settings.checkReachability ? urlStatuses : undefined;

  return (
    <SiteShell owner={settings.owner}>
      <header className="mt-10">
        <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.3em] text-cyan-300/80">
          Catalog // all entries
        </p>
        <h1 className="mt-1 text-3xl font-bold text-white sm:text-4xl">
          All services & projects
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-white/45">
          Everything published from {settings.name}. Machine headings open the
          machine page, including its hosted services and projects.
        </p>
        <div className="mt-4 flex flex-wrap gap-2 font-mono text-[10px] uppercase tracking-wider text-white/45">
          <span className="rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1">
            <b className="text-white">{services.length}</b> services
          </span>
          <span className="rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1">
            <b className="text-white">{projects.length}</b> projects
          </span>
          <span className="rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1">
            <b className="text-white">{machines.length}</b> machines
          </span>
        </div>
      </header>

      <div
        className="mt-6 flex flex-wrap items-center justify-center gap-2"
        role="group"
        aria-label="Filter by hosted machine"
      >
        <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-white/25">
          Machines
        </span>
        {machineTabs.map((tab) => (
          <button
            key={String(tab.key)}
            type="button"
            aria-pressed={tab.key === activeFilter}
            onClick={() => setMachineFilter(tab.key)}
            className={`rounded-full border px-4 py-1.5 text-sm font-semibold transition ${tab.key === activeFilter ? "border-white bg-white text-slate-900 shadow-sm" : "border-white/10 bg-white/[0.05] text-white/60 hover:bg-white/15 hover:text-white"}`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <section id="projects" aria-label="All projects" className="scroll-mt-6">
        <SectionRule title="Projects" />
        {projectGroups.map((group) => (
          <div key={group.key} className="mt-10">
            <MachineGroupHeading group={group} />
            <EntryGrid
              entries={group.entries}
              kind="project"
              machines={machines}
              urlStatuses={reachability}
            />
          </div>
        ))}
        {!projectGroups.length && (
          <p className="py-10 text-center text-sm text-white/40">
            {activeFilter === "all"
              ? "No projects published yet."
              : "No projects on this machine."}
          </p>
        )}
      </section>

      <section id="services" aria-label="All services" className="scroll-mt-6">
        <SectionRule title="Services" />
        {serviceGroups.map((group) => (
          <div key={group.key} className="mt-10">
            <MachineGroupHeading group={group} />
            <EntryGrid
              entries={group.entries}
              kind="service"
              machines={machines}
              urlStatuses={reachability}
            />
          </div>
        ))}
        {!serviceGroups.length && (
          <p className="py-10 text-center text-sm text-white/40">
            {activeFilter === "all"
              ? "No services published yet."
              : "No services on this machine."}
          </p>
        )}
      </section>
    </SiteShell>
  );
}
