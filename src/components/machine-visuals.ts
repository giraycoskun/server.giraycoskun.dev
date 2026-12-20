import type { MachineKind } from "../data/catalog-shared.ts";

// Circular map nodes use border and glow only, over a dark disc.
export const MACHINE_RINGS: Record<MachineKind, string> = {
  server: "border-indigo-400/60 text-indigo-200 shadow-[0_0_26px_rgba(99,102,241,0.3)]",
  desktop: "border-sky-400/60 text-sky-200 shadow-[0_0_26px_rgba(56,189,248,0.25)]",
  laptop: "border-cyan-400/60 text-cyan-200 shadow-[0_0_26px_rgba(34,211,238,0.25)]",
  nas: "border-amber-400/60 text-amber-200 shadow-[0_0_26px_rgba(251,191,36,0.22)]",
  phone: "border-emerald-400/60 text-emerald-200 shadow-[0_0_26px_rgba(52,211,153,0.22)]",
  tablet: "border-teal-400/60 text-teal-200 shadow-[0_0_26px_rgba(45,212,191,0.22)]",
  tv: "border-rose-400/60 text-rose-200 shadow-[0_0_26px_rgba(251,113,133,0.22)]",
  router: "border-violet-400/60 text-violet-200 shadow-[0_0_26px_rgba(167,139,250,0.25)]",
  gateway: "border-fuchsia-400/60 text-fuchsia-200 shadow-[0_0_26px_rgba(232,121,249,0.28)]",
  cloud: "border-blue-400/60 text-blue-200 shadow-[0_0_26px_rgba(96,165,250,0.25)]",
  iot: "border-lime-400/60 text-lime-200 shadow-[0_0_26px_rgba(163,230,53,0.2)]",
  printer: "border-orange-400/60 text-orange-200 shadow-[0_0_26px_rgba(251,146,60,0.22)]",
  other: "border-slate-400/60 text-slate-200 shadow-[0_0_26px_rgba(148,163,184,0.2)]",
};

// Compact badges and HUD chips reuse the softer tinted fill.
export const MACHINE_TINTS: Record<MachineKind, string> = {
  server: "border-indigo-400/30 bg-indigo-500/15 text-indigo-200",
  desktop: "border-sky-400/30 bg-sky-500/15 text-sky-200",
  laptop: "border-cyan-400/30 bg-cyan-500/15 text-cyan-200",
  nas: "border-amber-400/30 bg-amber-500/15 text-amber-200",
  phone: "border-emerald-400/30 bg-emerald-500/15 text-emerald-200",
  tablet: "border-teal-400/30 bg-teal-500/15 text-teal-200",
  tv: "border-rose-400/30 bg-rose-500/15 text-rose-200",
  router: "border-violet-400/30 bg-violet-500/15 text-violet-200",
  gateway: "border-fuchsia-400/30 bg-fuchsia-500/15 text-fuchsia-200",
  cloud: "border-blue-400/30 bg-blue-500/15 text-blue-200",
  iot: "border-lime-400/30 bg-lime-500/15 text-lime-200",
  printer: "border-orange-400/30 bg-orange-500/15 text-orange-200",
  other: "border-slate-400/30 bg-slate-500/15 text-slate-200",
};
