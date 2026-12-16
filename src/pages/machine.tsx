import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { getAppData, useDashboard } from "../data/data.ts";
import {
  INTERNET_UPLINK_LABEL,
  NETWORK_LINK_LABELS,
  machineKindLabel,
} from "../data/catalog-shared.ts";
import { EntryGrid, SectionRule } from "../components/catalog-cards.tsx";
import { MachineIcon } from "../components/machine-icon.tsx";
import { MACHINE_TINTS } from "../components/machine-visuals.ts";
import { SiteShell } from "../components/site-shell.tsx";
import { checkMultipleUrls } from "../util/check.tsx";

export default function MachinePage() {
  const { id } = useParams();
  const machineId = Number(id);
  const { data, error, reload } = useDashboard();
  const { machines, projects, remoteServices, localServices } = useMemo(
    () => getAppData(data?.config),
    [data],
  );
  const [urlStatuses, setUrlStatuses] = useState<Map<string, boolean>>(new Map());

  const services = useMemo(
    () => [...remoteServices, ...localServices],
    [remoteServices, localServices],
  );
  const machine = Number.isFinite(machineId)
    ? machines.find((item) => item.id === machineId)
    : undefined;
  const hostedServices = useMemo(
    () =>
      machine
        ? services.filter((service) => service.machineId === machine.id)
        : [],
    [machine, services],
  );
  const hostedProjects = useMemo(
    () =>
      machine
        ? projects.filter((project) => project.machineId === machine.id)
        : [],
    [machine, projects],
  );
  const parent =
    machine?.uplinkId !== undefined
      ? machines.find((item) => item.id === machine.uplinkId)
      : undefined;

  useEffect(() => {
    if (!data?.config.settings.checkReachability) return;
    const urls = [...hostedServices, ...hostedProjects].flatMap((entry) => {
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
  }, [data, hostedServices, hostedProjects]);

  useEffect(() => {
    if (data && machine)
      document.title = `${machine.name} · ${data.config.settings.name}`;
  }, [data, machine]);

  if (!data)
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-950 p-12 text-white" aria-live="polite">
        <div className="text-center">
          <p className="text-white/70">{error || "Loading machine…"}</p>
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

  if (!machine)
    return (
      <SiteShell owner={settings.owner}>
        <div className="mt-16 rounded-2xl border border-white/10 bg-white/[0.03] p-8 text-center">
          <p className="font-mono text-[10px] uppercase tracking-[0.25em] text-cyan-300/70">
            Machine not found
          </p>
          <h1 className="mt-2 text-2xl font-bold text-white">
            This machine is not published
          </h1>
          <p className="mx-auto mt-2 max-w-md text-sm text-white/45">
            It may not exist, or it hosts no visible services or projects.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            <Link
              to="/"
              className="rounded-full border border-white/15 bg-white/10 px-4 py-2 text-sm font-semibold text-white transition hover:bg-white/20"
            >
              Back to the network map
            </Link>
            <Link
              to="/catalog"
              className="rounded-full border border-white/10 px-4 py-2 text-sm font-semibold text-white/60 transition hover:bg-white/10 hover:text-white"
            >
              All services & projects
            </Link>
          </div>
        </div>
      </SiteShell>
    );

  return (
    <SiteShell owner={settings.owner}>
      <header className="mt-10 flex flex-wrap items-start gap-5">
        <span
          className={`flex h-20 w-20 shrink-0 items-center justify-center rounded-full border-2 bg-slate-950/90 ${MACHINE_TINTS[machine.kind]}`}
        >
          <MachineIcon kind={machine.kind} className="h-9 w-9" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-mono text-[10px] uppercase tracking-[0.3em] text-cyan-300/70">
            Machine // N{String(machine.id).padStart(2, "0")}
          </p>
          <h1 className="mt-1 break-words text-3xl font-bold text-white sm:text-4xl">
            {machine.name}
          </h1>
          <p className="mt-1 text-sm text-white/50">
            {machineKindLabel(machine.kind)}
            {machine.host ? ` · ${machine.host}` : ""}
          </p>
          {machine.description && (
            <p className="mt-3 max-w-2xl text-sm leading-relaxed text-white/60">
              {machine.description}
            </p>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-2 font-mono text-[10px] uppercase tracking-wider">
            <span className="rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1 text-white/45">
              {NETWORK_LINK_LABELS[machine.link ?? "lan"]} →{" "}
              {parent?.name ?? INTERNET_UPLINK_LABEL}
            </span>
            <span className="rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1 text-white/45">
              <b className="text-white">{hostedServices.length}</b> services
            </span>
            <span className="rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1 text-white/45">
              <b className="text-white">{hostedProjects.length}</b> projects
            </span>
          </div>
        </div>
      </header>

      <section aria-label="Hosted projects">
        <SectionRule title="Hosted projects" />
        {hostedProjects.length ? (
          <EntryGrid
            entries={hostedProjects}
            kind="project"
            machines={machines}
            urlStatuses={reachability}
          />
        ) : (
          <p className="py-8 text-center text-sm text-white/40">
            No projects are attached to this machine.
          </p>
        )}
      </section>

      <section aria-label="Hosted services">
        <SectionRule title="Hosted services" />
        {hostedServices.length ? (
          <EntryGrid
            entries={hostedServices}
            kind="service"
            machines={machines}
            urlStatuses={reachability}
          />
        ) : (
          <p className="py-8 text-center text-sm text-white/40">
            No services are attached to this machine.
          </p>
        )}
      </section>
    </SiteShell>
  );
}
