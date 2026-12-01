import { Github, Linkedin, FileText, ExternalLink, BookOpen, Mail, LogIn, Settings } from "lucide-react";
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
                  <div className="mt-3 flex items-center justify-between gap-2">
                    {showStatus ? (
                      <span className={`inline-flex items-center gap-2 rounded-full border px-2.5 py-1 text-xs text-white ${colors.bg} ${colors.border}`}>
                        <span className={`h-2 w-2 rounded-full ${colors.dot}`} />
                        {getStatusLabel(status)}
                      </span>
                    ) : (
                      <span aria-hidden="true" />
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

      <footer className="mt-16 bg-black/35 backdrop-blur-sm border-t border-white/10 animate-fade-in">
          <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-5 sm:px-6">
            <div className="flex flex-wrap items-center gap-5">
              {settings.email && (
                <a
                  href={`mailto:${settings.email}`}
                  aria-label="Email"
                  title="Email"
                  className="text-white/60 transition hover:text-white"
                >
                  <Mail className="h-5 w-5" />
                </a>
              )}
              {socialLinks.map((link) => {
                const Icon = socialIcons[link.icon];
                return (
                  <a
                    key={`footer-${link.name}-${link.url}`}
                    href={link.url}
                    target={link.url.startsWith("/") ? undefined : "_blank"}
                    rel="noopener noreferrer"
                    aria-label={link.name}
                    title={link.name}
                    className="text-white/60 transition hover:text-white"
                  >
                    <Icon className="h-5 w-5" />
                  </a>
                );
              })}
            </div>
            <p className="text-xs text-white/50">
              © {new Date().getFullYear()} {settings.owner || settings.name}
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
