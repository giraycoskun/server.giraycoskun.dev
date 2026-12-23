import { z } from "zod";
import {
  DEFAULT_CATEGORIES,
  MACHINE_KINDS,
  NETWORK_KINDS,
  NETWORK_LINK_KINDS,
} from "./catalog-shared.ts";
import type { DashboardConfig } from "./catalog-shared.ts";

export {
  CUSTOM_ICON_PREFIX,
  DEFAULT_CATEGORIES,
  MAX_ICON_BYTES,
  MACHINE_KIND_LABELS,
  MACHINE_KINDS,
  NETWORK_KIND_LABELS,
  NETWORK_KINDS,
  NETWORK_LINK_KINDS,
  NETWORK_LINK_LABELS,
  configCategories,
  configMachines,
  configNetworks,
  machineHostable,
  machineKindLabel,
  networkKindLabel,
} from "./catalog-shared.ts";
export type {
  CatalogEntry,
  ConfigRecord,
  DashboardConfig,
  DashboardData,
  Machine,
  MachineKind,
  MapPosition,
  Network,
  NetworkKind,
  NetworkLinkKind,
} from "./catalog-shared.ts";

const text = (max: number) => z.string().trim().max(max);
const icon = text(100).regex(/^[\w-]+\.(svg|png)$/);
const mapPosition = z
  .object({
    x: z.number().min(0).max(100),
    y: z.number().min(0).max(100),
  })
  .strict();
const url = text(2048).refine((value) => {
  if (!value) return true;
  if (/[\s\\]/.test(value)) return false;
  if (value.startsWith("/") && !value.startsWith("//")) return true;
  try {
    const parsed = new URL(value.replaceAll("{host}", "example.com"));
    return ["http:", "https:"].includes(parsed.protocol) && !parsed.username && !parsed.password;
  } catch { return false; }
}, "Use an HTTP(S) URL or a path beginning with one slash; no credentials.");
const monitorUrl = text(2048).refine((value) => {
  if (!value) return true;
  if (/[\s\\]/.test(value) || value.includes("{host}")) return false;
  try {
    const parsed = new URL(value);
    return ["http:", "https:"].includes(parsed.protocol) && !parsed.username && !parsed.password;
  } catch { return false; }
}, "Use an HTTP(S) URL without credentials or {host}.");
const uptimeKumaSchema = z
  .object({
    enabled: z.boolean(),
    url: monitorUrl,
    slug: text(80).regex(/^[\w-]*$/, "Use letters, numbers, hyphens, or underscores."),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (!value.enabled) return;
    if (!value.url)
      ctx.addIssue({
        code: "custom",
        path: ["url"],
        message: "Enter the Uptime Kuma URL to enable monitoring.",
      });
    if (!value.slug)
      ctx.addIssue({
        code: "custom",
        path: ["slug"],
        message: "Enter the status page slug to enable monitoring.",
      });
  });
const monitoringSchema = z
  .object({
    uptimeKuma: uptimeKumaSchema.default({ enabled: false, url: "", slug: "default" }),
  })
  .strict()
  .default({ uptimeKuma: { enabled: false, url: "", slug: "default" } });
export const networkSchema = z.object({
  id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  name: text(80).min(1),
  kind: z.enum(NETWORK_KINDS).default("generic"),
  description: text(300).optional(),
  mapPosition: mapPosition.optional(),
}).strict();

export const machineSchema = z.object({
  id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  name: text(80).min(1),
  kind: z.enum(MACHINE_KINDS).default("server"),
  description: text(300).optional(),
  // Hostable machines show their hosted count on the map and hosted lists on
  // hover. Configs saved before this flag existed default to hostable.
  hostable: z.boolean().optional(),
  // Published with the topology map for every visitor.
  host: text(253).optional(),
  // Machines assigned to the same network are drawn inside one dashed square
  // on the topology map. A machine may belong to several networks.
  networkIds: z
    .array(z.number().int().positive().max(Number.MAX_SAFE_INTEGER))
    .max(30)
    .refine(
      (ids) => new Set(ids).size === ids.length,
      "Network assignments must be unique.",
    )
    .default([]),
  // Uplink is Internet (WAN) when omitted, or another machine to model
  // an intermediate gateway / tunnel hop.
  uplinkId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
  link: z.enum(NETWORK_LINK_KINDS).default("lan"),
  mapPosition: mapPosition.optional(),
}).strict();

