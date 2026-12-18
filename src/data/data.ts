import { useCallback, useEffect, useState } from "react";
import { configMachines, configNetworks, iconUrl } from "./catalog-shared.ts";
import type {
  ClientLocation,
  DashboardData,
  DashboardConfig,
  CatalogEntry,
} from "./catalog-shared.ts";

type EmbeddedDashboard = {
  data: DashboardData;
  location: ClientLocation;
  year?: number;
};

function readEmbeddedDashboard(): EmbeddedDashboard | undefined {
  if (typeof document === "undefined") return undefined;
  const script = document.getElementById("__SSR_DATA__");
  if (!script?.textContent) return undefined;
  try {
    return JSON.parse(script.textContent) as EmbeddedDashboard;
  } catch {
    return undefined;
  }
}

// Server-rendered landings embed the viewer's dashboard data so hydration can
// render the same markup without an immediate API request. The element is
// removed after mount so a later SPA navigation back to "/" fetches fresh data.
export function useEmbeddedDashboard() {
  const [embedded] = useState(readEmbeddedDashboard);
  useEffect(() => {
    document.getElementById("__SSR_DATA__")?.remove();
  }, []);
  return embedded;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}

async function parseResponse<T>(response: Promise<Response>): Promise<T> {
  const resolved = await response;
  const text = await resolved.text();
  let data: { error?: string } = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: `Unexpected response from the server (${resolved.status}).` };
  }
  if (!resolved.ok) throw new ApiError(data.error ?? `Request failed (${resolved.status}).`, resolved.status);
  return data as T;
}

export async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  return parseResponse<T>(fetch(`/api${path}`, {
    method, credentials: "same-origin",
    ...(body !== undefined ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  }));
}

declare global {
  interface Window {
    __dashboardRequest?: Promise<Response>;
  }
}

const dashboardEventChannel = "dashboard-events";

// Saves in the admin board broadcast to any open dashboard tab so the map
// reflects added, removed, or re-linked machines without a manual reload.
export function notifyDashboardUpdated() {
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(dashboardEventChannel);
  channel.postMessage({ type: "dashboard-updated" });
  channel.close();
}

let dashboardRequest: Promise<DashboardData> | undefined;

function requestDashboard(): Promise<DashboardData> {
  // index.html starts this fetch while the document parses, ahead of the
  // module graph; consume its promise exactly once.
  const pending = window.__dashboardRequest;
  window.__dashboardRequest = undefined;
  return parseResponse<DashboardData>(pending ?? fetch("/api/dashboard", { credentials: "same-origin" }));
}

export function useDashboard(initialData?: DashboardData) {
  const [data, setData] = useState<DashboardData | undefined>(initialData);
  const [error, setError] = useState("");
  const seeded = initialData !== undefined;
  const load = useCallback(() => {
    // Concurrent callers share one request; once it settles, later reloads
    // (focus, retry) fetch fresh data again.
    dashboardRequest ??= requestDashboard();
    const request = dashboardRequest;
    return request
      .then((next) => { setData(next); setError(""); })
      .catch(() => { setData(undefined); setError("Dashboard unavailable. Check that the API is running, then retry."); })
      .finally(() => { if (dashboardRequest === request) dashboardRequest = undefined; });
  }, []);
  useEffect(() => {
    if (!seeded) void load();
    const refresh = () => { if (document.visibilityState === "visible") void load(); };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    let channel: BroadcastChannel | undefined;
    if (typeof BroadcastChannel !== "undefined") {
      channel = new BroadcastChannel(dashboardEventChannel);
      channel.addEventListener("message", refresh);
    }
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
      channel?.close();
    };
  }, [load, seeded]);
  useEffect(() => {
    if (!data) return;
    document.title = data.config.settings.title;
    document.querySelector<HTMLLinkElement>('link[rel="icon"]')!.href = iconUrl(data.config.settings.favicon);
  }, [data]);
  return { data, error, reload: load };
}

function usableHost(value: string | undefined) {
  const candidate = value?.trim();
  if (!candidate || /[\s\\/?#@]/.test(candidate)) return undefined;
  try {
    const parsed = new URL(`http://${candidate}`);
    return parsed.host === candidate.toLowerCase() &&
      !parsed.port &&
      parsed.pathname === "/"
      ? candidate
      : undefined;
  } catch {
    return undefined;
  }
}

export function getAppData(config?: DashboardConfig, location?: ClientLocation) {
  const machines = config ? configMachines(config) : [];
  const clientLocation = location ?? window.location;
  const resolveEntry = (entry: CatalogEntry): CatalogEntry => {
    if (!entry.localUrl) return entry;
    const machineHost =
      entry.machineId !== undefined
        ? machines.find((item) => item.id === entry.machineId)?.host
        : undefined;
    const localHost = usableHost(machineHost) || clientLocation.hostname;
    const localUrl = entry.localUrl.startsWith("/")
      ? new URL(entry.localUrl, clientLocation.origin).href
      : entry.localUrl.replaceAll("{host}", localHost);
    return { ...entry, localUrl };
  };
  const services = config?.services.map(resolveEntry) ?? [];
  return {
    machines,
    networks: config ? configNetworks(config) : [],
    remoteServices: services.filter((service) => service.externalUrl),
    localServices: services.filter((service) => !service.externalUrl),
    projects: config?.projects.map(resolveEntry) ?? [],
  };
}

export type { CatalogEntry };
