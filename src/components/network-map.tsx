import { useLayoutEffect, useRef, useState } from "react";
import { Globe, Radar, ScanLine } from "lucide-react";
import { useNavigate } from "react-router-dom";
import {
  NETWORK_LINK_KINDS,
  NETWORK_LINK_LABELS,
  machineKindLabel,
} from "../data/catalog.ts";
import type {
  CatalogEntry,
  Machine,
  NetworkLinkKind,
} from "../data/catalog.ts";
import { CatalogIcon } from "./access-links.tsx";
import { MachineIcon } from "./machine-icon.tsx";
import { MACHINE_RINGS, MACHINE_TINTS } from "./machine-visuals.ts";

export type NetworkMachine = Machine & { services: CatalogEntry[] };
type Point = { x: number; y: number };
type LinkPath = { id: number; fromId?: number; kind: NetworkLinkKind; d: string };

const LINK_STYLES: Record<
  NetworkLinkKind,
  { stroke: string; width: number; dash: string }
> = {
  lan: { stroke: "rgba(148,163,184,0.32)", width: 1.2, dash: "3 8" },
  wifi: { stroke: "rgba(34,211,238,0.45)", width: 1.2, dash: "1 6" },
  tailscale: { stroke: "rgba(52,211,153,0.55)", width: 1.5, dash: "8 6" },
  wireguard: { stroke: "rgba(167,139,250,0.5)", width: 1.3, dash: "6 5" },
  tunnel: { stroke: "rgba(251,191,36,0.5)", width: 1.4, dash: "2 4" },
};

const LINK_DOTS: Record<NetworkLinkKind, string> = {
  lan: "bg-slate-400",
  wifi: "bg-cyan-400",
  tailscale: "bg-emerald-400",
  wireguard: "bg-violet-400",
  tunnel: "bg-amber-400",
};

// Nodes sit on an ellipse around the gateway. The top arc is reserved for the
// internet link, so devices spread across the remaining 300 degrees.
function machinePosition(index: number, count: number): { x: number; y: number } {
  if (count <= 1) return { x: 50, y: 84 };
  if (count === 2)
    return index === 0 ? { x: 28, y: 82 } : { x: 72, y: 82 };
  const angle = 300 + (index * 300) / (count - 1);
  const radians = (angle * Math.PI) / 180;
  return {
    x: 50 + 38 * Math.cos(radians),
    y: 53 + 31 * Math.sin(radians),
  };
}

function connectorPath(from: Point, to: Point) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy) || 1;
  const bend = Math.min(64, length * 0.16);
  const nx = -dy / length;
  const ny = dx / length;
  const c1 = {
    x: from.x + dx * 0.35 + nx * bend,
    y: from.y + dy * 0.35 + ny * bend,
  };
  const c2 = {
    x: from.x + dx * 0.65 + nx * bend,
    y: from.y + dy * 0.65 + ny * bend,
  };
  return `M ${from.x.toFixed(1)} ${from.y.toFixed(1)} C ${c1.x.toFixed(1)} ${c1.y.toFixed(1)}, ${c2.x.toFixed(1)} ${c2.y.toFixed(1)}, ${to.x.toFixed(1)} ${to.y.toFixed(1)}`;
}

