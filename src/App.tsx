import { Github, Linkedin, FileText, ExternalLink, BookOpen, LogIn, Settings } from "lucide-react";
import { getAppData, useDashboard } from "./data/data.ts";
import { configCategories } from "./data/catalog.ts";
import type { CatalogEntry } from "./data/data.ts";
import { AccessLinks, CatalogIcon } from "./components/access-links.tsx";
import { useState, useEffect, useMemo, lazy, Suspense } from "react";
import {
  checkMultipleUrls,
  getStatusLabel,
  getStatusColorClasses,
} from "./util/check.tsx";
import {
  BrowserRouter as Router,
  Routes,
  Route,
  Link,
  useLocation,
} from "react-router-dom";
// Only the home page is part of the initial module graph; other routes load
// on demand so they stay out of the first visit's module waterfall.
const BashCommandsPage = lazy(() => import("./pages/commands.tsx"));
const PortMappingPage = lazy(() => import("./pages/ports.tsx"));
const NotFound = lazy(() => import("./pages/404.tsx"));
const AdminPage = lazy(() => import("./pages/admin.tsx"));

function GithubBrandIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 .5C5.65.5.75 5.4.75 11.75c0 4.85 3.15 8.95 7.52 10.4.55.1.75-.24.75-.53 0-.26-.01-1.14-.02-2.07-3.06.67-3.71-1.48-3.71-1.48-.5-1.27-1.22-1.61-1.22-1.61-.99-.68.07-.67.07-.67 1.09.08 1.66 1.12 1.66 1.12.98 1.68 2.57 1.2 3.2.92.1-.72.38-1.2.69-1.48-2.44-.28-5-1.22-5-5.43 0-1.2.43-2.18 1.12-2.95-.11-.28-.49-1.4.11-2.92 0 0 .92-.29 3.02 1.12.88-.24 1.82-.37 2.75-.37.93 0 1.87.13 2.75.37 2.1-1.41 3.02-1.12 3.02-1.12.6 1.52.22 2.64.11 2.92.7.77 1.12 1.75 1.12 2.95 0 4.22-2.56 5.15-5 5.43.39.34.74 1.01.74 2.04 0 1.48-.01 2.67-.01 3.03 0 .29.2.64.76.53C19.1 20.7 22.25 16.6 22.25 11.75 22.25 5.4 17.35.5 12 .5z" />
    </svg>
  );
}

function LinkedinBrandIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M4.98 3.5C3.88 3.5 3 4.38 3 5.48c0 1.1.88 1.98 1.98 1.98h.02C6.08 7.46 7 6.58 7 5.48 7 4.38 6.08 3.5 4.98 3.5zM3.5 8.99h3v11.01h-3V8.99zM9.49 8.99h2.88v1.5h.04c.4-.76 1.38-1.56 2.84-1.56 3.04 0 3.6 2 3.6 4.6v6.47h-3v-5.73c0-1.37-.02-3.13-1.91-3.13-1.91 0-2.2 1.5-2.2 3.03v5.83h-3V8.99z" />
    </svg>
  );
}

function MailBrandIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M24 5.457v13.909c0 .904-.732 1.636-1.636 1.636h-3.819V11.73L12 16.64l-6.545-4.91v9.273H1.636A1.636 1.636 0 0 1 0 19.366V5.457c0-2.023 2.309-3.178 3.927-1.964L5.455 4.64 12 9.548l6.545-4.91 1.528-1.145C21.69 2.28 24 3.434 24 5.457z" />
    </svg>
  );
}

