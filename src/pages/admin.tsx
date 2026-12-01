import { useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  Server,
  ArrowUp,
  ArrowDown,
  Plus,
  Trash2,
  ExternalLink,
  ShieldCheck,
  X,
} from "lucide-react";
import { api, ApiError } from "../data/data.ts";
import type {
  CatalogEntry,
  ConfigRecord,
  DashboardConfig,
} from "../data/catalog.ts";
import type { NetworkInfo } from "../data/network-addresses.ts";
import "./admin.css";

type Tab = "General" | "Services" | "Projects" | "Links" | "Access" | "Backup";
type History = {
  revision: number;
  at: string;
  actor: string;
  summary: string;
}[];

function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <label className="admin-field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

function IconPicker({
  label,
  value,
  icons,
  onChange,
}: {
  label: string;
  value: string;
  icons: string[];
  onChange: (value: string) => void;
}) {
  return (
    <Field label={label}>
      <span className="admin-icon-picker">
        <img src={`/${value}`} alt="" />
        <select value={value} onChange={(e) => onChange(e.target.value)}>
          {icons.map((icon) => (
            <option key={icon}>{icon}</option>
          ))}
        </select>
      </span>
    </Field>
  );
}

function CategoryManager({
  categories,
  onChange,
  entries,
}: {
  categories: string[];
  onChange: (next: string[]) => void;
  entries: CatalogEntry[];
}) {
  const [name, setName] = useState("");
  const used = new Map<string, number>();
  for (const entry of entries) {
    const key = entry.category ?? "Other";
    used.set(key, (used.get(key) ?? 0) + 1);
  }
  const add = () => {
    const value = name.trim();
    if (!value) return;
    if (categories.some((item) => item.toLowerCase() === value.toLowerCase()) || value.toLowerCase() === "other") {
      setName("");
      return;
    }
    if (categories.length >= 24) return;
    onChange([...categories, value]);
    setName("");
  };
  return (
    <section className="admin-categories" aria-label="Service categories">
      <div className="admin-section-heading">
        <div>
          <h2>Categories</h2>
          <p>Tabs on the dashboard. Services without a category land in Other.</p>
        </div>
      </div>
      <div className="admin-category-list">
        {categories.map((item) => (
          <span className="admin-category" key={item}>
            {item}
            <small>{used.get(item) ? `${used.get(item)} in use` : "unused"}</small>
            <button
              type="button"
              aria-label={`Delete category ${item}`}
              onClick={() => onChange(categories.filter((c) => c !== item))}
            >
              <X size={14} />
            </button>
          </span>
        ))}
        {!categories.length && <p className="admin-empty">No categories. Every service shows in All and Other.</p>}
      </div>
      <div className="admin-category-add">
        <input
          maxLength={40}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), add())}
          placeholder="New category name"
          aria-label="New category name"
        />
        <button type="button" onClick={add}>
          <Plus size={14} /> Add category
        </button>
      </div>
    </section>
  );
}