export const entrySchema = z.object({
  id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  title: text(120).min(1),
  description: text(1000).optional(),
  category: text(40).optional(),
  tags: z
    .array(text(24).min(1))
    .max(12)
    .refine(
      (items) => new Set(items.map((item) => item.toLowerCase())).size === items.length,
      "Tags must be unique.",
    )
    .optional(),
  machineId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
  icon,
  port: z.number().int().min(1).max(65535).optional(),
  localUrl: url.optional(),
  externalUrl: url.refine((value) => !value.includes("{host}"), "Only local URLs support {host}.").optional(),
  sourceUrl: url.refine((value) => !value.includes("{host}"), "Only local URLs support {host}.").optional(),
  docsUrl: url.refine((value) => !value.includes("{host}"), "Only local URLs support {host}.").optional(),
  visibility: z.enum(["private", "public", "summary"]).default("private"),
  enabled: z.boolean().default(true),
}).strict();

const entries = z.array(entrySchema).max(500).refine(
  (items) => new Set(items.map((item) => item.id)).size === items.length,
  "Entry IDs must be unique within services or projects.",
);

export const configSchema = z.object({
  settings: z.object({
    name: text(80).min(1),
    description: text(1000),
    owner: text(120),
    email: text(120).refine(
      (value) => !value || z.email().safeParse(value).success,
      "Enter a valid email address or leave it blank.",
    ).optional(),
    title: text(120).min(1),
    logo: icon,
    favicon: icon,
  }).strict(),
  // Deployment labels offered when editing services. They are shown on
  // service cards; "Other" is implicit for services without a label.
  categories: z.array(text(40).min(1))
    .max(24)
    .refine(
      (items) => new Set(items.map((item) => item.toLowerCase())).size === items.length,
      "Categories must be unique.",
    )
    .refine(
      (items) => !items.some((item) => item.toLowerCase() === "other"),
      '"Other" is implicit and cannot be defined.',
    )
    .default(["Media", "Network", "Home", "Development", "Productivity"]),
  monitoring: monitoringSchema,
  machines: z.array(machineSchema).max(60).default([]),
  networks: z.array(networkSchema).max(30).default([]),
  services: entries,
  projects: entries,
  links: z.array(z.object({
    name: text(80).min(1),
    url: url.refine(Boolean, "A link URL is required.").refine((value) => !value.includes("{host}")),
    icon: z.enum(["github", "linkedin", "file", "link"]),
  }).strict()).max(20),
}).strict().superRefine((config, ctx) => {
  const networkIds = new Set<number>();
  for (const [index, network] of config.networks.entries()) {
    if (networkIds.has(network.id))
      ctx.addIssue({
        code: "custom",
        path: ["networks", index, "id"],
        message: "Network IDs must be unique.",
      });
    networkIds.add(network.id);
  }
  const ids = new Set<number>();
  for (const [index, machine] of config.machines.entries()) {
    if (ids.has(machine.id))
      ctx.addIssue({
        code: "custom",
        path: ["machines", index, "id"],
        message: "Machine IDs must be unique.",
      });
    ids.add(machine.id);
    if (machine.networkIds.some((id) => !networkIds.has(id)))
      ctx.addIssue({
        code: "custom",
        path: ["machines", index, "networkIds"],
        message: "Select existing networks.",
      });
    if (machine.uplinkId !== undefined) {
      if (machine.uplinkId === machine.id)
        ctx.addIssue({
          code: "custom",
          path: ["machines", index, "uplinkId"],
          message: "A machine cannot use itself as an uplink.",
        });
      else if (!config.machines.some((item) => item.id === machine.uplinkId))
        ctx.addIssue({
          code: "custom",
          path: ["machines", index, "uplinkId"],
          message: "Select an existing uplink machine.",
        });
    }
  }
  // Follow every uplink chain and reject loops.
  const byId = new Map(config.machines.map((machine) => [machine.id, machine]));
  for (const [index, machine] of config.machines.entries()) {
    const seen = new Set<number>();
    let current = machine;
    while (current.uplinkId !== undefined && current.uplinkId !== current.id) {
      if (seen.has(current.id)) {
        ctx.addIssue({
          code: "custom",
          path: ["machines", index, "uplinkId"],
          message: "Machine uplinks cannot form a loop.",
        });
        break;
      }
      seen.add(current.id);
      const next = byId.get(current.uplinkId);
      if (!next) break;
      current = next;
    }
  }
  for (const [kind, entries] of [
    ["services", config.services],
    ["projects", config.projects],
  ] as const) {
    for (const [index, entry] of entries.entries()) {
      if (entry.machineId !== undefined && !ids.has(entry.machineId))
        ctx.addIssue({
          code: "custom",
          path: [kind, index, "machineId"],
          message: "Select a machine that exists.",
        });
    }
  }
});

