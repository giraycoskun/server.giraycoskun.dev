import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import type {
  CatalogEntry,
  MonitorState,
  MonitorStatus,
  UptimeKumaSettings,
} from "../data/catalog-shared.ts";

export type UptimeKumaMonitor = {
  id: number;
  name: string;
  url?: string;
  state: MonitorState;
};

const CACHE_TTL_MS = 30_000;
const MAX_BADGE_AGE_MS = 60_000;
const FAILURE_TTL_MS = 5_000;
const REQUEST_TIMEOUT_MS = 4_000;

const statusPageSchema = z.object({
  publicGroupList: z
    .array(
      z.object({
        monitorList: z
          .array(
            z.object({
              id: z.number().int(),
              name: z.string(),
              url: z.string().nullish(),
            }),
          )
          .default([]),
      }),
    )
    .default([]),
});

const heartbeatSchema = z.object({
  heartbeatList: z.record(
    z.string(),
    z.array(
      z.object({
        status: z.number().int(),
        time: z.string().optional(),
      }),
    ),
  ),
});

const STATE_BY_STATUS: Record<number, MonitorState> = {
  0: "down",
  1: "up",
  2: "pending",
  3: "maintenance",
};

type CacheEntry = {
  expiresAt: number;
  staleUntil: number;
  monitors: UptimeKumaMonitor[];
};

const cache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<UptimeKumaMonitor[]>>();

async function loadMonitors(
  settings: UptimeKumaSettings,
): Promise<UptimeKumaMonitor[]> {
  const base = settings.url.replace(/\/+$/, "");
  const slug = encodeURIComponent(settings.slug);
  const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const [statusResponse, heartbeatResponse] = await Promise.all([
    fetch(`${base}/api/status-page/${slug}`, { signal }),
    fetch(`${base}/api/status-page/heartbeat/${slug}`, { signal }),
  ]);
  if (!statusResponse.ok || !heartbeatResponse.ok)
    throw new Error("Uptime Kuma status page request failed.");
  const page = statusPageSchema.parse(await statusResponse.json());
  const heartbeat = heartbeatSchema.parse(await heartbeatResponse.json());
  return page.publicGroupList.flatMap((group) =>
    group.monitorList.map((monitor) => {
      const beats = heartbeat.heartbeatList[String(monitor.id)] ?? [];
      const latest = beats.reduce<{ status: number; time?: string } | undefined>(
        (current, beat) =>
          !current || (beat.time ?? "") >= (current.time ?? "") ? beat : current,
        undefined,
      );
      return {
        id: monitor.id,
        name: monitor.name,
        url: monitor.url ?? undefined,
        state:
          latest === undefined
            ? "pending"
            : (STATE_BY_STATUS[latest.status] ?? "pending"),
      };
    }),
  );
}

export async function getUptimeKumaMonitors(
  settings: UptimeKumaSettings,
  consumer: "dashboard" | "admin",
): Promise<UptimeKumaMonitor[]> {
  if (!settings.enabled || !settings.url.trim() || !settings.slug.trim())
    return [];
  const key = `${settings.url}\n${settings.slug}`;
  const cached = cache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.monitors;
  let pending = inFlight.get(key);
  if (!pending) {
    pending = loadMonitors(settings)
      .then((monitors) => {
        const now = Date.now();
        cache.set(key, {
          expiresAt: now + CACHE_TTL_MS,
          staleUntil: now + MAX_BADGE_AGE_MS,
          monitors,
        });
        return monitors;
      })
      .catch(() => {
        cache.set(key, {
          expiresAt: Date.now() + FAILURE_TTL_MS,
          staleUntil: 0,
          monitors: [],
        });
        return [];
      })
      .finally(() => {
        inFlight.delete(key);
      });
    inFlight.set(key, pending);
  }
  if (consumer === "admin") return pending;
  // Refresh on demand without blocking visitors or polling an idle dashboard.
  if (cached && cached.staleUntil > Date.now()) return cached.monitors;
  return Promise.race([pending, delay(200, [], { ref: false })]);
}

function normalizedMonitorUrl(value: string | undefined) {
  if (!value || value.includes("{host}")) return undefined;
  try {
    const parsed = new URL(value);
    parsed.hash = "";
    return parsed.href.replace(/\/+$/, "");
  } catch {
    return undefined;
  }
}

export function attachMonitorStatuses(
  entries: CatalogEntry[],
  monitors: UptimeKumaMonitor[],
): CatalogEntry[] {
  if (!monitors.length) return entries;
  const byUrl = new Map<string, UptimeKumaMonitor>();
  const byName = new Map<string, UptimeKumaMonitor>();
  for (const monitor of monitors) {
    const url = normalizedMonitorUrl(monitor.url);
    if (url) byUrl.set(url, monitor);
    const name = monitor.name.trim().toLowerCase();
    if (name) byName.set(name, monitor);
  }
  return entries.map((entry) => {
    const externalUrl = normalizedMonitorUrl(entry.externalUrl);
    const localUrl = normalizedMonitorUrl(entry.localUrl);
    const matched =
      (externalUrl ? byUrl.get(externalUrl) : undefined) ??
      (localUrl ? byUrl.get(localUrl) : undefined) ??
      byName.get(entry.title.trim().toLowerCase());
    if (!matched) return entry;
    const monitorStatus: MonitorStatus = {
      state: matched.state,
      monitor: matched.name,
    };
    return { ...entry, monitorStatus };
  });
}