function EntryEditor({
  entries,
  onChange,
  icons,
  kind,
  categories = [],
  onChangeCategories,
}: {
  entries: CatalogEntry[];
  onChange: (entries: CatalogEntry[]) => void;
  icons: string[];
  kind: "service" | "project";
  categories?: string[];
  onChangeCategories?: (next: string[]) => void;
}) {
  const [selected, setSelected] = useState<number>();
  const [search, setSearch] = useState("");
  const entry = entries.find((item) => item.id === selected);
  const update = (patch: Partial<CatalogEntry>) =>
    onChange(
      entries.map((item) =>
        item.id === selected ? { ...item, ...patch } : item,
      ),
    );
  const move = (index: number, delta: number) => {
    const next = [...entries];
    [next[index], next[index + delta]] = [next[index + delta], next[index]];
    onChange(next);
  };
  return (
    <>
      <div className="admin-section-heading">
        <div>
          <h2>{kind === "service" ? "Services" : "Projects"}</h2>
          <p>New entries are private. Changes publish when you save.</p>
        </div>
        <button
          type="button"
          onClick={() => {
            const id = Math.max(0, ...entries.map((item) => item.id)) + 1;
            onChange([
              ...entries,
              {
                id,
                title: `New ${kind}`,
                icon: kind === "project" ? "default-project.svg" : "service-icon.svg",
                visibility: "private",
                enabled: true,
              },
            ]);
            setSearch("");
            setSelected(id);
          }}
        >
          <Plus size={16} /> Add {kind}
        </button>
      </div>
      {onChangeCategories && (
        <CategoryManager
          categories={categories}
          entries={entries}
          onChange={onChangeCategories}
        />
      )}
      <Field label={`Search ${kind}s`}>
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Name, description, category, or port"
        />
      </Field>
      <div className="admin-catalog">
        <div className="admin-entry-list">
          {!entries.length && (
            <p className="admin-empty">
              No {kind}s yet. Add your first one or import an existing catalog
              in Backup.
            </p>
          )}
          {entries.length > 0 &&
            !entries.some((item) =>
              `${item.title} ${item.description} ${item.category} ${item.port}`
                .toLowerCase()
                .includes(search.toLowerCase()),
            ) && <p className="admin-empty">No matching entries.</p>}
          {entries.map(
            (item, index) =>
              `${item.title} ${item.description} ${item.category} ${item.port}`
                .toLowerCase()
                .includes(search.toLowerCase()) && (
                <div
                  className={`admin-entry ${selected === item.id ? "selected" : ""}`}
                  key={item.id}
                >
                  <button
                    type="button"
                    className="admin-entry-select"
                    aria-pressed={selected === item.id}
                    onClick={() => setSelected(item.id)}
                  >
                    <img src={`/${item.icon}`} alt="" />
                    <span>
                      {item.title}
                      <small>
                        {item.visibility === "summary"
                          ? "Public summary"
                          : item.visibility}{" "}
                        {!item.enabled && "· Disabled"}
                      </small>
                    </span>
                  </button>
                  <div className="admin-order">
                    <button
                      type="button"
                      aria-label={`Move ${item.title} up`}
                      disabled={index === 0}
                      onClick={() => move(index, -1)}
                    >
                      <ArrowUp size={14} />
                    </button>
                    <button
                      type="button"
                      aria-label={`Move ${item.title} down`}
                      disabled={index === entries.length - 1}
                      onClick={() => move(index, 1)}
                    >
                      <ArrowDown size={14} />
                    </button>
                  </div>
                </div>
              ),
          )}
        </div>
        {entry ? (
          <section className="admin-editor" aria-label={`Edit ${entry.title}`}>
            <div className="admin-section-heading">
              <h3>Edit {kind}</h3>
              <span className="admin-tag">ID {entry.id}</span>
            </div>
            <Field label="Name">
              <input
                required
                maxLength={120}
                value={entry.title}
                onChange={(e) => update({ title: e.target.value })}
              />
            </Field>
            <Field label="Description">
              <textarea
                maxLength={1000}
                value={entry.description ?? ""}
                onChange={(e) => update({ description: e.target.value })}
              />
            </Field>
            <div className="admin-grid">
              <Field label="Category">
                <select
                  value={entry.category ?? ""}
                  onChange={(e) => update({ category: e.target.value || undefined })}
                >
                  <option value="">Other</option>
                  {categories.map((item) => (
                    <option key={item} value={item}>{item}</option>
                  ))}
                </select>
              </Field>
              <Field label="Port (private)">
                <input
                  type="number"
                  min={1}
                  max={65535}
                  value={entry.port ?? ""}
                  onChange={(e) =>
                    update({
                      port: e.target.value ? Number(e.target.value) : undefined,
                    })
                  }
                />
              </Field>
            </div>
            <IconPicker
              label="Icon"
              value={entry.icon}
              icons={icons}
              onChange={(icon) => update({ icon })}
            />
            <Field
              label="Local URL (private)"
              hint="Use {host} for the private hostname configured in Access."
            >
              <input
                value={entry.localUrl ?? ""}
                onChange={(e) => update({ localUrl: e.target.value })}
                placeholder="http://{host}:3000"
              />
            </Field>
            <Field label="External URL">
              <input
                value={entry.externalUrl ?? ""}
                onChange={(e) => update({ externalUrl: e.target.value })}
                placeholder="https://service.example.com"
              />
            </Field>
            <Field label="Source URL">
              <input
                value={entry.sourceUrl ?? ""}
                onChange={(e) => update({ sourceUrl: e.target.value })}
                placeholder="https://github.com/…"
              />
            </Field>
            <Field label="Docs URL">
              <input
                value={entry.docsUrl ?? ""}
                onChange={(e) => update({ docsUrl: e.target.value })}
                placeholder="https://docs.example.com"
              />
            </Field>
            <Field
              label="Visibility"
              hint="Public publishes external and source URLs. Summary publishes only name, description, and icon. Private requires sign-in."
            >
              <select
                value={entry.visibility}
                onChange={(e) =>
                  update({
                    visibility: e.target.value as CatalogEntry["visibility"],
                  })
                }
              >
                <option value="private">Private</option>
                <option value="public">Public</option>
                <option value="summary">Public summary</option>
              </select>
            </Field>
            <label className="admin-check">
              <input
                type="checkbox"
                checked={entry.enabled}
                onChange={(e) => update({ enabled: e.target.checked })}
              />
              Enabled on the dashboard
            </label>
            <button
              type="button"
              className="danger"
              onClick={() => {
                if (
                  window.confirm(
                    `Delete ${entry.title}? This takes effect when you save.`,
                  )
                ) {
                  onChange(entries.filter((item) => item.id !== entry.id));
                  setSelected(undefined);
                }
              }}
            >
              <Trash2 size={15} />
              Delete {kind}
            </button>
          </section>
        ) : (
          entries.length > 0 && (
            <p className="admin-empty">
              Select an entry to edit its details and visibility.
            </p>
          )
        )}
      </div>
    </>
  );
}

