import { BookOpen, ExternalLink, Github } from "lucide-react";
import type { CatalogEntry, Machine } from "../data/catalog-shared.ts";
import { getStatusColorClasses, getStatusLabel } from "../util/check.tsx";
import { AccessLinks, CatalogIcon } from "./access-links.tsx";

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
  status,
  chip,
  deployment,
}: {
  entry: CatalogEntry;
  kind: "project" | "service";
  status?: boolean;
  chip?: string;
  deployment?: string;
}) {
  const showStatus = status !== undefined;
  const colors = getStatusColorClasses(status);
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
        <div className="mt-3 flex items-center justify-between gap-2">
          <div className="min-w-0">
            {showStatus && (
              <span className={`inline-flex items-center gap-2 rounded-full border px-2.5 py-1 text-xs text-white ${colors.bg} ${colors.border}`}>
                <span className={`h-2 w-2 rounded-full ${colors.dot}`} />
                {getStatusLabel(status)}
              </span>
            )}
          </div>
          {(deployment || chip) && (
            <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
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
          )}
        </div>
      </div>
    </article>
  );
}

export function EntryGrid({
  entries,
  kind,
  machines,
  urlStatuses,
}: {
  entries: CatalogEntry[];
  kind: "project" | "service";
  machines: Machine[];
  urlStatuses?: Map<string, boolean>;
}) {
  return (
    <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
      {entries.map((entry) => {
        const primaryUrl = entry.localUrl ?? entry.externalUrl;
        const status =
          urlStatuses && primaryUrl ? urlStatuses.get(primaryUrl) : undefined;
        const host =
          entry.machineId !== undefined
            ? machines.find((machine) => machine.id === entry.machineId)
            : undefined;
        return (
          <EntryCard
            key={entry.id}
            entry={entry}
            kind={kind}
            status={status}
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