export const exportSchema = z.object({ schemaVersion: z.literal(1), config: configSchema }).strict();
// Configs that still carry the original generic category defaults predate
// the deployment-label model; expose the new deployment defaults in place.
const LEGACY_DEFAULT_CATEGORIES = [
  "Media",
  "Network",
  "Home",
  "Development",
  "Productivity",
];

export function migrateCategories(config: DashboardConfig): DashboardConfig {
  const categories = config.categories;
  if (
    Array.isArray(categories) &&
    categories.length === LEGACY_DEFAULT_CATEGORIES.length &&
    categories.every((item, index) => item === LEGACY_DEFAULT_CATEGORIES[index])
  ) {
    return { ...config, categories: [...DEFAULT_CATEGORIES] };
  }
  return config;
}

// The private hostname, network-address readout, and browser reachability
// checks were removed; drop their stored settings so older configs still pass
// the strict settings schema when saved.
export function migrateSettings(config: DashboardConfig): DashboardConfig {
  const settings = config.settings as unknown;
  if (!settings || typeof settings !== "object") return config;
  const removed = ["showNetwork", "checkReachability", "privateHost"];
  if (!removed.some((key) => key in settings)) return config;
  const next = { ...(settings as Record<string, unknown>) };
  for (const key of removed) delete next[key];
  return { ...config, settings: next as unknown as DashboardConfig["settings"] };
}

// Configs saved before Uptime Kuma monitoring existed get disabled defaults.
export function migrateMonitoring(config: DashboardConfig): DashboardConfig {
  if (config.monitoring?.uptimeKuma) return config;
  return {
    ...config,
    monitoring: {
      uptimeKuma: { enabled: false, url: "", slug: "default" },
    },
  };
}

// Earlier builds stored one networkId per machine; promote it to the
// multi-network list.
export function migrateNetworks(config: DashboardConfig): DashboardConfig {
  const machines = config.machines;
  if (!Array.isArray(machines)) return config;
  let changed = false;
  const next = machines.map((machine) => {
    if (!machine || typeof machine !== "object") return machine;
    const record = machine as unknown as Record<string, unknown>;
    const legacy = record.networkId;
    const current = record.networkIds;
    if (legacy === undefined && Array.isArray(current)) return machine;
    changed = true;
    const rest = { ...record };
    delete rest.networkId;
    const ids = Array.isArray(current)
      ? current.filter((id): id is number => typeof id === "number")
      : typeof legacy === "number"
        ? [legacy]
        : [];
    return { ...rest, networkIds: [...new Set(ids)] };
  });
  return changed
    ? { ...config, machines: next as DashboardConfig["machines"] }
    : config;
}

export function emptyConfig(name = "localhost"): DashboardConfig {
  return configSchema.parse({
    settings: { name, title: name, description: "", owner: "", logo: "server.svg", favicon: "server.svg" },
    monitoring: { uptimeKuma: { enabled: false, url: "", slug: "default" } },
    machines: [], services: [], projects: [], links: [],
  });
}
