import { z } from "zod";

const text = (max: number) => z.string().trim().max(max);
const icon = text(100).regex(/^[\w-]+\.(svg|png)$/);
const url = text(2048).refine((value) => {
  if (!value) return true;
  if (/[\s\\]/.test(value)) return false;
  if (value.startsWith("/") && !value.startsWith("//")) return true;
  try {
    const parsed = new URL(value.replaceAll("{host}", "example.com"));
    return ["http:", "https:"].includes(parsed.protocol) && !parsed.username && !parsed.password;
  } catch { return false; }
}, "Use an HTTP(S) URL or a path beginning with one slash; no credentials.");
const hostname = text(253).refine((value) => {
  if (!value) return true;
  try {
    const parsed = new URL(`http://${value}`);
    return !/[\s/@?#\\]/.test(value) && parsed.host === value.toLowerCase() && !parsed.port && parsed.pathname === "/";
  } catch { return false; }
}, "Use a hostname or IP without a scheme, port, or path.");

export const entrySchema = z.object({
  id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  title: text(120).min(1),
  description: text(1000).optional(),
  category: text(40).optional(),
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
    privateHost: hostname,
    showNetwork: z.boolean(),
    checkReachability: z.boolean(),
  }).strict(),
  // Service categories for the dashboard tabs. "Other" is implicit and
  // catches entries without an assigned category.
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
  services: entries,
  projects: entries,
  links: z.array(z.object({
    name: text(80).min(1),
    url: url.refine(Boolean, "A link URL is required.").refine((value) => !value.includes("{host}")),
    icon: z.enum(["github", "linkedin", "file", "link"]),
  }).strict()).max(20),
}).strict();

export const exportSchema = z.object({ schemaVersion: z.literal(1), config: configSchema }).strict();
export type CatalogEntry = z.infer<typeof entrySchema>;
export type DashboardConfig = z.infer<typeof configSchema>;
export type ConfigRecord = { instanceId: string; revision: number; config: DashboardConfig };
export type DashboardData = ConfigRecord & { authenticated: boolean };

export const DEFAULT_CATEGORIES = ["Media", "Network", "Home", "Development", "Productivity"];

// Stored configs predating the categories field are read without schema
// validation, so fall back to the initial set at the edges.
export function configCategories(config: DashboardConfig): string[] {
  return Array.isArray(config.categories) ? config.categories : [...DEFAULT_CATEGORIES];
}

export function emptyConfig(name = "Server"): DashboardConfig {
  return configSchema.parse({
    settings: { name, title: name, description: "", owner: "", logo: "server.svg", favicon: "server.svg", privateHost: "", showNetwork: false, checkReachability: false },
    services: [], projects: [], links: [],
  });
}
