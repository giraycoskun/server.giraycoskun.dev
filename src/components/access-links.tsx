import { ExternalLink, House } from "lucide-react";
import { iconUrl } from "../data/catalog-shared.ts";
import type { CatalogEntry } from "../data/data.ts";

export function AccessLinks({ kind, localUrl, externalUrl }: { kind: "project" | "service" } & Pick<CatalogEntry, "localUrl" | "externalUrl">) {
  const links = [
    { label: kind === "project" ? "Go to project" : "Go to service", url: externalUrl, icon: ExternalLink },
    { label: "Open locally", url: localUrl, icon: House },
  ].filter(({ url }) => url);

  // Cards without any published link show nothing rather than filler text.
  if (!links.length) return null;

  return (
    <div className="flex flex-wrap gap-2">
      {links.map(({ label, url, icon: Icon }) => (
        <a
          key={label}
          href={url}
          className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/12 px-4 py-2 text-sm font-semibold text-white transition hover:bg-white/25"
        >
          <Icon size={14} />
          {label}
        </a>
      ))}
    </div>
  );
}

export function CatalogIcon({
  icon,
  fallback,
  className = "h-9 w-9 shrink-0 rounded-md bg-white/90 object-contain p-1",
}: {
  icon: string;
  fallback: string;
  className?: string;
}) {
  return (
    <img
      src={iconUrl(icon)}
      alt=""
      loading="lazy"
      decoding="async"
      className={className}
      onError={({ currentTarget }) => {
        if (!currentTarget.src.endsWith(fallback)) currentTarget.src = fallback;
      }}
    />
  );
}