function DashboardSection({
  title,
  kind,
  entries,
  urlStatuses,
}: {
  title: string;
  kind: "project" | "service";
  entries: CatalogEntry[];
  urlStatuses?: Map<string, boolean>;
}) {
  return (
    <section>
      <div className="my-10 flex items-center justify-center">
        <div className="h-px bg-white/10 flex-1" />
        <h2 className="px-4 text-sm text-white/70 uppercase tracking-wider">{title}</h2>
        <div className="h-px bg-white/10 flex-1" />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8 animate-fade-in-up">
        {entries.map((entry) => {
          const primaryUrl = entry.localUrl ?? entry.externalUrl;
          const showStatus = urlStatuses && primaryUrl;
          const status = primaryUrl ? urlStatuses?.get(primaryUrl) : undefined;
          const colors = getStatusColorClasses(status);

          return (
            <article
              key={entry.id}
              className="flex min-w-0 flex-col rounded-2xl border border-white/10 bg-black/35 p-5 backdrop-blur-sm sm:p-6"
            >
              <div className="mb-3 flex items-center gap-3">
                <CatalogIcon
                  icon={entry.icon}
                  fallback={kind === "project" ? "/default-project.svg" : "/service-icon.svg"}
                />
                <h3 className="flex-1 text-xl font-semibold leading-tight text-white">
                  {entry.title}
                </h3>
                {entry.docsUrl && (
                  <a
                    href={entry.docsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`${entry.title} documentation`}
                    title="Documentation"
                    className="shrink-0 text-white/70 hover:text-white"
                  >
                    <BookOpen className="h-4 w-4" />
                  </a>
                )}
                {entry.sourceUrl && (
                  <a
                    href={entry.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={/github\.com/i.test(entry.sourceUrl) ? `${entry.title} on GitHub` : `${entry.title} source`}
                    className="shrink-0 text-white/70 hover:text-white"
                  >
                    {/github\.com/i.test(entry.sourceUrl)
                      ? <Github className="h-4 w-4" />
                      : <ExternalLink className="h-4 w-4" />}
                  </a>
                )}
              </div>
              <p className="mb-4 text-sm leading-relaxed text-white/90">{entry.description}</p>
              <div className="mt-auto">
                <AccessLinks kind={kind} localUrl={entry.localUrl} externalUrl={entry.externalUrl} />
                {(showStatus || kind === "service") && (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {showStatus && (
                      <span className={`inline-flex items-center gap-2 rounded-full border px-2.5 py-1 text-xs text-white ${colors.bg} ${colors.border}`}>
                        <span className={`h-2 w-2 rounded-full ${colors.dot}`} />
                        {getStatusLabel(status)}
                      </span>
                    )}
                    {kind === "service" && (
                      <span className="inline-flex items-center rounded-full border border-white/10 bg-white/10 px-2.5 py-1 text-xs text-white/80">
                        {entry.category ?? "Other"}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

function HomeServerLanding() {
  const [urlStatuses, setUrlStatuses] = useState<Map<string, boolean>>(
    new Map(),
  );

  const { data, error, reload } = useDashboard();
  const { projects, remoteServices, localServices } = useMemo(() => getAppData(data?.config), [data]);
  const [category, setCategory] = useState("All");
  const services = useMemo(() => [...remoteServices, ...localServices], [remoteServices, localServices]);
  const serviceTabs = useMemo(() => {
    const configured = data ? configCategories(data.config) : [];
    const used = new Set(services.map((service) => service.category ?? "Other"));
    const tabs = ["All", ...configured.filter((name) => used.has(name))];
    if (used.has("Other") && !tabs.includes("Other")) tabs.push("Other");
    return tabs;
  }, [data, services]);
  const activeCategory = serviceTabs.includes(category) ? category : "All";
  const visibleServices = activeCategory === "All"
    ? services
    : services.filter((service) => (service.category ?? "Other") === activeCategory);

  useEffect(() => {
    if (!data?.config.settings.checkReachability) return;
    const urls = [...projects, ...remoteServices, ...localServices].flatMap((entry) => {
      const url = entry.localUrl ?? entry.externalUrl;
      return url ? [url] : [];
    });
    let active = true;
    void checkMultipleUrls(urls).then((statuses) => {
      if (active) setUrlStatuses(statuses);
    });
    return () => { active = false; };
  }, [projects, remoteServices, localServices, data]);

  if (!data) return <main className="min-h-screen bg-slate-900 p-12 text-white" aria-live="polite">{error || "Loading dashboard…"}{error && <button onClick={() => void reload()} className="ml-4">Retry</button>}</main>;
  const { settings, links: socialLinks } = data.config;
  const socialIcons = { github: Github, linkedin: Linkedin, file: FileText, link: ExternalLink };

  return (
    <div className="min-h-screen w-screen bg-linear-to-br from-indigo-700 via-purple-700 to-purple-900 overflow-x-hidden">
      <Link
        to="/admin"
        aria-label={data.authenticated ? "Admin board" : "Admin sign in"}
        title={data.authenticated ? "Admin board" : "Admin sign in"}
        className="fixed top-4 right-4 z-50 flex h-10 w-10 items-center justify-center rounded-full bg-white/10 border border-white/10 text-white/70 backdrop-blur-sm transition hover:bg-white/25 hover:text-white focus:outline-none focus:ring-2 focus:ring-white/30"
      >
        {data.authenticated ? <Settings size={18} /> : <LogIn size={18} />}
      </Link>
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20">
        {/* Header */}
        <div className="text-center mb-10 animate-fade-in-down">
          <h1 className="text-5xl md:text-6xl font-extrabold text-white mb-3 leading-tight tracking-tight drop-shadow-lg flex items-center justify-center gap-4">
            <img
              src={`/${settings.logo}`}
              alt="server icon"
              className="h-10 w-10 md:h-12 md:w-12 inline-block"
            />
            <span className="break-words min-w-0">{settings.name}</span>
          </h1>
          {settings.owner && (
            <p className="text-xl md:text-2xl font-bold max-w-2xl mx-auto mt-0 text-right text-white/90">
              by {settings.owner}
            </p>
          )}
          {settings.description && (
            <p className="text-lg md:text-xl text-white/95 max-w-2xl mx-auto mt-10">
              {settings.description}
            </p>
          )}
        </div>

        {/* Social Links */}
        <div className="flex flex-col md:flex-row gap-5 justify-center mb-10 animate-fade-in">
          {socialLinks.map((link) => {
            const Icon = socialIcons[link.icon];
            return (
              <a
                key={`${link.name}-${link.url}`}
                href={link.url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={link.name}
                title={link.name}
                className="bg-white/12 backdrop-blur-sm border border-white/10 px-6 py-3 rounded-full text-white font-semibold text-base flex items-center justify-center gap-3 transition transform duration-200 hover:bg-white/25 hover:-translate-y-1 shadow-sm focus:outline-none focus:ring-2 focus:ring-white/30"
              >
                <Icon size={18} className="text-white" />
                <span className="leading-none text-white">{link.name}</span>
              </a>
            );
          })}
        </div>

        <div className="flex flex-wrap justify-center my-10 gap-6 animate-fade-in">
          <Link
            to="/ports"
            className="bg-white/12 backdrop-blur-sm border border-white/10 px-6 py-3 rounded-full text-white font-semibold text-base flex items-center justify-center gap-3 transition transform duration-200 hover:bg-white/25 hover:-translate-y-1 shadow-sm focus:outline-none focus:ring-2 focus:ring-white/30"
          >
            📍 Port Mapping
          </Link>
          <Link
            to="/commands"
            className="bg-white/12 backdrop-blur-sm border border-white/10 px-6 py-3 rounded-full text-white font-semibold text-base flex items-center justify-center gap-3 transition transform duration-200 hover:bg-white/25 hover:-translate-y-1 shadow-sm focus:outline-none focus:ring-2 focus:ring-white/30"
          >
            📖 Bash Commands Reference
          </Link>
        </div>

        {projects.length + remoteServices.length + localServices.length === 0 && <p className="text-center text-white/80 py-12">No services or projects published yet.</p>}
        {projects.length > 0 && <DashboardSection title="Projects" kind="project" entries={projects} urlStatuses={settings.checkReachability ? urlStatuses : undefined} />}
        {services.length > 0 && (
          <div className="flex flex-wrap justify-center gap-2 my-8 animate-fade-in">
            {serviceTabs.map((tab) => (
              <button
                key={tab}
                type="button"
                aria-pressed={tab === activeCategory}
                onClick={() => setCategory(tab)}
                className={`rounded-full border px-4 py-2 text-sm font-semibold transition ${tab === activeCategory ? "border-white bg-white text-indigo-900 shadow-sm" : "border-white/10 bg-white/10 text-white/75 hover:bg-white/20 hover:text-white"}`}
              >
                {tab}
              </button>
            ))}
          </div>
        )}
        {visibleServices.length > 0 && <DashboardSection title="Services" kind="service" entries={visibleServices} urlStatuses={settings.checkReachability ? urlStatuses : undefined} />}
      </div>

      <footer className="mt-0 border-t border-white/10 bg-gray-950/55 py-6 text-white backdrop-blur-xl backdrop-saturate-150 animate-fade-in">
          <div className="container mx-auto flex flex-col items-center justify-between gap-4 px-6 md:flex-row">
            <div className="flex items-center space-x-4">
              {settings.email && (
                <a
                  href={`mailto:${settings.email}`}
                  aria-label="Gmail"
                  title="Gmail"
                  className="text-gray-300 transition hover:text-white"
                >
                  <MailBrandIcon className="h-6 w-6" />
                </a>
              )}
              {socialLinks.map((link) => {
                const Icon = link.icon === "github" ? GithubBrandIcon : link.icon === "linkedin" ? LinkedinBrandIcon : socialIcons[link.icon];
                return (
                  <a
                    key={`footer-${link.name}-${link.url}`}
                    href={link.url}
                    target={link.url.startsWith("/") ? undefined : "_blank"}
                    rel="noopener noreferrer"
                    aria-label={link.name}
                    title={link.name}
                    className="text-gray-300 transition hover:text-white"
                  >
                    <Icon className="h-6 w-6" />
                  </a>
                );
              })}
            </div>
            <p className="text-sm text-gray-400">
              © {new Date().getFullYear()} {settings.owner || settings.name}. All rights reserved.
            </p>
          </div>
      </footer>

      <style>{`
        @keyframes fadeInDown {
          from { opacity: 0; transform: translateY(-20px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes fadeInUp {
          from { opacity: 0; transform: translateY(20px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes fadeIn {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        .animate-fade-in-down { animation: fadeInDown 0.6s ease both; }
        .animate-fade-in { animation: fadeIn 0.9s ease 0.2s both; }
        .animate-fade-in-up { animation: fadeInUp 0.9s ease 0.35s both; }
      `}</style>
    </div>
  );
}

function ScrollToTop() {
  const { pathname } = useLocation();

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);

  return null;
}

export default function App() {
  return (
    <Router>
      <ScrollToTop />
      <Suspense fallback={null}>
        <Routes>
          <Route path="/" element={<HomeServerLanding />} />
          <Route path="/commands" element={<BashCommandsPage />} />
          <Route path="/ports" element={<PortMappingPage />} />
          <Route path="/admin" element={<AdminPage />} />
          <Route path="/admin/login" element={<AdminPage />} />
          {/* ❌ 404 CATCH-ALL ROUTE */}
          {/* This must be one of the last routes defined */}
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
    </Router>
  );
}
