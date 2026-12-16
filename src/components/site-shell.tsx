import type { ReactNode } from "react";
import { Link } from "react-router-dom";

export function SiteShell({
  children,
  owner,
}: {
  children: ReactNode;
  owner?: string;
}) {
  return (
    <div className="relative min-h-screen w-full overflow-x-hidden bg-slate-950 text-white">
      <div aria-hidden="true" className="pointer-events-none fixed inset-0">
        <div className="absolute -top-48 left-1/2 h-[36rem] w-[36rem] -translate-x-1/2 rounded-full bg-indigo-600/20 blur-[140px]" />
        <div className="absolute -left-48 top-1/3 h-96 w-96 rounded-full bg-sky-500/10 blur-[120px]" />
        <div className="absolute -right-32 bottom-0 h-96 w-96 rounded-full bg-fuchsia-600/10 blur-[140px]" />
        <div className="absolute inset-0 opacity-[0.12] [background-image:radial-gradient(rgba(255,255,255,0.4)_1px,transparent_1px)] [background-size:32px_32px]" />
      </div>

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
        <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-2 px-6 text-sm text-gray-400 md:flex-row">
          <p>© {new Date().getFullYear()} {owner || "localhost"}. All rights reserved.</p>
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-gray-500">
            LAN map // home sector
          </p>
        </div>
      </footer>
    </div>
  );
}
