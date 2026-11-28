import { ExternalLink, House } from "lucide-react";
import type { CatalogEntry } from "../data/data.ts";

export function AccessLinks({ localUrl, externalUrl }: Pick<CatalogEntry, "localUrl" | "externalUrl">) {
  const links = [
    { label: "Local", url: localUrl },
    { label: "External", url: externalUrl },
  ].filter(({ url }) => url);

  // Cards without any published link show nothing rather than filler text.
  if (!links.length) return null;

  return (
    <div className="flex flex-wrap gap-2">
      {links.map(({ label, url }) => (
        <a
          key={label}
          href={url}
          className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/12 px-4 py-2 text-sm font-semibold text-white transition hover:bg-white/25"
        >
          {label === "External" ? <ExternalLink size={14} /> : <House size={14} />}
          {label}
        </a>
      ))}
    </div>
  );
}

export function CatalogIcon({ icon, fallback }: { icon: string; fallback: string }) {
  return (
    <img
      src={`/${icon}`}
      alt=""
      className="h-9 w-9 shrink-0 rounded-md bg-white/90 object-contain p-1"
      onError={({ currentTarget }) => {
        if (!currentTarget.src.endsWith(fallback)) currentTarget.src = fallback;
      }}
    />
  );
}
