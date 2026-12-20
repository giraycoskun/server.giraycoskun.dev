import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { APP_VERSION } from "../version.ts";

export function SiteShell({
  children,
  owner,
}: {
  children: ReactNode;
  owner?: string;
}) {
  return (
    <div className="relative min-h-screen w-full overflow-x-hidden bg-slate-950 text-white">
      <div aria-hidden="true" className="dashboard-background pointer-events-none fixed inset-0" />

      <div className="relative mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-12 lg:px-8">
        <nav className="flex flex-wrap items-center justify-between gap-3 font-mono text-[10px] uppercase tracking-[0.18em]">
          <Link
            to="/"
            className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-4 py-2 text-white/60 transition hover:bg-white/10 hover:text-white"
          >
            ← Network map
          </Link>
          <div className="flex items-center gap-2">
            <Link
              to="/catalog"
              className="rounded-full border border-white/10 px-4 py-2 text-white/45 transition hover:bg-white/10 hover:text-white"
            >
              All services & projects
            </Link>
            <Link
              to="/admin"
              className="rounded-full border border-white/10 px-4 py-2 text-white/35 transition hover:bg-white/10 hover:text-white"
            >
              Admin
            </Link>
          </div>
        </nav>
        {children}
      </div>

      <footer className="relative mt-16 border-t border-white/10 bg-gray-950/55 py-6 backdrop-blur-xl">
        <div className="mx-auto grid max-w-7xl grid-cols-1 items-center justify-items-center gap-2 px-6 text-sm text-gray-400 md:grid-cols-[1fr_auto_1fr]">
          <p className="text-center md:justify-self-start md:text-left">
            © {new Date().getFullYear()} {owner || "localhost"}. All rights reserved.
          </p>
          <p className="font-mono text-xs text-gray-500">{APP_VERSION}</p>
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-gray-500 md:justify-self-end">
            LAN map // home sector
          </p>
        </div>
      </footer>
    </div>
  );
}
