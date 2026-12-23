// Client-safe catalog constants, types, and helpers. Keep this module free of
// zod and any server-only imports so browser chunks do not bundle validation.
export const DEFAULT_CATEGORIES = ["docker", "systemd"];

// Uploaded icons are stored in SQLite under a generated `custom-…` filename
// and served from /icons/; bundled icons in public/ stay at the root.
export const CUSTOM_ICON_PREFIX = "custom-";
export const MAX_ICON_BYTES = 512 * 1024;
export const INTERNET_UPLINK_LABEL = "Internet (WAN)";

export type MonitorState = "up" | "down" | "pending" | "maintenance";
export type MonitorStatus = { state: MonitorState; monitor: string };
export type UptimeKumaSettings = { enabled: boolean; url: string; slug: string };
export type MonitoringSettings = { uptimeKuma: UptimeKumaSettings };

// Pasting a public status page URL into the base URL field also reveals the
// slug, since the app reads /api/status-page/<slug> from the base origin.
export function parseUptimeKumaStatusPageUrl(value: string) {
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:")
      return undefined;
    if (parsed.username || parsed.password) return undefined;
    const match = parsed.pathname.match(/^(.*)\/status\/([^/]+)\/?$/);
    if (!match) return undefined;
    const slug = decodeURIComponent(match[2]);
    if (!/^[\w-]+$/.test(slug)) return undefined;
    const prefix = match[1].replace(/\/+$/, "");
    return { url: `${parsed.origin}${prefix}`, slug };
  } catch {
    return undefined;
  }
}

export function iconUrl(icon: string) {
  return icon.startsWith(CUSTOM_ICON_PREFIX) ? `/icons/${icon}` : `/${icon}`;
}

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
  "cloud",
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
  cloud: "Cloud",
  iot: "IoT device",
  printer: "Printer",
  other: "Device",
};

export function machineKindLabel(kind: MachineKind) {
  return MACHINE_KIND_LABELS[kind] ?? "Device";
}

export const NETWORK_LINK_KINDS = [
  "lan",
  "eth",
  "wifi",
  "tailscale",
  "wireguard",
  "tunnel",
] as const;

export type NetworkLinkKind = (typeof NETWORK_LINK_KINDS)[number];

export const NETWORK_LINK_LABELS: Record<NetworkLinkKind, string> = {
  lan: "LAN",
  eth: "Eth",
  wifi: "Wi-Fi",
  tailscale: "Tailscale",
  wireguard: "WireGuard",
  tunnel: "Tunnel",
};

export const NETWORK_KINDS = [
  "generic",
  "router",
  "tailscale",
  "wireguard",
  "warp",
  "vpn",
] as const;

export type NetworkKind = (typeof NETWORK_KINDS)[number];

export const NETWORK_KIND_LABELS: Record<NetworkKind, string> = {
  generic: "Generic",
  router: "Local router",
  tailscale: "Tailscale",
  wireguard: "WireGuard",
  warp: "WARP",
  vpn: "VPN",
};

export function networkKindLabel(kind: NetworkKind) {
  return NETWORK_KIND_LABELS[kind] ?? NETWORK_KIND_LABELS.generic;
}

export type MapPosition = {
  x: number;
  y: number;
};

export type ClientLocation = { origin: string; hostname: string };

export type Network = {
  id: number;
  name: string;
  kind: NetworkKind;
  description?: string;
  mapPosition?: MapPosition;
};

export type Machine = {
  id: number;
  name: string;
  kind: MachineKind;
  description?: string;
  host?: string;
  // Older configs omit this flag; machines default to hostable.
  hostable?: boolean;
  networkIds: number[];
  uplinkId?: number;
  link: NetworkLinkKind;
  mapPosition?: MapPosition;
};

export function machineHostable(machine: { hostable?: boolean }) {
  return machine.hostable !== false;
}

export type CatalogEntry = {
  id: number;
  title: string;
  description?: string;
  category?: string;
  tags?: string[];
  machineId?: number;
  icon: string;
  port?: number;
  localUrl?: string;
  externalUrl?: string;
  sourceUrl?: string;
  docsUrl?: string;
  visibility: "private" | "public" | "summary";
  enabled: boolean;
  monitorStatus?: MonitorStatus;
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
  };
  categories: string[];
  monitoring: MonitoringSettings;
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

// Apply the same visibility and field allowlist the server uses for dashboard
// responses. Signed-in admins receive full entries; anonymous LAN/Tailscale
// viewers see non-private entries and local links, including local-only
// services; remote viewers lose local-only entries and local links. The client
// reuses this for the signed-in LAN version preview.
export function filterDashboardEntries(
  entries: CatalogEntry[],
  viewer: { admin: boolean; viewerOnLocalNetwork: boolean },
): CatalogEntry[] {
  const localOnly = (entry: CatalogEntry) =>
    Boolean(entry.localUrl) && !entry.externalUrl;
  return entries
    .filter(
      (entry) =>
        entry.enabled &&
        (viewer.admin ||
          (entry.visibility !== "private" &&
            !(localOnly(entry) && !viewer.viewerOnLocalNetwork))),
    )
    .map((entry) => {
      if (viewer.admin) return entry;
      // Public fields are explicitly allowlisted, including summaries with no URLs.
      // LAN/Tailscale viewers additionally get the local address of public
      // entries, so their "Open locally" button has somewhere to go. Keep any
      // monitor status already attached by the server for the client preview.
      return {
        id: entry.id,
        title: entry.title,
        description: entry.description,
        icon: entry.icon,
        category: entry.category,
        tags: entry.tags,
        machineId: entry.machineId,
        visibility: entry.visibility,
        enabled: true,
        ...(entry.monitorStatus ? { monitorStatus: entry.monitorStatus } : {}),
        ...(entry.visibility === "public"
          ? {
              externalUrl: entry.externalUrl,
              sourceUrl: entry.sourceUrl,
              docsUrl: entry.docsUrl,
              ...(viewer.viewerOnLocalNetwork && entry.localUrl
                ? { localUrl: entry.localUrl }
                : {}),
            }
          : {}),
      };
    });
}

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
