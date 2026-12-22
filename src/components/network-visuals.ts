import type { NetworkLinkKind } from "../data/catalog-shared.ts";

export const LINK_STYLES: Record<
  NetworkLinkKind,
  { stroke: string; width: number; dash: string }
> = {
  lan: { stroke: "rgba(148,163,184,0.32)", width: 1.2, dash: "3 8" },
  eth: { stroke: "rgba(96,165,250,0.55)", width: 1.5, dash: "10 4" },
  wifi: { stroke: "rgba(34,211,238,0.45)", width: 1.2, dash: "1 6" },
  tailscale: { stroke: "rgba(52,211,153,0.55)", width: 1.5, dash: "8 6" },
  wireguard: { stroke: "rgba(167,139,250,0.5)", width: 1.3, dash: "6 5" },
  tunnel: { stroke: "rgba(251,191,36,0.5)", width: 1.4, dash: "2 4" },
};

export const LINK_DOTS: Record<NetworkLinkKind, string> = {
  lan: "bg-slate-400",
  eth: "bg-blue-400",
  wifi: "bg-cyan-400",
  tailscale: "bg-emerald-400",
  wireguard: "bg-violet-400",
  tunnel: "bg-amber-400",
};
