import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Globe, Radar, ScanLine } from "lucide-react";
import { useNavigate } from "react-router-dom";
import {
  INTERNET_UPLINK_LABEL,
  NETWORK_LINK_KINDS,
  NETWORK_LINK_LABELS,
  machineKindLabel,
  networkKindLabel,
} from "../data/catalog-shared.ts";
import type {
  CatalogEntry,
  Machine,
  Network,
  NetworkLinkKind,
} from "../data/catalog-shared.ts";
import { resolveMapLayout } from "../data/map-layout.ts";
import { CatalogIcon } from "./access-links.tsx";
import { MachineIcon } from "./machine-icon.tsx";
import { NetworkKindIcon } from "./network-icon.tsx";
import { MACHINE_RINGS, MACHINE_TINTS } from "./machine-visuals.ts";

export type NetworkMachine = Machine & {
  services: CatalogEntry[];
  projects: CatalogEntry[];
};
type Point = { x: number; y: number };
type LinkPath = { id: number; fromId?: number; kind: NetworkLinkKind; d: string };
type NetworkLinkPath = {
  id: string;
  networkId: number;
  machineId: number;
  d: string;
};
type NetworkNode = {
  id: number;
  name: string;
  kind: Network["kind"];
  machineIds: number[];
};

const LINK_STYLES: Record<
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

const LINK_DOTS: Record<NetworkLinkKind, string> = {
  lan: "bg-slate-400",
  eth: "bg-blue-400",
  wifi: "bg-cyan-400",
  tailscale: "bg-emerald-400",
  wireguard: "bg-violet-400",
  tunnel: "bg-amber-400",
};

function connectorPath(from: Point, to: Point) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy) || 1;
  const bend = Math.min(64, length * 0.16);
  // Flip the perpendicular on the right side so left and right branches bow
  // outward equally instead of curving to opposite sides of their lines.
  const side = dx > 0 ? 1 : -1;
  const nx = (side * dy) / length;
  const ny = (-side * dx) / length;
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

function linePath(from: Point, to: Point) {
  return `M ${from.x.toFixed(1)} ${from.y.toFixed(1)} L ${to.x.toFixed(1)} ${to.y.toFixed(1)}`;
}

function HostedEntryChip({
  entry,
  kind,
}: {
  entry: CatalogEntry;
  kind: "service" | "project";
}) {
  return (
    <span className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-full border border-cyan-300/20 bg-cyan-400/5 px-2.5 py-1 text-xs text-white/75">
      <CatalogIcon
        icon={entry.icon}
        fallback={
          kind === "project" ? "/default-project.svg" : "/service-icon.svg"
        }
        className="h-4 w-4 shrink-0 rounded bg-white/90 object-contain p-0.5"
      />
      <span className="min-w-0 truncate">{entry.title}</span>
    </span>
  );
}

