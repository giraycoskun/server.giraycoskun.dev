import { useCallback, useEffect, useState } from "react";
import type { DashboardData, DashboardConfig, CatalogEntry } from "./catalog.ts";

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}

export async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method, credentials: "same-origin", cache: "no-store",
    ...(body !== undefined ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  let data: { error?: string } = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: `Unexpected response from the server (${response.status}).` };
  }
  if (!response.ok) throw new ApiError(data.error ?? `Request failed (${response.status}).`, response.status);
  return data as T;
}

export function useDashboard() {
  const [data, setData] = useState<DashboardData>();
  const [error, setError] = useState("");
  const load = useCallback(() => api<DashboardData>("/dashboard")
    .then((next) => { setData(next); setError(""); })
    .catch(() => { setData(undefined); setError("Dashboard unavailable. Check that the API is running, then retry."); }), []);
  useEffect(() => {
    void load();
    const refresh = () => { if (document.visibilityState === "visible") void load(); };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => { window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", refresh); };
  }, [load]);
  useEffect(() => {
    if (!data) return;
    document.title = data.config.settings.title;
    document.querySelector<HTMLLinkElement>('link[rel="icon"]')!.href = `/${data.config.settings.favicon}`;
  }, [data]);
  return { data, error, reload: load };
}

export function getAppData(config?: DashboardConfig) {
  const localHost = config?.settings.privateHost || window.location.hostname;
  const resolveEntry = (entry: CatalogEntry): CatalogEntry => {
    if (!entry.localUrl) return entry;
    const localUrl = entry.localUrl.startsWith("/")
      ? new URL(entry.localUrl, window.location.origin).href
      : entry.localUrl.replaceAll("{host}", localHost);
    return { ...entry, localUrl };
  };
  const services = config?.services.map(resolveEntry) ?? [];
  return {
    remoteServices: services.filter((service) => service.externalUrl),
    localServices: services.filter((service) => !service.externalUrl),
    projects: config?.projects.map(resolveEntry) ?? [],
  };
}

export type { CatalogEntry };