export function NetworkMap({
  machines,
  unassigned,
}: {
  machines: NetworkMachine[];
  unassigned: number;
}) {
  const navigate = useNavigate();
  const [hoveredId, setHoveredId] = useState<number>();
  const mapRef = useRef<HTMLDivElement>(null);
  const routerRef = useRef<HTMLSpanElement>(null);
  const internetRef = useRef<HTMLDivElement>(null);
  const nodeRefs = useRef(new Map<number, HTMLButtonElement>());
  const [internetPath, setInternetPath] = useState<string>();
  const [links, setLinks] = useState<LinkPath[]>([]);

  const activeId = hoveredId;
  const active = machines.find((machine) => machine.id === activeId);
  const activeParent =
    active?.uplinkId !== undefined
      ? machines.find((machine) => machine.id === active.uplinkId)
      : undefined;
  const activeLink = active?.link ?? "lan";
  const serviceCount = machines.reduce(
    (total, machine) => total + machine.services.length,
    0,
  );
  const usedLinkKinds = NETWORK_LINK_KINDS.filter((kind) =>
    machines.some((machine) => (machine.link ?? "lan") === kind),
  );
  // Keep the active machine's uplink chain and direct children lit so a
  // gateway or tunnel path reads as one route.
  const activeChain = new Set<number>();
  if (active) {
    const seen = new Set<number>();
    let current: NetworkMachine | undefined = active;
    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      activeChain.add(current.id);
      const parentId: number | undefined = current.uplinkId;
      if (parentId === undefined) break;
      current = machines.find((machine) => machine.id === parentId);
    }
    for (const machine of machines)
      if (machine.uplinkId === active.id) activeChain.add(machine.id);
  }

  useLayoutEffect(() => {
    const map = mapRef.current;
    const router = routerRef.current;
    if (!map || !router) return;
    const measure = () => {
      const bounds = map.getBoundingClientRect();
      const centerOf = (element: Element | null) => {
        if (!element) return undefined;
        const rect = element.getBoundingClientRect();
        return {
          x: rect.left - bounds.left + rect.width / 2,
          y: rect.top - bounds.top + rect.height / 2,
        };
      };
      const routerPoint = centerOf(router);
      if (!routerPoint) return;
      const internetPoint = centerOf(internetRef.current);
      setInternetPath(
        internetPoint
          ? `M ${internetPoint.x.toFixed(1)} ${internetPoint.y.toFixed(1)} L ${routerPoint.x.toFixed(1)} ${routerPoint.y.toFixed(1)}`
          : undefined,
      );
      const machineById = new Map(machines.map((machine) => [machine.id, machine]));
      setLinks(
        machines.flatMap((machine) => {
          const parent =
            machine.uplinkId !== undefined
              ? machineById.get(machine.uplinkId)
              : undefined;
          const fromPoint = centerOf(
            (parent ? nodeRefs.current.get(parent.id) : router) ?? null,
          );
          const toPoint = centerOf(nodeRefs.current.get(machine.id) ?? null);
          return fromPoint && toPoint
            ? [
                {
                  id: machine.id,
                  fromId: parent?.id,
                  kind: machine.link ?? "lan",
                  d: connectorPath(fromPoint, toPoint),
                },
              ]
            : [];
        }),
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(map);
    if (routerRef.current) observer.observe(routerRef.current);
    for (const node of nodeRefs.current.values()) observer.observe(node);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [machines]);

  return (
    <section
      aria-label="Home network map"
      className="relative overflow-hidden rounded-3xl border border-white/10 bg-slate-950/70 shadow-2xl shadow-black/50 backdrop-blur-xl"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(34,211,238,0.12),transparent_58%)]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-[0.14] [background-image:radial-gradient(rgba(255,255,255,0.45)_1px,transparent_1px)] [background-size:24px_24px]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-[0.05] [background-image:repeating-linear-gradient(0deg,transparent,transparent_2px,rgba(255,255,255,0.5)_2px,rgba(255,255,255,0.5)_3px)]"
      />
      <span aria-hidden="true" className="pointer-events-none absolute left-3 top-3 h-5 w-5 border-l border-t border-cyan-300/30" />
      <span aria-hidden="true" className="pointer-events-none absolute right-3 top-3 h-5 w-5 border-r border-t border-cyan-300/30" />
      <span aria-hidden="true" className="pointer-events-none absolute bottom-3 left-3 h-5 w-5 border-b border-l border-cyan-300/30" />
      <span aria-hidden="true" className="pointer-events-none absolute bottom-3 right-3 h-5 w-5 border-b border-r border-cyan-300/30" />

      <div className="relative p-5 sm:p-7">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="flex items-center gap-2 font-mono text-[10px] font-semibold uppercase tracking-[0.3em] text-cyan-300/80">
              <Radar size={14} /> LAN map // home sector
            </p>
            <h2 className="mt-1 text-2xl font-bold text-white sm:text-3xl">
              Network topology
            </h2>
            <p className="mt-1 text-sm text-white/45">
              Hover a node to scan it. Click to open its machine page.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5 font-mono text-[10px] uppercase tracking-wider">
            <span className="rounded-md border border-cyan-400/20 bg-cyan-400/5 px-2.5 py-1 text-cyan-100/60">
              <b className="text-white">{machines.length}</b> nodes
            </span>
            <span className="rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1 text-white/50">
              <b className="text-white">{serviceCount}</b> services
            </span>
            {unassigned > 0 && (
              <span className="rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1 text-white/40">
                <b className="text-white">{unassigned}</b> unassigned
              </span>
            )}
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[9px] uppercase tracking-[0.18em] text-white/30">
          <span className="text-white/20">Links</span>
          {usedLinkKinds.map((kind) => (
            <span key={kind} className="inline-flex items-center gap-1.5">
              <span className={`h-1.5 w-1.5 rounded-full ${LINK_DOTS[kind]}`} />
              {NETWORK_LINK_LABELS[kind]}
            </span>
          ))}
        </div>

        <div
          ref={mapRef}
          className="relative mt-8 flex flex-col items-center lg:mt-2 lg:block lg:h-[34rem]"
        >
          <svg
            className="pointer-events-none absolute inset-0 z-0 h-full w-full"
            aria-hidden="true"
          >
            <g className="hidden opacity-40 lg:block">
              <ellipse cx="50%" cy="53%" rx="38%" ry="31%" fill="none" stroke="rgba(148,163,184,0.22)" strokeDasharray="2 9" />
              <ellipse cx="50%" cy="53%" rx="25%" ry="20%" fill="none" stroke="rgba(148,163,184,0.14)" strokeDasharray="2 9" />
              <ellipse cx="50%" cy="53%" rx="12%" ry="10%" fill="none" stroke="rgba(148,163,184,0.1)" strokeDasharray="2 9" />
            </g>
            {internetPath && (
              <>
                <path d={internetPath} fill="none" stroke="rgba(125,211,252,0.5)" strokeWidth="1.4" strokeDasharray="3 7" className="net-wire" />
                <circle r="2.5" fill="rgba(186,230,253,0.9)" className="net-packet">
                  <animateMotion dur="3.8s" repeatCount="indefinite" path={internetPath} />
                </circle>
              </>
            )}
            {links.map((link) => {
              const style = LINK_STYLES[link.kind] ?? LINK_STYLES.lan;
              const isActive =
                activeId !== undefined &&
                (link.id === activeId ||
                  link.fromId === activeId ||
                  activeChain.has(link.id));
              return (
                <g
                  key={link.id}
                  className={activeId && !isActive ? "opacity-25" : undefined}
                >
                  <path
                    d={link.d}
                    fill="none"
                    stroke={isActive ? "#a5b4fc" : style.stroke}
                    strokeWidth={isActive ? 2.6 : style.width}
                    strokeLinecap="round"
                    strokeDasharray={isActive ? "3 8" : style.dash}
                    className="net-wire"
                  />
                  {isActive && (
                    <path
                      d={link.d}
                      fill="none"
                      stroke="rgba(165,180,252,0.45)"
                      strokeWidth="7"
                      filter="url(#net-glow)"
                    />
                  )}
                  <circle
                    r={isActive ? 3 : 2}
                    fill={isActive ? "#c7d2fe" : style.stroke}
                    className="net-packet"
                  >
                    <animateMotion
                      dur={`${2.8 + (link.id % 5) * 0.4}s`}
                      repeatCount="indefinite"
                      path={link.d}
                    />
                  </circle>
                </g>
              );
            })}
            <defs>
              <filter id="net-glow" x="-30%" y="-30%" width="160%" height="160%">
                <feGaussianBlur stdDeviation="3" />
              </filter>
            </defs>
          </svg>

          <div
            ref={internetRef}
            className="relative z-20 flex items-center gap-2 rounded-full border border-sky-400/25 bg-sky-950/60 px-4 py-2 text-sky-100 shadow-[0_0_30px_rgba(56,189,248,0.18)] lg:absolute lg:left-1/2 lg:top-0 lg:-translate-x-1/2"
          >
            <Globe size={16} />
            <span className="font-mono text-[10px] font-bold tracking-[0.25em]">
              INTERNET
            </span>
            <span className="font-mono text-[9px] text-sky-200/45">WAN</span>
          </div>

          <div className="relative z-20 mt-8 flex flex-col items-center lg:absolute lg:left-1/2 lg:top-[53%] lg:mt-0 lg:-translate-x-1/2 lg:-translate-y-1/2">
            <span
              ref={routerRef}
              aria-label="LAN gateway core"
              className="relative flex h-12 w-12 items-center justify-center"
            >
              <span className="absolute -inset-2 rounded-full border border-dashed border-cyan-300/20" />
              <span className="absolute inset-0 animate-ping rounded-full border border-cyan-300/15 [animation-duration:4s]" />
              <span className="absolute inset-0 rounded-full border border-cyan-300/30" />
              <span className="absolute inset-[9px] rounded-full border border-cyan-200/20" />
              <span className="h-2 w-2 rounded-full bg-cyan-100 shadow-[0_0_22px_rgba(34,211,238,0.95)]" />
            </span>
            <p className="mt-1.5 font-mono text-[9px] uppercase tracking-[0.25em] text-white/30">
              gateway // lan
            </p>
          </div>

          <div className="relative z-10 mt-8 grid w-full grid-cols-2 gap-3 sm:grid-cols-3 lg:absolute lg:inset-0 lg:mt-0 lg:block">
            {machines.map((machine, index) => {
              const position = machinePosition(index, machines.length);
              const isHovered = machine.id === hoveredId;
              const dimmed = Boolean(activeId) && !activeChain.has(machine.id);
              return (
                <div
                  key={machine.id}
                  style={{
                    left: `${position.x.toFixed(2)}%`,
                    top: `${position.y.toFixed(2)}%`,
                  }}
                  className="lg:absolute lg:-translate-x-1/2 lg:-translate-y-1/2"
                >
                  <button
                    ref={(element) => {
                      if (element) nodeRefs.current.set(machine.id, element);
                      else nodeRefs.current.delete(machine.id);
                    }}
                    type="button"
                    title={`Open ${machine.name} machine page`}
                    onMouseEnter={() => setHoveredId(machine.id)}
                    onMouseLeave={() => setHoveredId(undefined)}
                    onFocus={() => setHoveredId(machine.id)}
                    onBlur={() => setHoveredId(undefined)}
                    onClick={() => navigate(`/machine/${machine.id}`)}
                    className={`group relative flex w-full flex-col items-center rounded-2xl p-2 text-center transition duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/70 lg:w-36 ${dimmed ? "lg:opacity-40" : ""}`}
                  >
                    <span className="relative">
                      <span
                        className={`relative flex h-16 w-16 items-center justify-center rounded-full border-2 bg-slate-950/95 transition duration-200 ${isHovered ? "border-cyan-300/70 shadow-[0_0_32px_rgba(34,211,238,0.35)]" : `${MACHINE_RINGS[machine.kind]} group-hover:scale-105`}`}
                      >
                        <MachineIcon kind={machine.kind} className="h-7 w-7" />
                      </span>
                      <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full border border-white/15 bg-slate-950 px-1 font-mono text-[9px] font-bold text-cyan-100">
                        {machine.services.length}
                      </span>
                    </span>
                    <span className="mt-1.5 max-w-full truncate text-xs font-semibold text-white">
                      {machine.name}
                    </span>
                    <span className="font-mono text-[9px] uppercase tracking-[0.18em] text-white/35">
                      {machineKindLabel(machine.kind)}
                    </span>
                    <span className="mt-0.5 h-0.5 w-6 rounded-full bg-transparent group-hover:bg-cyan-300/50" />
                  </button>
                </div>
              );
            })}
            {machines.length === 0 && (
              <p className="col-span-2 rounded-xl border border-dashed border-white/15 bg-white/[0.02] px-4 py-6 text-center text-xs text-white/40 sm:col-span-3 lg:absolute lg:left-1/2 lg:top-[74%] lg:w-64 lg:-translate-x-1/2">
                No nodes mapped yet. Add machines in the admin board.
              </p>
            )}
          </div>
        </div>

        <div
          aria-live="polite"
          className="relative z-10 mt-5 min-h-[5.5rem] rounded-xl border border-white/10 bg-black/40 p-3.5 backdrop-blur-md"
        >
          {active ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[9px] uppercase tracking-[0.22em] text-cyan-300/70">
                  Scanning
                </span>
                <span className={`flex h-7 w-7 items-center justify-center rounded-lg border ${MACHINE_TINTS[active.kind]}`}>
                  <MachineIcon kind={active.kind} className="h-3.5 w-3.5" />
                </span>
                <p className="text-sm font-semibold text-white">{active.name}</p>
                <span className="rounded border border-white/10 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-white/45">
                  {machineKindLabel(active.kind)}
                </span>
                <span className="inline-flex items-center gap-1 font-mono text-[9px] uppercase tracking-wider text-white/35">
                  <span className={`h-1.5 w-1.5 rounded-full ${LINK_DOTS[activeLink]}`} />
                  {NETWORK_LINK_LABELS[activeLink]} →{" "}
                  {activeParent?.name ?? "gateway"}
                </span>
                {active.host && (
                  <span className="font-mono text-[9px] text-white/30">{active.host}</span>
                )}
                <span className="ml-auto font-mono text-[10px] text-white/40">
                  {active.services.length} SVC
                </span>
              </div>
              {active.description && (
                <p className="mt-2 text-xs leading-relaxed text-white/45">
                  {active.description}
                </p>
              )}
              <div className="mt-2 flex flex-wrap gap-1.5">
                {active.services.length === 0 && (
                  <span className="text-xs text-white/35">
                    No services attached to this node.
                  </span>
                )}
                {active.services.slice(0, 4).map((service) => (
                  <span
                    key={service.id}
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.03] px-2.5 py-1 text-xs text-white/60"
                  >
                    <CatalogIcon
                      icon={service.icon}
                      fallback="service-icon.svg"
                      className="h-4 w-4 rounded bg-white/90 object-contain p-0.5"
                    />
                    {service.title}
                  </span>
                ))}
                {active.services.length > 4 && (
                  <span className="inline-flex items-center rounded-full border border-white/10 px-2.5 py-1 text-xs text-white/40">
                    +{active.services.length - 4}
                  </span>
                )}
              </div>
              <p className="mt-2 font-mono text-[9px] uppercase tracking-[0.16em] text-white/25">
                Click the node to open its machine page
              </p>
            </>
          ) : (
            <div className="flex h-full min-h-[3.5rem] items-center gap-2 font-mono text-[10px] uppercase tracking-[0.16em] text-white/40">
              <ScanLine size={14} className="shrink-0 text-cyan-300/60" />
              Hover or tap a node to scan. Click a node to open its machine
              page.
            </div>
          )}
        </div>
      </div>

      <style>{`
        @keyframes network-flow {
          to { stroke-dashoffset: -26; }
        }
        .net-wire { animation: network-flow 1.8s linear infinite; }
        @media (prefers-reduced-motion: reduce) {
          .net-wire { animation: none; }
          .net-packet { display: none; }
        }
      `}</style>
    </section>
  );
}