export function NetworkMap({
  machines,
  networks,
  unassigned,
}: {
  machines: NetworkMachine[];
  networks: Network[];
  unassigned: number;
}) {
  const navigate = useNavigate();
  const [hoveredId, setHoveredId] = useState<number>();
  const [hoveredNetworkId, setHoveredNetworkId] = useState<number>();
  const mapRef = useRef<HTMLDivElement>(null);
  const mapScrollRef = useRef<HTMLDivElement>(null);
  const routerRef = useRef<HTMLSpanElement>(null);
  const nodeRefs = useRef(new Map<number, HTMLButtonElement>());
  const networkRefs = useRef(new Map<number, HTMLButtonElement>());
  const [links, setLinks] = useState<LinkPath[]>([]);
  const [networkLinks, setNetworkLinks] = useState<NetworkLinkPath[]>([]);
  const networkNodes = useMemo<NetworkNode[]>(
    () =>
      networks.flatMap((network) => {
        const machineIds = machines
          .filter((machine) => (machine.networkIds ?? []).includes(network.id))
          .map((machine) => machine.id);
        return machineIds.length
          ? [
              {
                id: network.id,
                name: network.name,
                kind: network.kind ?? "generic",
                machineIds,
              },
            ]
          : [];
      }),
    [machines, networks],
  );
  const hasNetworks = networkNodes.length > 0;
  const mapLayout = useMemo(
    () => resolveMapLayout(machines, networks),
    [machines, networks],
  );
  const customLayout = mapLayout.custom;
  const machinePositions = mapLayout.machines;
  const networkPositions = mapLayout.networks;

  const activeId = hoveredId;
  const hoveredNetwork =
    hoveredNetworkId !== undefined
      ? networkNodes.find((network) => network.id === hoveredNetworkId)
      : undefined;
  const hoveredNetworkMachineIds = new Set(hoveredNetwork?.machineIds ?? []);
  const hoveredNetworkMachines = hoveredNetwork
    ? hoveredNetwork.machineIds.flatMap((id) => {
        const machine = machines.find((item) => item.id === id);
        return machine ? [machine] : [];
      })
    : [];
  const active = machines.find((machine) => machine.id === activeId);
  const activeParent =
    active?.uplinkId !== undefined
      ? machines.find((machine) => machine.id === active.uplinkId)
      : undefined;
  const activeNetworks = active?.networkIds?.length
    ? networks.filter((network) => active.networkIds.includes(network.id))
    : [];
  const activeServices = active?.services ?? [];
  const activeProjects = active?.projects ?? [];
  const activeLink = active?.link ?? "lan";
  const serviceCount = machines.reduce(
    (total, machine) => total + machine.services.length,
    0,
  );
  const projectCount = machines.reduce(
    (total, machine) => total + machine.projects.length,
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
      setNetworkLinks(
        networkNodes.flatMap((network) => {
          const fromPoint = centerOf(
            networkRefs.current.get(network.id) ?? null,
          );
          if (!fromPoint) return [];
          return network.machineIds.flatMap((machineId) => {
            const toPoint = centerOf(nodeRefs.current.get(machineId) ?? null);
            return toPoint
              ? [
                  {
                    id: `${network.id}-${machineId}`,
                    networkId: network.id,
                    machineId,
                    d: linePath(fromPoint, toPoint),
                  },
                ]
              : [];
          });
        }),
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(map);
    if (routerRef.current) observer.observe(routerRef.current);
    for (const node of nodeRefs.current.values()) observer.observe(node);
    for (const node of networkRefs.current.values()) observer.observe(node);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [machines, networkNodes]);

  useLayoutEffect(() => {
    if (!customLayout) return;
    const scroller = mapScrollRef.current;
    if (!scroller) return;
    const center = () => {
      if (scroller.scrollWidth > scroller.clientWidth) {
        scroller.scrollLeft = (scroller.scrollWidth - scroller.clientWidth) / 2;
      }
    };
    center();
    let lastWidth = scroller.clientWidth;
    const observer = new ResizeObserver(() => {
      if (scroller.clientWidth === lastWidth) return;
      lastWidth = scroller.clientWidth;
      center();
    });
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [customLayout]);

  const renderMachine = (machine: NetworkMachine) => {
    const isHovered = machine.id === hoveredId;
    const isNetworkMember = hoveredNetworkMachineIds.has(machine.id);
    const dimmed = hoveredNetwork
      ? !isNetworkMember
      : Boolean(activeId) && !activeChain.has(machine.id);
    const highlighted = isHovered || isNetworkMember;
    const position = machinePositions.get(machine.id) ?? { x: 50, y: 50 };
    const positionOnCanvas = customLayout || !hasNetworks;
    return (
      <div
        key={machine.id}
        style={
          positionOnCanvas
            ? {
                left: `${position.x.toFixed(2)}%`,
                top: `${position.y.toFixed(2)}%`,
              }
            : undefined
        }
        className={
          customLayout
            ? "pointer-events-auto absolute flex min-w-0 -translate-x-1/2 -translate-y-1/2 items-center justify-center"
            : hasNetworks
              ? "flex min-w-0 items-center justify-center"
              : "lg:absolute lg:-translate-x-1/2 lg:-translate-y-1/2"
        }
      >
        <button
          ref={(element) => {
            if (element) nodeRefs.current.set(machine.id, element);
            else nodeRefs.current.delete(machine.id);
          }}
          type="button"
          title={`Open ${machine.name} machine page`}
          onMouseEnter={() => {
            setHoveredNetworkId(undefined);
            setHoveredId(machine.id);
          }}
          onMouseLeave={() => setHoveredId(undefined)}
          onFocus={() => {
            setHoveredNetworkId(undefined);
            setHoveredId(machine.id);
          }}
          onBlur={() => setHoveredId(undefined)}
          onClick={() => navigate(`/machine/${machine.id}`)}
          className={`group relative flex flex-col items-center text-center transition duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/70 ${
            customLayout
              ? "w-auto max-w-[7.5rem] gap-1 rounded-xl border border-transparent px-2 py-1.5"
              : "w-full rounded-2xl p-2 lg:w-36"
          } ${isNetworkMember ? "bg-cyan-400/[0.05]" : ""} ${
            dimmed ? (customLayout ? "opacity-40" : "lg:opacity-40") : ""
          }`}
        >
          <span className="relative">
            <span
              className={`relative flex items-center justify-center rounded-full border-2 bg-slate-950/95 transition duration-200 ${
                customLayout ? "h-11 w-11" : "h-16 w-16"
              } ${highlighted ? "border-cyan-300/70 shadow-[0_0_32px_rgba(34,211,238,0.35)]" : `${MACHINE_RINGS[machine.kind]} group-hover:scale-105`}`}
            >
              <MachineIcon
                kind={machine.kind}
                className={customLayout ? "h-5 w-5" : "h-7 w-7"}
              />
            </span>
            <span
              className={`absolute flex items-center justify-center rounded-full border border-white/15 bg-slate-950 px-1 font-mono font-bold text-cyan-100 ${
                customLayout
                  ? "-right-1.5 -top-1.5 h-4 min-w-4 text-[8px]"
                  : "-right-1 -top-1 h-5 min-w-5 text-[9px]"
              }`}
            >
              {machine.services.length + machine.projects.length}
            </span>
          </span>
          <span
            className={`max-w-full truncate text-xs font-semibold text-white ${
              customLayout ? "leading-tight" : "mt-1.5"
            }`}
          >
            {machine.name}
          </span>
          <span
            className={
              customLayout
                ? "whitespace-nowrap font-mono text-[8px] uppercase tracking-[0.14em] text-white/35"
                : "whitespace-nowrap font-mono text-[9px] uppercase tracking-[0.18em] text-white/35"
            }
          >
            {machineKindLabel(machine.kind)}
          </span>
          {!customLayout && (
            <span className="mt-0.5 h-0.5 w-6 rounded-full bg-transparent group-hover:bg-cyan-300/50" />
          )}
        </button>
      </div>
    );
  };

  return (
    <section
      aria-label="Home network map"
      className="relative overflow-hidden rounded-3xl border border-white/10 bg-slate-950/70 shadow-2xl shadow-black/50"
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
            <span className="rounded-md border border-cyan-400/20 bg-cyan-400/5 px-2.5 py-1 text-cyan-100/60">
              <b className="text-white">{projectCount}</b> projects
            </span>
            {hasNetworks && (
              <span className="rounded-md border border-cyan-400/20 bg-cyan-400/5 px-2.5 py-1 text-cyan-100/60">
                <b className="text-white">{networkNodes.length}</b>{" "}
                {networkNodes.length === 1 ? "network" : "networks"}
              </span>
            )}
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
          ref={mapScrollRef}
          className={
            customLayout
              ? "mt-8 w-full overflow-x-auto overscroll-x-contain pb-1 lg:mt-2"
              : "contents"
          }
        >
          <div
            ref={mapRef}
            className={
              customLayout
                ? "relative mx-auto h-[38rem] w-[64rem] lg:w-full lg:max-w-5xl"
                : `relative mt-8 flex flex-col items-center lg:mt-2 ${
                    hasNetworks ? "" : "lg:block lg:h-[38rem]"
                  }`
            }
          >
          <svg
            className="pointer-events-none absolute inset-0 z-0 h-full w-full"
            aria-hidden="true"
          >
            <g className="hidden opacity-40 lg:block">
              {!hasNetworks && !customLayout && (
                <>
                  <ellipse cx="50%" cy="53%" rx="38%" ry="31%" fill="none" stroke="rgba(148,163,184,0.22)" strokeDasharray="2 9" />
                  <ellipse cx="50%" cy="53%" rx="25%" ry="20%" fill="none" stroke="rgba(148,163,184,0.14)" strokeDasharray="2 9" />
                  <ellipse cx="50%" cy="53%" rx="12%" ry="10%" fill="none" stroke="rgba(148,163,184,0.1)" strokeDasharray="2 9" />
                </>
              )}
            </g>
            {networkLinks.map((link) => {
              const isActive =
                (activeId !== undefined && link.machineId === activeId) ||
                (hoveredNetwork !== undefined &&
                  hoveredNetwork.id === link.networkId);
              const isDimmed = hoveredNetwork
                ? hoveredNetwork.id !== link.networkId
                : activeId !== undefined &&
                  !isActive &&
                  !activeChain.has(link.machineId);
              return (
                <g key={link.id} opacity={isDimmed ? 0.25 : 1}>
                  <path
                    d={link.d}
                    fill="none"
                    stroke={
                      isActive
                        ? "rgba(103,232,249,0.9)"
                        : "rgba(34,211,238,0.45)"
                    }
                    strokeWidth={isActive ? 1.8 : 1.25}
                    strokeDasharray={isActive ? "4 5" : "3 5"}
                    className="net-wire"
                  />
                  <circle
                    r={isActive ? 2.8 : 2}
                    fill={isActive ? "#a5f3fc" : "rgba(103,232,249,0.9)"}
                    className="net-packet"
                  >
                    <animateMotion
                      dur={`${3 + (link.networkId % 4) * 0.35}s`}
                      repeatCount="indefinite"
                      path={link.d}
                    />
                  </circle>
                  <circle
                    r={isActive ? 2.8 : 2}
                    fill={isActive ? "#67e8f9" : "rgba(34,211,238,0.85)"}
                    className="net-packet"
                  >
                    <animateMotion
                      dur={`${3 + (link.networkId % 4) * 0.35}s`}
                      repeatCount="indefinite"
                      path={link.d}
                      keyPoints="1;0"
                      keyTimes="0;1"
                      calcMode="linear"
                    />
                  </circle>
                </g>
              );
            })}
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
                  className={
                    (activeId !== undefined || hoveredNetwork !== undefined) &&
                    !isActive
                      ? "opacity-25"
                      : undefined
                  }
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
            title="Internet (WAN) uplink"
            style={
              customLayout
                ? {
                    left: `${mapLayout.wan.x}%`,
                    top: `${mapLayout.wan.y}%`,
                  }
                : undefined
            }
            className={
              customLayout
                ? "absolute z-20 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-[5px] text-sky-100"
                : `relative z-20 flex flex-col items-center gap-1 text-sky-100 ${
                    hasNetworks
                      ? ""
                      : "lg:absolute lg:left-1/2 lg:top-[53%] lg:-translate-x-1/2 lg:-translate-y-1/2"
                  }`
            }
          >
            <span
              className={`flex items-center gap-1.5 whitespace-nowrap font-mono text-[10px] font-bold uppercase text-sky-100 ${
                customLayout ? "tracking-[0.18em]" : "tracking-[0.22em]"
              }`}
            >
              <Globe size={14} className="shrink-0" />
              {INTERNET_UPLINK_LABEL}
            </span>
            {customLayout ? (
              <span
                ref={routerRef}
                aria-label="Internet (WAN) gateway core"
                className="h-3 w-3 rounded-full bg-cyan-100 shadow-[0_0_20px_rgba(34,211,238,0.9)]"
              />
            ) : (
              <span
                ref={routerRef}
                aria-label="Internet (WAN) gateway core"
                className="relative flex h-12 w-12 items-center justify-center"
              >
                <span className="absolute -inset-2 rounded-full border border-dashed border-cyan-300/20" />
                <span className="absolute inset-0 animate-ping rounded-full border border-cyan-300/15 [animation-duration:4s]" />
                <span className="absolute inset-0 rounded-full border border-cyan-300/30" />
                <span className="absolute inset-[9px] rounded-full border border-cyan-200/20" />
                <span className="h-2 w-2 rounded-full bg-cyan-100 shadow-[0_0_22px_rgba(34,211,238,0.95)]" />
              </span>
            )}
          </div>

          <div
            className={
              customLayout
                ? "pointer-events-none absolute inset-0 z-10 block w-full"
                : `relative z-10 mt-8 grid w-full grid-cols-2 gap-3 sm:grid-cols-3 ${
                    hasNetworks
                      ? "items-stretch lg:mt-6 lg:grid-cols-4"
                      : "lg:absolute lg:inset-0 lg:mt-0 lg:block"
                  }`
            }
          >
            {machines.map(renderMachine)}
            {machines.length === 0 && (
              <p className="col-span-2 rounded-xl border border-dashed border-white/15 bg-white/[0.02] px-4 py-6 text-center text-xs text-white/40 sm:col-span-3 lg:absolute lg:left-1/2 lg:top-[74%] lg:w-64 lg:-translate-x-1/2">
                No nodes mapped yet. Add machines in the admin board.
              </p>
            )}
          </div>
          {hasNetworks && (
            <div
              aria-label="Networks"
              className={
                customLayout
                  ? "pointer-events-none absolute inset-0 z-10 block w-full"
                  : "relative z-10 mt-8 flex w-full flex-wrap items-start justify-center gap-x-5 gap-y-4 lg:mt-10"
              }
            >
              {networkNodes.map((network) => {
                const activeNetwork =
                  hoveredNetwork?.id === network.id ||
                  (activeId !== undefined &&
                    network.machineIds.includes(activeId));
                const dimNetwork = hoveredNetwork
                  ? hoveredNetwork.id !== network.id
                  : activeId !== undefined &&
                    !network.machineIds.some((id) => activeChain.has(id));
                const position = networkPositions.get(network.id) ?? {
                  x: 50,
                  y: 78,
                };
                return (
                  <div
                    key={network.id}
                    style={
                      customLayout
                        ? {
                            left: `${position.x.toFixed(2)}%`,
                            top: `${position.y.toFixed(2)}%`,
                          }
                        : undefined
                    }
                    className={
                      customLayout
                        ? "pointer-events-auto absolute flex w-auto max-w-[7.5rem] -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-1 rounded-xl border border-transparent px-2 py-1.5"
                        : "flex w-24 flex-col items-center sm:w-28"
                    }
                  >
                    <button
                      type="button"
                      ref={(element) => {
                        if (element)
                          networkRefs.current.set(network.id, element);
                        else networkRefs.current.delete(network.id);
                      }}
                      title={`${network.name} network`}
                      aria-label={`${network.name} network, ${network.machineIds.length} connected machines`}
                      aria-pressed={hoveredNetworkId === network.id}
                      onMouseEnter={() => {
                        setHoveredId(undefined);
                        setHoveredNetworkId(network.id);
                      }}
                      onMouseLeave={() => setHoveredNetworkId(undefined)}
                      onFocus={() => {
                        setHoveredId(undefined);
                        setHoveredNetworkId(network.id);
                      }}
                      onBlur={() => setHoveredNetworkId(undefined)}
                      onClick={() => {
                        setHoveredId(undefined);
                        setHoveredNetworkId(network.id);
                      }}
                      className={`relative flex shrink-0 cursor-pointer items-center justify-center rounded-xl border border-dashed transition duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/70 ${
                        customLayout
                          ? "h-[3.375rem] w-[3.375rem]"
                          : "aspect-square w-20 sm:w-24"
                      } ${
                        activeNetwork
                          ? "border-cyan-300/70 bg-cyan-400/[0.1] text-cyan-100 shadow-[0_0_24px_rgba(34,211,238,0.22)]"
                          : "border-cyan-300/35 bg-cyan-400/[0.04] text-cyan-200/80"
                      } ${dimNetwork ? "opacity-40" : ""}`}
                    >
                      <NetworkKindIcon
                        kind={network.kind}
                        className={customLayout ? "h-6 w-6" : "h-7 w-7"}
                      />
                      <span
                        className={`absolute flex items-center justify-center rounded-full border border-white/15 bg-slate-950 px-1 font-mono font-bold text-cyan-100 ${
                          customLayout
                            ? "-right-1 -top-1 h-4 min-w-4 text-[8px]"
                            : "-right-1.5 -top-1.5 h-5 min-w-5 text-[9px]"
                        }`}
                      >
                        {network.machineIds.length}
                      </span>
                    </button>
                    <span
                      className={`max-w-full truncate text-xs font-semibold text-white ${
                        customLayout ? "leading-tight" : "mt-1.5"
                      }`}
                    >
                      {network.name}
                    </span>
                    <span className="whitespace-nowrap font-mono text-[8px] uppercase tracking-[0.14em] text-white/35">
                      {networkKindLabel(network.kind)}
                    </span>
                  </div>
                );
              })}
            </div>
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
                <p className="min-w-0 max-w-full truncate text-sm font-semibold text-white">
                  {active.name}
                </p>
                <span className="rounded border border-white/10 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-white/45">
                  {machineKindLabel(active.kind)}
                </span>
                <span className="inline-flex min-w-0 max-w-full items-center gap-1 font-mono text-[9px] uppercase tracking-wider text-white/35">
                  <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${LINK_DOTS[activeLink]}`} />
                  <span className="min-w-0 truncate">
                    {NETWORK_LINK_LABELS[activeLink]} →{" "}
                    {activeParent?.name ?? INTERNET_UPLINK_LABEL}
                  </span>
                </span>
                {activeNetworks.map((network) => (
                  <span
                    key={network.id}
                    className="max-w-full min-w-0 truncate rounded border border-cyan-300/20 bg-cyan-400/5 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-cyan-100/60"
                  >
                    {network.name}
                  </span>
                ))}
                <span className="ml-auto font-mono text-[10px] text-white/40">
                  {activeServices.length} SVC · {activeProjects.length} PRJ
                </span>
              </div>
              {active.description && (
                <p className="mt-2 text-xs leading-relaxed text-white/45">
                  {active.description}
                </p>
              )}
              <div className="mt-2 grid gap-x-5 gap-y-2.5 sm:grid-cols-2">
                <div>
                  <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-white/25">
                    Hosted services
                  </p>
                  {activeServices.length ? (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {activeServices.map((service) => (
                        <HostedEntryChip
                          key={service.id}
                          entry={service}
                          kind="service"
                        />
                      ))}
                    </div>
                  ) : (
                    <p className="mt-1.5 text-xs text-white/35">
                      No services attached.
                    </p>
                  )}
                </div>
                <div>
                  <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-white/25">
                    Hosted projects
                  </p>
                  {activeProjects.length ? (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {activeProjects.map((project) => (
                        <HostedEntryChip
                          key={project.id}
                          entry={project}
                          kind="project"
                        />
                      ))}
                    </div>
                  ) : (
                    <p className="mt-1.5 text-xs text-white/35">
                      No projects attached.
                    </p>
                  )}
                </div>
              </div>
              <p className="mt-2 font-mono text-[9px] uppercase tracking-[0.16em] text-white/25">
                Click the node to open its machine page
              </p>
            </>
          ) : hoveredNetwork ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[9px] uppercase tracking-[0.22em] text-cyan-300/70">
                  Network
                </span>
                <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-cyan-400/30 bg-cyan-500/15 text-cyan-200">
                  <NetworkKindIcon
                    kind={hoveredNetwork.kind}
                    className="h-4 w-4"
                  />
                </span>
                <p className="min-w-0 max-w-full truncate text-sm font-semibold text-white">
                  {hoveredNetwork.name}
                </p>
                <span className="rounded border border-white/10 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-white/45">
                  {networkKindLabel(hoveredNetwork.kind)}
                </span>
                <span className="ml-auto font-mono text-[10px] text-white/40">
                  {hoveredNetworkMachines.length}{" "}
                  {hoveredNetworkMachines.length === 1 ? "NODE" : "NODES"}
                </span>
              </div>
              <p className="mt-2 font-mono text-[9px] uppercase tracking-[0.16em] text-white/25">
                Connected machines
              </p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {hoveredNetworkMachines.map((machine) => (
                  <span
                    key={machine.id}
                    className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-full border border-cyan-300/20 bg-cyan-400/5 px-2.5 py-1 text-xs text-white/75"
                  >
                    <MachineIcon
                      kind={machine.kind}
                      className="h-3.5 w-3.5 shrink-0"
                    />
                    <span className="min-w-0 truncate">{machine.name}</span>
                  </span>
                ))}
              </div>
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
