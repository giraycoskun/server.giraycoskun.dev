// Client-safe catalog constants, types, and helpers. Keep this module free of
// zod and any server-only imports so browser chunks do not bundle validation.
export const DEFAULT_CATEGORIES = ["docker", "systemd"];

export const MACHINE_KINDS = [
  "server",
  "desktop",
  "laptop",
  "nas",
  "phone",
  "tablet",
  "tv",
  "router",
  "gateway",
  "iot",
  "printer",
  "other",
] as const;

export type MachineKind = (typeof MACHINE_KINDS)[number];

export const MACHINE_KIND_LABELS: Record<MachineKind, string> = {
  server: "Server",
  desktop: "Desktop",
  laptop: "Laptop",
  nas: "NAS",
  phone: "Phone",
  tablet: "Tablet",
  tv: "TV",
  router: "Router",
  gateway: "Gateway",
  iot: "IoT device",
  printer: "Printer",
  other: "Device",
};

export function machineKindLabel(kind: MachineKind) {
  return MACHINE_KIND_LABELS[kind] ?? "Device";
}

export const NETWORK_LINK_KINDS = [
  "lan",
  "wifi",
  "tailscale",
  "wireguard",
  "tunnel",
] as const;

export type NetworkLinkKind = (typeof NETWORK_LINK_KINDS)[number];

export const NETWORK_LINK_LABELS: Record<NetworkLinkKind, string> = {
  lan: "LAN",
  wifi: "Wi-Fi",
  tailscale: "Tailscale",
  wireguard: "WireGuard",
  tunnel: "Tunnel",
};

export const NETWORK_KINDS = [
  "generic",
  "router",
  "tailscale",
  "warp",
] as const;

export type NetworkKind = (typeof NETWORK_KINDS)[number];

export const NETWORK_KIND_LABELS: Record<NetworkKind, string> = {
  generic: "Generic",
  router: "Local router",
  tailscale: "Tailscale",
  warp: "WARP / WireGuard",
};

export function networkKindLabel(kind: NetworkKind) {
  return NETWORK_KIND_LABELS[kind] ?? NETWORK_KIND_LABELS.generic;
}

export type Network = {
  id: number;
  name: string;
  kind: NetworkKind;
  description?: string;
};

export type Machine = {
  id: number;
  name: string;
  kind: MachineKind;
  description?: string;
  host?: string;
  networkIds: number[];
  uplinkId?: number;
  link: NetworkLinkKind;
};

export type CatalogEntry = {
  id: number;
  title: string;
  description?: string;
  category?: string;
  machineId?: number;
  icon: string;
  port?: number;
  localUrl?: string;
  externalUrl?: string;
  sourceUrl?: string;
  docsUrl?: string;
  visibility: "private" | "public" | "summary";
  enabled: boolean;
};

export type DashboardConfig = {
  settings: {
    name: string;
    description: string;
    owner: string;
    email?: string;
    title: string;
    logo: string;
    favicon: string;
    privateHost: string;
    showNetwork: boolean;
    checkReachability: boolean;
  };
  categories: string[];
  machines: Machine[];
  networks: Network[];
  services: CatalogEntry[];
  projects: CatalogEntry[];
  links: {
    name: string;
    url: string;
    icon: "github" | "linkedin" | "file" | "link";
  }[];
};

export type ConfigRecord = {
  instanceId: string;
  revision: number;
  config: DashboardConfig;
};

export type DashboardData = ConfigRecord & { authenticated: boolean };

// Configs saved before the categories field exist without it; fall back to the
// initial set at the edges.
export function configCategories(config: DashboardConfig): string[] {
  return Array.isArray(config.categories)
    ? config.categories
    : [...DEFAULT_CATEGORIES];
}

// Configs saved before the home-network model have no machines field.
export function configMachines(config: DashboardConfig): Machine[] {
  return Array.isArray(config.machines) ? config.machines : [];
}

// Configs saved before network groups have no networks field, and networks
// saved before kinds existed default to the generic square icon.
export function configNetworks(config: DashboardConfig): Network[] {
  return Array.isArray(config.networks)
    ? config.networks.map((network) => ({
        ...network,
        kind: network.kind ?? "generic",
      }))
    : [];
}
