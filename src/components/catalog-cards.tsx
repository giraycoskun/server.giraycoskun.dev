import { BookOpen, ExternalLink, Github } from "lucide-react";
import type {
  CatalogEntry,
  Machine,
  MonitorState,
} from "../data/catalog-shared.ts";
import { AccessLinks, CatalogIcon } from "./access-links.tsx";

const MONITOR_STATUS_STYLES: Record<
  MonitorState,
  { label: string; bg: string; border: string; dot: string }
> = {
  up: {
    label: "Up",
    bg: "bg-emerald-600/20",
    border: "border-emerald-500/40",
    dot: "bg-emerald-400",
  },
  down: {
    label: "Down",
    bg: "bg-red-600/20",
    border: "border-red-500/40",
    dot: "bg-red-400",
  },
  pending: {
    label: "Pending",
    bg: "bg-amber-600/20",
    border: "border-amber-500/40",
    dot: "bg-amber-300",
  },
  maintenance: {
    label: "Maintenance",
    bg: "bg-sky-600/20",
    border: "border-sky-500/40",
    dot: "bg-sky-300",
  },
};

export function SectionRule({ title }: { title: string }) {
  return (
    <div className="mb-8 mt-14 flex items-center gap-4">
      <div className="h-px flex-1 bg-gradient-to-r from-transparent to-white/15" />
      <h2 className="text-xs font-semibold uppercase tracking-[0.28em] text-white/55">
        {title}
      </h2>
      <div className="h-px flex-1 bg-gradient-to-l from-transparent to-white/15" />
    </div>
  );
}

export function EntryCard({
  entry,
  kind,
  chip,
  deployment,
}: {
  entry: CatalogEntry;
  kind: "project" | "service";
  chip?: string;
  deployment?: string;
}) {
  const monitor = entry.monitorStatus;
  const monitorStyle = monitor ? MONITOR_STATUS_STYLES[monitor.state] : undefined;
  return (
    <article className="flex min-w-0 flex-col rounded-2xl border border-white/10 bg-white/[0.04] p-5 backdrop-blur-sm transition duration-200 hover:-translate-y-0.5 hover:border-white/20 hover:bg-white/[0.07]">
      <div className="mb-3 flex items-center gap-3">
        <CatalogIcon
          icon={entry.icon}
          fallback={kind === "project" ? "/default-project.svg" : "/service-icon.svg"}
        />
        <h3 className="flex-1 text-lg font-semibold leading-tight text-white">
          {entry.title}
        </h3>
        {entry.docsUrl && (
          <a
            href={entry.docsUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`${entry.title} documentation`}
            title="Documentation"
            className="shrink-0 text-white/60 transition hover:text-white"
          >
            <BookOpen className="h-4 w-4" />
          </a>
        )}
        {entry.sourceUrl && (
          <a
            href={entry.sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={/github\.com/i.test(entry.sourceUrl) ? `${entry.title} on GitHub` : `${entry.title} source`}
            className="shrink-0 text-white/60 transition hover:text-white"
          >
            {/github\.com/i.test(entry.sourceUrl)
              ? <Github className="h-4 w-4" />
              : <ExternalLink className="h-4 w-4" />}
          </a>
        )}
      </div>
      <p className="mb-4 text-sm leading-relaxed text-white/75">{entry.description}</p>
      <div className="mt-auto">
        <AccessLinks kind={kind} localUrl={entry.localUrl} externalUrl={entry.externalUrl} />
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {monitor && monitorStyle && (
            <span
              title={`Uptime Kuma monitor: ${monitor.monitor}`}
              className={`inline-flex items-center gap-2 rounded-full border px-2.5 py-1 text-xs text-white ${monitorStyle.bg} ${monitorStyle.border}`}
            >
              <span className={`h-2 w-2 rounded-full ${monitorStyle.dot}`} />
              {monitorStyle.label}
            </span>
          )}
          <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
            {deployment && (
              <span
                title={`Deployment: ${deployment}`}
                className="inline-flex shrink-0 items-center rounded-full border border-white/10 bg-white/[0.06] px-2.5 py-1 text-xs text-white/60"
              >
                {deployment}
              </span>
            )}
            {chip && (
              <span className="inline-flex shrink-0 items-center rounded-full border border-white/10 bg-white/[0.06] px-2.5 py-1 text-xs text-white/60">
                {chip}
              </span>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}

export function EntryGrid({
  entries,
  kind,
  machines,
}: {
  entries: CatalogEntry[];
  kind: "project" | "service";
  machines: Machine[];
}) {
  return (
    <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
      {entries.map((entry) => {
        const host =
          entry.machineId !== undefined
            ? machines.find((machine) => machine.id === entry.machineId)
            : undefined;
        return (
          <EntryCard
            key={entry.id}
            entry={entry}
            kind={kind}
            chip={host?.name ?? "Unassigned"}
            deployment={
              kind === "service"
                ? entry.category?.trim() || "Other"
                : undefined
            }
          />
        );
      })}
    </div>
  );
}