export default function AdminPage() {
  const [session, setSession] = useState<{
    authenticated: boolean;
    configured: boolean;
  }>();
  const [record, setRecord] = useState<ConfigRecord>();
  const [draft, setDraft] = useState<DashboardConfig>();
  const [icons, setIcons] = useState<string[]>([]);
  const [tab, setTab] = useState<Tab>("General");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<DashboardConfig>();
  const [history, setHistory] = useState<History>([]);
  const [network, setNetwork] = useState<NetworkInfo>();
  const dirty = JSON.stringify(record?.config) !== JSON.stringify(draft);

  const fail = useCallback((error: unknown) => {
    setError(error instanceof Error ? error.message : "Request failed.");
    if (error instanceof ApiError && error.status === 401) {
      setSession({ authenticated: false, configured: true });
      setRecord(undefined);
      setDraft(undefined);
      setPreview(undefined);
      setHistory([]);
      setNetwork(undefined);
    }
  }, []);
  const load = useCallback(
    () =>
      api<{ authenticated: boolean; configured: boolean }>("/session")
        .then(async (session) => {
          setError("");
          setSession(session);
          if (session.authenticated) {
            const [record, icons, history] = await Promise.all([
              api<ConfigRecord>("/admin/config"),
              api<string[]>("/admin/icons"),
              api<History>("/admin/history"),
            ]);
            setRecord(record);
            setDraft(record.config);
            setIcons(icons);
            setHistory(history);
            setPreview(undefined);
          }
        })
        .catch(fail),
    [fail],
  );
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (dirty) event.preventDefault();
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [dirty]);
  useEffect(() => {
    document.title = `Admin · ${record?.config.settings.name ?? "Server dashboard"}`;
  }, [record]);

  const save = async (config: DashboardConfig, imported = false) => {
    if (!record) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const next = await api<ConfigRecord>("/admin/config", "PUT", {
        config,
        revision: record.revision,
        imported,
      });
      setRecord(next);
      setDraft(next.config);
      setPreview(undefined);
      setNotice("Saved. Your dashboard is up to date.");
      setHistory(await api<History>("/admin/history"));
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  };

  const settings = draft?.settings;
  const setting = <K extends keyof DashboardConfig["settings"]>(
    key: K,
    value: DashboardConfig["settings"][K],
  ) => {
    if (draft)
      setDraft({ ...draft, settings: { ...draft.settings, [key]: value } });
  };

  if (!session?.authenticated)
    return (
      <main className="admin-shell">
        <div className="admin-login">
          <Link to="/" className="admin-back">
            ← Dashboard
          </Link>
          <Server size={32} />
          <h1>Admin sign in</h1>
          <p>
            Manage this server’s dashboard. Private data stays behind sign-in.
          </p>
          {error && (
            <p role="alert" className="admin-error">
              {error}
            </p>
          )}
          {!session ? (
            <>
              <p>Connecting to the server…</p>
              {error && (
                <button onClick={() => void load()}>Retry connection</button>
              )}
            </>
          ) : !session.configured ? (
            <div className="admin-note">
              <h2>Administrator setup required</h2>
              <p>
                On the server, set a password with{" "}
                <code>pnpm admin:password</code> using stdin, or configure{" "}
                <code>ADMIN_PASSWORD_FILE</code>. Public registration is
                disabled.
              </p>
              <button onClick={() => void load()}>Check again</button>
            </div>
          ) : (
            <form
              onSubmit={async (event) => {
                event.preventDefault();
                setBusy(true);
                setError("");
                try {
                  await api("/login", "POST", { password });
                  setPassword("");
                  await load();
                } catch (error) {
                  fail(error);
                } finally {
                  setBusy(false);
                }
              }}
            >
              <Field label="Administrator password">
                <input
                  autoComplete="current-password"
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </Field>
              <button type="submit" className="primary" disabled={busy}>
                {busy ? "Signing in…" : "Sign in"}
              </button>
            </form>
          )}
        </div>
      </main>
    );

  if (!draft || !record || !settings)
    return (
      <main className="admin-shell">
        <p>{error || "Loading configuration…"}</p>
        <button onClick={() => void load()}>Retry</button>
      </main>
    );

  return (
    <main className="admin-shell">
      <div className="admin-wrap">
        <header className="admin-header">
          <div className="admin-brand">
            <Server size={28} />
            <div>
              <h1>Admin board</h1>
              <p>
                {record.config.settings.name}{" "}
                <span className="admin-tag">Revision {record.revision}</span>
              </p>
            </div>
          </div>
          <div className="admin-actions">
            <a href="/" target="_blank" rel="noreferrer">
              View dashboard <ExternalLink size={14} />
            </a>
            <button
              disabled={busy}
              onClick={async () => {
                if (
                  dirty &&
                  !window.confirm("Discard unsaved changes and sign out?")
                )
                  return;
                try {
                  await api("/logout", "POST", {});
                  setSession({ authenticated: false, configured: true });
                  setRecord(undefined);
                  setDraft(undefined);
                  setPreview(undefined);
                  setHistory([]);
                  setNetwork(undefined);
                  setError("");
                  setNotice("");
                } catch (error) {
                  fail(error);
                }
              }}
            >
              Sign out
            </button>
          </div>
        </header>
        <div className="admin-security">
          <ShieldCheck size={16} />
          <span>Independent instance. Changes affect only this server.</span>
        </div>
        <nav className="admin-tabs" aria-label="Admin sections">
          {(
            [
              "General",
              "Services",
              "Projects",
              "Links",
              "Access",
              "Backup",
            ] as Tab[]
          ).map((item) => (
            <button
              type="button"
              key={item}
              aria-current={tab === item ? "page" : undefined}
              onClick={() => {
                setTab(item);
                setNotice("");
              }}
            >
              {item}
              {item === "Services" && <span>{draft.services.length}</span>}
              {item === "Projects" && <span>{draft.projects.length}</span>}
            </button>
          ))}
        </nav>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void save(draft);
          }}
        >
          <div className="admin-savebar">
            <span role="status">
              {notice || (dirty ? "Unsaved changes" : "All changes saved")}
            </span>
            <div className="admin-actions">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (
                    !dirty ||
                    window.confirm("Discard unsaved changes and reload?")
                  ) {
                    setNotice("");
                    void load();
                  }
                }}
              >
                Reload latest
              </button>
              <button className="primary" disabled={busy || !dirty}>
                {busy ? "Saving…" : "Save changes"}
              </button>
            </div>
          </div>
          {error && (
            <p className="admin-error" role="alert">
              {error}
            </p>
          )}
          <fieldset disabled={busy} className="admin-panel">
            {tab === "General" && (
              <>
                <div className="admin-section-heading">
                  <div>
                    <h2>Server identity</h2>
                    <p>
                      Your name and branding, independent of the machine’s
                      hostname.
                    </p>
                  </div>
                  <img
                    className="admin-logo"
                    src={`/${settings.logo}`}
                    alt="Current server logo"
                  />
                </div>
                <div className="admin-grid">
                  <Field label="Server name">
                    <input
                      required
                      maxLength={80}
                      value={settings.name}
                      onChange={(e) => setting("name", e.target.value)}
                      placeholder="stabi"
                    />
                  </Field>
                  <Field label="Browser title">
                    <input
                      required
                      maxLength={120}
                      value={settings.title}
                      onChange={(e) => setting("title", e.target.value)}
                    />
                  </Field>
                </div>
                <Field label="Description">
                  <textarea
                    maxLength={1000}
                    value={settings.description}
                    onChange={(e) => setting("description", e.target.value)}
                    placeholder="What is this server for?"
                  />
                </Field>
                <Field
                  label="Owner attribution"
                  hint="Optional. Leave blank to hide the byline."
                >
                  <input
                    maxLength={120}
                    value={settings.owner}
                    onChange={(e) => setting("owner", e.target.value)}
                  />
                </Field>
                <Field
                  label="Contact email"
                  hint="Optional. Shown as a mail link in the footer."
                >
                  <input
                    type="email"
                    maxLength={120}
                    value={settings.email ?? ""}
                    onChange={(e) => setting("email", e.target.value)}
                  />
                </Field>
                <div className="admin-grid">
                  <IconPicker
                    label="Logo"
                    value={settings.logo}
                    icons={icons}
                    onChange={(value) => setting("logo", value)}
                  />
                  <IconPicker
                    label="Favicon"
                    value={settings.favicon}
                    icons={icons}
                    onChange={(value) => setting("favicon", value)}
                  />
                </div>
              </>
            )}
            {(tab === "Services" || tab === "Projects") && (
              <EntryEditor
                key={tab}
                kind={tab === "Services" ? "service" : "project"}
                entries={tab === "Services" ? draft.services : draft.projects}
                icons={icons}
                categories={draft.categories ?? []}
                onChange={(entries) =>
                  setDraft({
                    ...draft,
                    [tab === "Services" ? "services" : "projects"]: entries,
                  })
                }
                onChangeCategories={
                  tab === "Services"
                    ? (next) => setDraft({ ...draft, categories: next })
                    : undefined
                }
              />
            )}
            {tab === "Links" && (
              <>
                <div className="admin-section-heading">
                  <div>
                    <h2>Social and useful links</h2>
                    <p>
                      All links in this section are public. Order them as they
                      should appear.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setDraft({
                        ...draft,
                        links: [
                          ...draft.links,
                          { name: "New link", url: "", icon: "link" },
                        ],
                      })
                    }
                  >
                    <Plus size={16} />
                    Add link
                  </button>
                </div>
                {!draft.links.length && (
                  <p className="admin-empty">
                    No links yet. Your dashboard won’t show any personal links
                    until you add them.
                  </p>
                )}
                {draft.links.map((link, index) => (
                  <div className="admin-link-row" key={index}>
                    <Field label={`Link ${index + 1} label`}>
                      <input
                        required
                        value={link.name}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            links: draft.links.map((item, i) =>
                              i === index
                                ? { ...item, name: e.target.value }
                                : item,
                            ),
                          })
                        }
                      />
                    </Field>
                    <Field label="URL">
                      <input
                        required
                        value={link.url}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            links: draft.links.map((item, i) =>
                              i === index
                                ? { ...item, url: e.target.value }
                                : item,
                            ),
                          })
                        }
                      />
                    </Field>
                    <Field label="Icon">
                      <select
                        value={link.icon}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            links: draft.links.map((item, i) =>
                              i === index
                                ? {
                                    ...item,
                                    icon: e.target.value as typeof link.icon,
                                  }
                                : item,
                            ),
                          })
                        }
                      >
                        {["link", "github", "linkedin", "file"].map((icon) => (
                          <option key={icon}>{icon}</option>
                        ))}
                      </select>
                    </Field>
                    <div className="admin-actions">
                      <button
                        type="button"
                        aria-label={`Move link ${index + 1} up`}
                        disabled={index === 0}
                        onClick={() => {
                          const links = [...draft.links];
                          [links[index - 1], links[index]] = [
                            links[index],
                            links[index - 1],
                          ];
                          setDraft({ ...draft, links });
                        }}
                      >
                        <ArrowUp size={15} />
                      </button>
                      <button
                        type="button"
                        className="danger"
                        aria-label={`Delete link ${index + 1}`}
                        onClick={() => {
                          if (window.confirm(`Delete ${link.name}?`))
                            setDraft({
                              ...draft,
                              links: draft.links.filter((_, i) => i !== index),
                            });
                        }}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                ))}
              </>
            )}
            {tab === "Access" && (
              <>
                <h2>Access and network</h2>
                <p>
                  Private entries require an administrator session, including on
                  LAN and Tailscale.
                </p>
                <Field
                  label="Private service hostname"
                  hint="Hostname or IP only. Used for {host} in local URLs. If empty, uses the dashboard hostname."
                >
                  <input
                    value={settings.privateHost}
                    onChange={(e) => setting("privateHost", e.target.value)}
                    placeholder="stabi.example.ts.net"
                  />
                </Field>
                <label className="admin-check">
                  <input
                    type="checkbox"
                    checked={settings.showNetwork}
                    onChange={(e) => setting("showNetwork", e.target.checked)}
                  />
                  Show network addresses on Port Mapper when signed in
                </label>
                <label className="admin-check">
                  <input
                    type="checkbox"
                    checked={settings.checkReachability}
                    onChange={(e) =>
                      setting("checkReachability", e.target.checked)
                    }
                  />
                  Enable browser reachability checks
                </label>
                <p className="admin-note">
                  Reachability is not service health. HTTPS pages may block HTTP
                  probes. Container interfaces describe the container, not
                  necessarily the host. Network addresses are never public.
                </p>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      setNetwork(await api<NetworkInfo>("/admin/network"));
                    } catch (error) {
                      fail(error);
                    }
                  }}
                >
                  Read network addresses
                </button>
                {network && (
                  <dl className="admin-network">
                    {(["lanIPv4", "tailscaleIPv4", "publicIPv4"] as const).map(
                      (key) => (
                        <div key={key}>
                          <dt>{key}</dt>
                          <dd>{network[key] ?? "Unavailable"}</dd>
                        </div>
                      ),
                    )}
                    <div>
                      <dt>Observed</dt>
                      <dd>
                        {network.observedAt
                          ? new Date(network.observedAt).toLocaleString()
                          : "Unavailable"}
                      </dd>
                    </div>
                  </dl>
                )}
                <p className="admin-instance">
                  Instance ID: <code>{record.instanceId}</code>
                </p>
              </>
            )}
            {tab === "Backup" && (
              <>
                <h2>Backup and migration</h2>
                <p>
                  Content exports contain private links. Keep them safe.
                  Passwords and sessions are excluded.
                </p>
                <div className="admin-actions">
                  <a className="admin-button" href="/api/admin/export">
                    Export saved content
                  </a>
                  <button
                    type="button"
                    onClick={async () => {
                      setError("");
                      try {
                        const result = await api<{ config: DashboardConfig }>(
                          "/admin/legacy-preview",
                        );
                        setPreview(result.config);
                      } catch (error) {
                        fail(error);
                      }
                    }}
                  >
                    Preview existing catalog
                  </button>
                </div>
                <Field
                  label="Import content file"
                  hint="A version 1 JSON export, up to 1 MB. Nothing changes until you confirm the preview."
                >
                  <input
                    type="file"
                    accept="application/json,.json"
                    onChange={async (event) => {
                      const file = event.target.files?.[0];
                      if (!file) return;
                      setError("");
                      setPreview(undefined);
                      try {
                        if (file.size > 1024 * 1024)
                          throw new Error("Choose a file smaller than 1 MB.");
                        const result = await api<{ config: DashboardConfig }>(
                          "/admin/import-preview",
                          "POST",
                          JSON.parse(await file.text()),
                        );
                        setPreview(result.config);
                      } catch (error) {
                        fail(error);
                      } finally {
                        event.target.value = "";
                      }
                    }}
                  />
                </Field>
                {preview && (
                  <section className="admin-import" aria-label="Import preview">
                    <h3>Review replacement</h3>
                    <p>
                      This replaces all settings, links, services, and projects
                      on <strong>{record.config.settings.name}</strong>. The
                      instance ID and administrator stay unchanged.
                    </p>
                    <p>
                      Name: <strong>{preview.settings.name}</strong> ·{" "}
                      {preview.services.length} services ·{" "}
                      {preview.projects.length} projects ·{" "}
                      {preview.links.length} public links
                    </p>
                    <p>
                      Private hostname:{" "}
                      <code>
                        {preview.settings.privateHost || "Dashboard hostname"}
                      </code>
                      . Review every URL and visibility before saving.
                    </p>
                    <details>
                      <summary>
                        Review imported settings and social links
                      </summary>
                      <pre>
                        {JSON.stringify(
                          { settings: preview.settings, links: preview.links },
                          null,
                          2,
                        )}
                      </pre>
                    </details>
                    <div className="admin-preview-list">
                      {(["services", "projects"] as const).flatMap((kind) =>
                        preview[kind].map((entry) => (
                          <div key={`${kind}-${entry.id}`}>
                            <strong>{entry.title}</strong>
                            <span className="admin-tag">
                              {kind} ·{" "}
                              {entry.enabled ? entry.visibility : "disabled"}
                            </span>
                            <small>
                              Local: {entry.localUrl || "None"}
                              <br />
                              External: {entry.externalUrl || "None"}
                              <br />
                              Source: {entry.sourceUrl || "None"}
                            </small>
                          </div>
                        )),
                      )}
                    </div>
                    <div className="admin-actions">
                      <button
                        type="button"
                        className="primary"
                        onClick={() => {
                          if (
                            window.confirm(
                              "Replace the saved configuration with this preview? Unsaved edits will be discarded.",
                            )
                          )
                            void save(preview, true);
                        }}
                      >
                        Replace and save
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreview(undefined)}
                      >
                        Cancel import
                      </button>
                    </div>
                  </section>
                )}
                <h3 className="admin-history-title">Recent saved changes</h3>
                {history.length ? (
                  <ul className="admin-history">
                    {history.map((item) => (
                      <li key={item.revision}>
                        <span>
                          r{item.revision} · {item.actor} · {item.summary}
                        </span>
                        <time dateTime={item.at}>
                          {new Date(item.at).toLocaleString()}
                        </time>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>No saved changes yet.</p>
                )}
                <p className="admin-note">
                  For a complete database backup, run{" "}
                  <code>pnpm db:backup /safe/path/backup.sqlite</code> on the
                  server. Stop the app before restoring a database; never copy a
                  live WAL database by itself.
                </p>
              </>
            )}
          </fieldset>
        </form>
      </div>
    </main>
  );
}
