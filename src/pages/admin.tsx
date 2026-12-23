import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type {
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
} from "react";
import { Link } from "react-router-dom";
import {
  Server,
  ArrowUp,
  ArrowDown,
  Plus,
  Trash2,
  ExternalLink,
  Globe,
  RotateCcw,
  ShieldCheck,
  Upload,
  X,
  GripVertical,
} from "lucide-react";
import { api, ApiError, notifyDashboardUpdated } from "../data/data.ts";
import {
  INTERNET_UPLINK_LABEL,
  MACHINE_KINDS,
  MAX_ICON_BYTES,
  NETWORK_KINDS,
  NETWORK_KIND_LABELS,
  NETWORK_LINK_KINDS,
  NETWORK_LINK_LABELS,
  iconUrl,
  machineHostable,
  machineKindLabel,
  networkKindLabel,
  parseUptimeKumaStatusPageUrl,
} from "../data/catalog-shared.ts";
import type {
  CatalogEntry,
  ConfigRecord,
  DashboardConfig,
  Machine,
  MapPosition,
  MonitorState,
  MonitorStatus,
  Network,
} from "../data/catalog-shared.ts";
import {
  clampMapPosition,
  networkHasMachines,
  resolveMapLayout,
  withResolvedPositions,
} from "../data/map-layout.ts";
import { MachineIcon } from "../components/machine-icon.tsx";
import { MACHINE_RINGS } from "../components/machine-visuals.ts";
import { MonitorStatusBadge } from "../components/monitor-status-badge.tsx";
import { NetworkKindIcon } from "../components/network-icon.tsx";
import { LINK_STYLES } from "../components/network-visuals.ts";
import {
  moveItem,
  reorderItems,
  sortableStateClass,
  useSortableList,
} from "./admin-sortable.ts";
import "./admin.css";

type Tab =
  | "General"
  | "Machines"
  | "Networks"
  | "Map"
  | "Services"
  | "Projects"
  | "Links"
  | "Monitoring"
  | "Backup";
type History = {
  revision: number;
  at: string;
  actor: string;
  summary: string;
}[];
type MonitoringPreviewEntry = {
  id: number;
  title: string;
  enabled: boolean;
  monitorStatus: MonitorStatus | null;
};
type MonitoringPreview = {
  enabled: boolean;
  configured: boolean;
  monitors: { id: number; name: string; state: MonitorState }[];
  services: MonitoringPreviewEntry[];
  projects: MonitoringPreviewEntry[];
};

const PROJECT_TAG_SUGGESTIONS = [
  "iOS",
  "Web",
  "API",
  "Android",
  "Mobile",
  "Desktop",
  "Frontend",
  "Backend",
  "AI",
  "Automation",
  "VPS",
  "Homelab",
];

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

function DragHandle({
  id,
  label,
  drag,
}: {
  id: string;
  label: string;
  drag: ReturnType<typeof useSortableList>;
}) {
  return (
    <span
      className="admin-drag-handle"
      title={`Drag ${label} to reorder`}
      aria-hidden="true"
      onPointerDown={(event) => drag.start(event, id)}
      onPointerMove={drag.update}
      onPointerUp={(event) => drag.finish(event, false)}
      onPointerCancel={(event) => drag.finish(event, true)}
      onLostPointerCapture={drag.clear}
    >
      <GripVertical size={15} />
    </span>
  );
}

function IconPicker({
  label,
  value,
  icons,
  onChange,
  onUpload,
}: {
  label: string;
  value: string;
  icons: string[];
  onChange: (value: string) => void;
  onUpload?: (file: File) => Promise<string>;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const upload = async (file: File) => {
    if (!onUpload) return;
    setUploading(true);
    try {
      onChange(await onUpload(file));
    } catch {
      // The admin board displays the upload error above the panel.
    } finally {
      setUploading(false);
    }
  };
  return (
    <div className="admin-field">
      <span>{label}</span>
      <span className="admin-icon-picker">
        <img src={iconUrl(value)} alt="" />
        <select
          aria-label={label}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        >
          {icons.map((icon) => (
            <option key={icon}>{icon}</option>
          ))}
        </select>
        {onUpload && (
          <>
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInput.current?.click()}
            >
              <Upload size={14} />
              {uploading ? "Uploading…" : "Upload"}
            </button>
            <input
              ref={fileInput}
              type="file"
              className="admin-icon-file"
              accept=".svg,.png,image/svg+xml,image/png"
              aria-label={`Upload ${label.toLowerCase()} icon`}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void upload(file);
              }}
            />
          </>
        )}
      </span>
      {onUpload && (
        <small>
          SVG or PNG up to {MAX_ICON_BYTES / 1024} KB. Uploads are stored on the
          server immediately; save changes to publish the assignment.
        </small>
      )}
    </div>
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
  const listRef = useRef<HTMLDivElement>(null);
  const sortable = useSortableList({
    listRef,
    ids: categories,
    orientation: "horizontal",
    onReorder: (sourceId, targetId, position) =>
      onChange(
        reorderItems(categories, (item) => item, sourceId, targetId, position),
      ),
  });
  return (
    <section className="admin-categories" aria-label="Service deployment labels">
      <div className="admin-section-heading">
        <div>
          <h2>Deployment labels</h2>
          <p>Shown on service cards next to the hosting machine. Services without a label show Other.</p>
        </div>
      </div>
      <div className="admin-category-list" ref={listRef}>
        {categories.map((item) => (
          <span
            className={`admin-category admin-sortable-item ${sortableStateClass(sortable.drag, item)}`}
            key={item}
            data-sortable-id={item}
          >
            <DragHandle id={item} label={item} drag={sortable} />
            {item}
            <small>{used.get(item) ? `${used.get(item)} in use` : "unused"}</small>
            <button
              type="button"
              aria-label={`Delete deployment label ${item}`}
              onClick={() => onChange(categories.filter((c) => c !== item))}
            >
              <X size={14} />
            </button>
          </span>
        ))}
        {!categories.length && <p className="admin-empty">No deployment labels. Services without one show Other.</p>}
      </div>
      <div className="admin-category-add">
        <input
          maxLength={40}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), add())}
          placeholder="New deployment label"
          aria-label="New deployment label"
        />
        <button type="button" onClick={add}>
          <Plus size={14} /> Add label
        </button>
      </div>
    </section>
  );
}

function ProjectTagsField({
  tags,
  suggestions,
  onChange,
}: {
  tags: string[];
  suggestions: string[];
  onChange: (tags: string[]) => void;
}) {
  const [draft, setDraft] = useState("");
  const add = (raw: string) => {
    const candidates = raw
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    if (!candidates.length) return;
    const next = [...tags];
    for (const candidate of candidates) {
      const tag = candidate.slice(0, 24);
      if (next.length >= 12) break;
      if (next.some((item) => item.toLowerCase() === tag.toLowerCase())) continue;
      next.push(tag);
    }
    if (next.length !== tags.length) onChange(next);
    setDraft("");
  };
  const available = suggestions.filter(
    (suggestion) =>
      !tags.some((tag) => tag.toLowerCase() === suggestion.toLowerCase()),
  );
  return (
    <div className="admin-field">
      <span>Tags</span>
      <div className="admin-tag-editor">
        {tags.length > 0 && (
          <div className="admin-category-list" aria-label="Project tags">
            {tags.map((tag) => (
              <span className="admin-category" key={tag}>
                {tag}
                <button
                  type="button"
                  aria-label={`Remove tag ${tag}`}
                  onClick={() => onChange(tags.filter((item) => item !== tag))}
                >
                  <X size={14} />
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="admin-category-add">
          <input
            value={draft}
            maxLength={24}
            disabled={tags.length >= 12}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === ",") {
                event.preventDefault();
                add(draft);
              } else if (event.key === "Backspace" && !draft && tags.length) {
                onChange(tags.slice(0, -1));
              }
            }}
            onBlur={() => {
              if (draft.trim()) add(draft);
            }}
            placeholder={tags.length >= 12 ? "Maximum 12 tags" : "Add a tag"}
            aria-label="Add project tag"
          />
          <button
            type="button"
            onClick={() => add(draft)}
            disabled={!draft.trim() || tags.length >= 12}
          >
            <Plus size={14} /> Add tag
          </button>
        </div>
        {available.length > 0 && tags.length < 12 && (
          <div className="admin-tag-suggestions" aria-label="Tag suggestions">
            <span>Suggestions</span>
            {available.map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                onClick={() => add(suggestion)}
              >
                {suggestion}
              </button>
            ))}
          </div>
        )}
      </div>
      <small>
        Technology stack or category labels, for example iOS, Web, or API.
        Press Enter or comma to add up to 12 tags.
      </small>
    </div>
  );
}

function MachineAttachList({
  kind,
  items,
  machine,
  onToggle,
}: {
  kind: "service" | "project";
  items: CatalogEntry[];
  machine: Machine;
  onToggle: (entry: CatalogEntry, attached: boolean) => void;
}) {
  return (
    <>
      <h3>
        {kind === "service" ? "Services" : "Projects"} on this machine
      </h3>
      <p>
        Ticked {kind}s are attached to {machine.name} and grouped under it on
        the machine page.
      </p>
      <div className="admin-machine-services">
        {items.length ? (
          items.map((item) => (
            <label className="admin-check" key={item.id}>
              <input
                type="checkbox"
                checked={item.machineId === machine.id}
                onChange={(e) => onToggle(item, e.target.checked)}
              />
              <img src={iconUrl(item.icon)} alt="" />
              <span>{item.title}</span>
            </label>
          ))
        ) : (
          <p className="admin-empty">
            No {kind}s yet. Add one first, then attach it here.
          </p>
        )}
      </div>
    </>
  );
}

function MachineManager({
  machines,
  networks,
  services,
  projects,
  onChange,
  onChangeServices,
  onChangeProjects,
}: {
  machines: Machine[];
  networks: Network[];
  services: CatalogEntry[];
  projects: CatalogEntry[];
  onChange: (machines: Machine[]) => void;
  onChangeServices: (services: CatalogEntry[]) => void;
  onChangeProjects: (projects: CatalogEntry[]) => void;
}) {
  const [selected, setSelected] = useState<number | undefined>(
    () => machines[0]?.id,
  );
  const machine = machines.find((item) => item.id === selected);
  const update = (patch: Partial<Machine>) =>
    onChange(
      machines.map((item) =>
        item.id === selected ? { ...item, ...patch } : item,
      ),
    );
  const move = (index: number, delta: number) => {
    const next = [...machines];
    [next[index], next[index + delta]] = [next[index + delta], next[index]];
    onChange(next);
  };
  const attachedCount = (id: number) =>
    services.filter((service) => service.machineId === id).length;
  const attachedProjectCount = (id: number) =>
    projects.filter((project) => project.machineId === id).length;
  const networkNames = (ids: number[]) =>
    networks
      .filter((network) => ids.includes(network.id))
      .map((network) => network.name)
      .join(", ");
  const toggleNetwork = (networkId: number, attached: boolean) => {
    if (!machine) return;
    const current = new Set(machine.networkIds ?? []);
    if (attached) current.add(networkId);
    else current.delete(networkId);
    update({
      networkIds: networks
        .filter((network) => current.has(network.id))
        .map((network) => network.id),
    });
  };
  // A machine cannot be routed through its own downstream machines without
  // creating a loop, so hide those choices in the uplink picker.
  const descendantIds = new Set<number>();
  if (machine) {
    const stack = machines
      .filter((item) => item.uplinkId === machine.id)
      .map((item) => item.id);
    while (stack.length) {
      const id = stack.pop()!;
      if (descendantIds.has(id)) continue;
      descendantIds.add(id);
      for (const item of machines)
        if (item.uplinkId === id) stack.push(item.id);
    }
  }
  const toggleService = (service: CatalogEntry, attached: boolean) => {
    if (!machine) return;
    onChangeServices(
      services.map((item) =>
        item.id === service.id
          ? { ...item, machineId: attached ? machine.id : undefined }
          : item,
      ),
    );
  };
  const toggleProject = (project: CatalogEntry, attached: boolean) => {
    if (!machine) return;
    onChangeProjects(
      projects.map((item) =>
        item.id === project.id
          ? { ...item, machineId: attached ? machine.id : undefined }
          : item,
      ),
    );
  };
  const listRef = useRef<HTMLDivElement>(null);
  const sortable = useSortableList({
    listRef,
    ids: machines.map((item) => String(item.id)),
    onReorder: (sourceId, targetId, position) =>
      onChange(
        reorderItems(
          machines,
          (item) => String(item.id),
          sourceId,
          targetId,
          position,
        ),
      ),
  });
  return (
    <>
      <div className="admin-section-heading">
        <div>
          <h2>Home network machines</h2>
          <p>
            Each machine appears in the LAN diagram. Select one to edit it,
            choose its uplink and link type, and attach the services it hosts.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            const id = Math.max(0, ...machines.map((item) => item.id)) + 1;
            onChange([
              ...machines,
              {
                id,
                name: "New machine",
                kind: "server",
                hostable: true,
                link: "lan",
                networkIds: [],
              },
            ]);
            setSelected(id);
          }}
        >
          <Plus size={16} /> Add machine
        </button>
      </div>
      <div className="admin-catalog">
        <div className="admin-entry-list" ref={listRef}>
          {!machines.length && (
            <p className="admin-empty">
              No machines yet. Add one for each computer, NAS, or server on
              your network.
            </p>
          )}
          {machines.map((item, index) => (
            <div
              className={`admin-entry admin-sortable-item ${selected === item.id ? "selected" : ""} ${sortableStateClass(sortable.drag, String(item.id))}`}
              key={item.id}
              data-sortable-id={String(item.id)}
            >
              <DragHandle
                id={String(item.id)}
                label={item.name}
                drag={sortable}
              />
              <button
                type="button"
                className="admin-entry-select"
                aria-pressed={selected === item.id}
                onClick={() => setSelected(item.id)}
              >
                <span className="admin-machine-glyph">
                  <MachineIcon kind={item.kind} className="h-5 w-5" />
                </span>
                <span>
                  {item.name}
                  <small>
                    {machineKindLabel(item.kind)}
                    {!machineHostable(item) && " · Not hostable"} ·{" "}
                    {attachedCount(item.id)}{" "}
                    {attachedCount(item.id) === 1 ? "service" : "services"}
                    {attachedProjectCount(item.id) > 0 &&
                      ` · ${attachedProjectCount(item.id)} ${
                        attachedProjectCount(item.id) === 1
                          ? "project"
                          : "projects"
                      }`}
                    {item.networkIds?.length
                      ? ` · ${networkNames(item.networkIds)}`
                      : ""}
                  </small>
                  {(item.uplinkId !== undefined ||
                    (item.link ?? "lan") !== "lan") && (
                    <small>
                      via {NETWORK_LINK_LABELS[item.link ?? "lan"]}
                      {item.uplinkId !== undefined &&
                        ` → ${machines.find((machineItem) => machineItem.id === item.uplinkId)?.name ?? "unknown"}`}
                    </small>
                  )}
                </span>
              </button>
              <div className="admin-order">
                <button
                  type="button"
                  aria-label={`Move ${item.name} up`}
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                >
                  <ArrowUp size={14} />
                </button>
                <button
                  type="button"
                  aria-label={`Move ${item.name} down`}
                  disabled={index === machines.length - 1}
                  onClick={() => move(index, 1)}
                >
                  <ArrowDown size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
        {machine ? (
          <section className="admin-editor" aria-label={`Edit ${machine.name}`}>
            <div className="admin-section-heading">
              <h3>Edit machine</h3>
              <span className="admin-tag">ID {machine.id}</span>
            </div>
            <Field label="Name">
              <input
                required
                maxLength={80}
                value={machine.name}
                onChange={(e) => update({ name: e.target.value })}
              />
            </Field>
            <div className="admin-grid">
              <Field
                label="Kind"
                hint="Use Cloud for managed deployment environments such as Vercel or Cloudflare Pages."
              >
                <select
                  value={machine.kind}
                  onChange={(e) =>
                    update({ kind: e.target.value as Machine["kind"] })
                  }
                >
                  {MACHINE_KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {machineKindLabel(kind)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field
                label="LAN IP or hostname"
                hint="Optional. Used for {host} in local URLs of hosted services and projects."
              >
                <input
                  maxLength={253}
                  value={machine.host ?? ""}
                  onChange={(e) =>
                    update({ host: e.target.value || undefined })
                  }
                  placeholder="192.168.1.20"
                />
              </Field>
            </div>
            <div className="admin-hostable">
              <label className="admin-check">
                <input
                  type="checkbox"
                  checked={machineHostable(machine)}
                  onChange={(e) =>
                    update({ hostable: e.target.checked })
                  }
                />
                <span>Hostable</span>
              </label>
              <small>
                Show the hosted count on the map node and list hosted services
                and projects in the map hover panel.
              </small>
            </div>
            <div className="admin-grid">
              <Field
                label="Uplink"
                hint="Direct machines connect to Internet (WAN). Pick another machine to route through an intermediate gateway or tunnel."
              >
                <select
                  value={machine.uplinkId ?? ""}
                  onChange={(e) =>
                    update({
                      uplinkId: e.target.value
                        ? Number(e.target.value)
                        : undefined,
                    })
                  }
                >
                  <option value="">{INTERNET_UPLINK_LABEL}</option>
                  {machines
                    .filter(
                      (item) =>
                        item.id !== machine.id &&
                        !descendantIds.has(item.id),
                    )
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                </select>
              </Field>
              <Field
                label="Link type"
                hint="How this machine reaches its uplink."
              >
                <select
                  value={machine.link ?? "lan"}
                  onChange={(e) =>
                    update({ link: e.target.value as Machine["link"] })
                  }
                >
                  {NETWORK_LINK_KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {NETWORK_LINK_LABELS[kind]}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <div>
              <h3>Networks on this machine</h3>
              <p>
                Ticked networks connect {machine.name} to their squares on the
                topology map. A machine can belong to more than one network.
              </p>
              <div className="admin-machine-services">
                {networks.length ? (
                  networks.map((network) => (
                    <label className="admin-check" key={network.id}>
                      <input
                        type="checkbox"
                        checked={(machine.networkIds ?? []).includes(network.id)}
                        onChange={(e) =>
                          toggleNetwork(network.id, e.target.checked)
                        }
                      />
                      <span>{network.name}</span>
                    </label>
                  ))
                ) : (
                  <p className="admin-empty">
                    No networks yet. Add one in the Networks tab first.
                  </p>
                )}
              </div>
            </div>
            <Field label="Description">
              <textarea
                maxLength={300}
                value={machine.description ?? ""}
                onChange={(e) =>
                  update({ description: e.target.value || undefined })
                }
                placeholder="What is this machine used for?"
              />
            </Field>
            <MachineAttachList
              kind="service"
              items={services}
              machine={machine}
              onToggle={toggleService}
            />
            <MachineAttachList
              kind="project"
              items={projects}
              machine={machine}
              onToggle={toggleProject}
            />
            <button
              type="button"
              className="danger"
              onClick={() => {
                if (
                  window.confirm(
                    `Delete ${machine.name}? Its services and projects stay on the dashboard as unassigned. This takes effect when you save.`,
                  )
                ) {
                  onChange(
                    machines
                      .filter((item) => item.id !== machine.id)
                      .map((item) =>
                        item.uplinkId === machine.id
                          ? { ...item, uplinkId: undefined }
                          : item,
                      ),
                  );
                  onChangeServices(
                    services.map((service) =>
                      service.machineId === machine.id
                        ? { ...service, machineId: undefined }
                        : service,
                    ),
                  );
                  onChangeProjects(
                    projects.map((project) =>
                      project.machineId === machine.id
                        ? { ...project, machineId: undefined }
                        : project,
                    ),
                  );
                  setSelected(undefined);
                }
              }}
            >
              <Trash2 size={15} />
              Delete machine
            </button>
          </section>
        ) : (
          machines.length > 0 && (
            <p className="admin-empty">
              Select a machine to edit its details or attach services.
            </p>
          )
        )}
      </div>
    </>
  );
}

function NetworkManager({
  networks,
  machines,
  onChange,
  onChangeMachines,
}: {
  networks: Network[];
  machines: Machine[];
  onChange: (networks: Network[]) => void;
  onChangeMachines: (machines: Machine[]) => void;
}) {
  const [selected, setSelected] = useState<number | undefined>(
    () => networks[0]?.id,
  );
  const network = networks.find((item) => item.id === selected);
  const update = (patch: Partial<Network>) =>
    onChange(
      networks.map((item) =>
        item.id === selected ? { ...item, ...patch } : item,
      ),
    );
  const move = (index: number, delta: number) => {
    const next = [...networks];
    [next[index], next[index + delta]] = [next[index + delta], next[index]];
    onChange(next);
  };
  const assignedCount = (id: number) =>
    machines.filter((machine) => (machine.networkIds ?? []).includes(id))
      .length;
  const listRef = useRef<HTMLDivElement>(null);
  const sortable = useSortableList({
    listRef,
    ids: networks.map((item) => String(item.id)),
    onReorder: (sourceId, targetId, position) =>
      onChange(
        reorderItems(
          networks,
          (item) => String(item.id),
          sourceId,
          targetId,
          position,
        ),
      ),
  });
  return (
    <>
      <div className="admin-section-heading">
        <div>
          <h2>Network groups</h2>
          <p>
            Group machines into networks. Each network appears on the topology
            map as a dashed square connected to its assigned machines. A
            machine may belong to several networks.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            const id = Math.max(0, ...networks.map((item) => item.id)) + 1;
            onChange([
              ...networks,
              { id, name: "New network", kind: "generic" },
            ]);
            setSelected(id);
          }}
        >
          <Plus size={16} /> Add network
        </button>
      </div>
      <div className="admin-catalog">
        <div className="admin-entry-list" ref={listRef}>
          {!networks.length && (
            <p className="admin-empty">
              No networks yet. Add one, then assign machines to it from the
              Machines tab.
            </p>
          )}
          {networks.map((item, index) => (
            <div
              className={`admin-entry admin-sortable-item ${selected === item.id ? "selected" : ""} ${sortableStateClass(sortable.drag, String(item.id))}`}
              key={item.id}
              data-sortable-id={String(item.id)}
            >
              <DragHandle
                id={String(item.id)}
                label={item.name}
                drag={sortable}
              />
              <button
                type="button"
                className="admin-entry-select"
                aria-pressed={selected === item.id}
                onClick={() => setSelected(item.id)}
              >
                <span className="admin-machine-glyph">
                  <NetworkKindIcon
                    kind={item.kind ?? "generic"}
                    className="h-5 w-5"
                  />
                </span>
                <span>
                  {item.name}
                  <small>
                    {assignedCount(item.id)}{" "}
                    {assignedCount(item.id) === 1 ? "machine" : "machines"} ·{" "}
                    {networkKindLabel(item.kind ?? "generic")}
                  </small>
                </span>
              </button>
              <div className="admin-order">
                <button
                  type="button"
                  aria-label={`Move ${item.name} up`}
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                >
                  <ArrowUp size={14} />
                </button>
                <button
                  type="button"
                  aria-label={`Move ${item.name} down`}
                  disabled={index === networks.length - 1}
                  onClick={() => move(index, 1)}
                >
                  <ArrowDown size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
        {network ? (
          <section className="admin-editor" aria-label={`Edit ${network.name}`}>
            <div className="admin-section-heading">
              <h3>Edit network</h3>
              <span className="admin-tag">ID {network.id}</span>
            </div>
            <Field label="Name">
              <input
                required
                maxLength={80}
                value={network.name}
                onChange={(e) => update({ name: e.target.value })}
              />
            </Field>
            <Field
              label="Type"
              hint="Icon and label shown on this network's square in the topology map."
            >
              <span className="admin-icon-picker">
                <span className="admin-machine-glyph">
                  <NetworkKindIcon
                    kind={network.kind ?? "generic"}
                    className="h-4 w-4"
                  />
                </span>
                <select
                  value={network.kind ?? "generic"}
                  onChange={(e) =>
                    update({ kind: e.target.value as Network["kind"] })
                  }
                >
                  {NETWORK_KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {NETWORK_KIND_LABELS[kind]}
                    </option>
                  ))}
                </select>
              </span>
            </Field>
            <Field label="Description">
              <textarea
                maxLength={300}
                value={network.description ?? ""}
                onChange={(e) =>
                  update({ description: e.target.value || undefined })
                }
                placeholder="What does this network group?"
              />
            </Field>
            <button
              type="button"
              className="danger"
              onClick={() => {
                if (
                  window.confirm(
                    `Delete ${network.name}? Its machines stay on the dashboard without this network. This takes effect when you save.`,
                  )
                ) {
                  onChange(
                    networks.filter((item) => item.id !== network.id),
                  );
                  onChangeMachines(
                    machines.map((machine) =>
                      (machine.networkIds ?? []).includes(network.id)
                        ? {
                            ...machine,
                            networkIds: (machine.networkIds ?? []).filter(
                              (id) => id !== network.id,
                            ),
                          }
                        : machine,
                    ),
                  );
                  setSelected(undefined);
                }
              }}
            >
              <Trash2 size={15} />
              Delete network
            </button>
          </section>
        ) : (
          networks.length > 0 && (
            <p className="admin-empty">
              Select a network to edit its details.
            </p>
          )
        )}
      </div>
    </>
  );
}

function MapLayoutEditor({
  machines,
  networks,
  services,
  projects,
  onChange,
}: {
  machines: Machine[];
  networks: Network[];
  services: CatalogEntry[];
  projects: CatalogEntry[];
  onChange: (machines: Machine[], networks: Network[]) => void;
}) {
  const canvasRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<
    | {
        kind: "machine" | "network";
        id: number;
        pointerId: number;
        rect: DOMRect;
        startClientX: number;
        startClientY: number;
        startX: number;
        startY: number;
        machines: Machine[];
        networks: Network[];
      }
    | undefined
  >(undefined);
  const [dragging, setDragging] = useState<string>();
  const layout = useMemo(
    () => resolveMapLayout(machines, networks),
    [machines, networks],
  );
  const visibleNetworks = useMemo(
    () => networks.filter((network) => networkHasMachines(network, machines)),
    [machines, networks],
  );
  const hostedCounts = useMemo(() => {
    const counts = new Map<number, number>();
    for (const entry of [...services, ...projects]) {
      if (!entry.enabled || entry.machineId === undefined) continue;
      counts.set(entry.machineId, (counts.get(entry.machineId) ?? 0) + 1);
    }
    return counts;
  }, [services, projects]);
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const center = () => {
      if (scroller.scrollWidth > scroller.clientWidth) {
        scroller.scrollLeft = (scroller.scrollWidth - scroller.clientWidth) / 2;
      }
    };
    center();
    let lastWidth = scroller.clientWidth;
    const observer = new ResizeObserver(() => {
      if (scroller.clientWidth === lastWidth) return;
      lastWidth = scroller.clientWidth;
      center();
    });
    observer.observe(scroller);
    return () => observer.disconnect();
  }, []);
  const limitPosition = (position: MapPosition) => {
    const clamped = clampMapPosition(position);
    return {
      x: Math.min(96, Math.max(4, clamped.x)),
      y: Math.min(94, Math.max(6, clamped.y)),
    };
  };
  const startDrag = (
    event: ReactPointerEvent<HTMLButtonElement>,
    kind: "machine" | "network",
    id: number,
  ) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const start = (
      kind === "machine" ? layout.machines : layout.networks
    ).get(id) ?? { x: 50, y: 50 };
    const frozen = withResolvedPositions(machines, networks);
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      kind,
      id,
      pointerId: event.pointerId,
      rect: canvas.getBoundingClientRect(),
      startClientX: event.clientX,
      startClientY: event.clientY,
      startX: start.x,
      startY: start.y,
      machines: frozen.machines,
      networks: frozen.networks,
    };
    setDragging(`${kind}-${id}`);
  };
  const moveDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const next = limitPosition({
      x:
        drag.startX +
        ((event.clientX - drag.startClientX) / drag.rect.width) * 100,
      y:
        drag.startY +
        ((event.clientY - drag.startClientY) / drag.rect.height) * 100,
    });
    const nextMachines =
      drag.kind === "machine"
        ? drag.machines.map((machine) =>
            machine.id === drag.id
              ? { ...machine, mapPosition: next }
              : machine,
          )
        : drag.machines;
    const nextNetworks =
      drag.kind === "network"
        ? drag.networks.map((network) =>
            network.id === drag.id
              ? { ...network, mapPosition: next }
              : network,
          )
        : drag.networks;
    dragRef.current = {
      ...drag,
      machines: nextMachines,
      networks: nextNetworks,
    };
    onChange(nextMachines, nextNetworks);
  };
  const endDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    dragRef.current = undefined;
    setDragging(undefined);
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
  };
  const nudge = (
    kind: "machine" | "network",
    id: number,
    dx: number,
    dy: number,
  ) => {
    const frozen = withResolvedPositions(machines, networks);
    const resolved = resolveMapLayout(frozen.machines, frozen.networks);
    const current = (
      kind === "machine" ? resolved.machines : resolved.networks
    ).get(id);
    if (!current) return;
    const next = limitPosition({ x: current.x + dx, y: current.y + dy });
    onChange(
      kind === "machine"
        ? frozen.machines.map((machine) =>
            machine.id === id ? { ...machine, mapPosition: next } : machine,
          )
        : frozen.machines,
      kind === "network"
        ? frozen.networks.map((network) =>
            network.id === id ? { ...network, mapPosition: next } : network,
          )
        : frozen.networks,
    );
  };
  const nodeHandlers = (kind: "machine" | "network", id: number) => ({
    onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) =>
      startDrag(event, kind, id),
    onPointerMove: moveDrag,
    onPointerUp: endDrag,
    onPointerCancel: endDrag,
    onKeyDown: (event: ReactKeyboardEvent<HTMLButtonElement>) => {
      const step = event.shiftKey ? 5 : 1.5;
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        nudge(kind, id, -step, 0);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        nudge(kind, id, step, 0);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        nudge(kind, id, 0, -step);
      } else if (event.key === "ArrowDown") {
        event.preventDefault();
        nudge(kind, id, 0, step);
      }
    },
  });
  const reset = () => {
    const strip = <T extends { mapPosition?: MapPosition }>(items: T[]) =>
      items.map((item) => {
        const next = { ...item };
        delete next.mapPosition;
        return next;
      });
    onChange(strip(machines), strip(networks));
  };
  return (
    <>
      <div className="admin-section-heading">
        <div>
          <h2>Map layout</h2>
          <p>
            Drag machines and networks to arrange the topology map, or focus a
            node and use the arrow keys. Positions publish when you save.
          </p>
        </div>
        <div className="admin-actions">
          <span className="admin-tag">
            {layout.custom ? "Custom layout" : "Automatic layout"}
          </span>
          <button type="button" onClick={reset} disabled={!layout.custom}>
            <RotateCcw size={14} /> Reset to automatic
          </button>
        </div>
      </div>
      <div ref={scrollRef} className="admin-map-scroll">
        <div
          ref={canvasRef}
          className="admin-map-canvas"
          aria-label="Map layout editor"
        >
          <svg
            className="admin-map-links"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {visibleNetworks.flatMap((network) => {
              const from = layout.networks.get(network.id) ?? { x: 50, y: 78 };
              return machines
                .filter((machine) =>
                  (machine.networkIds ?? []).includes(network.id),
                )
                .map((machine) => {
                  const to = layout.machines.get(machine.id) ?? {
                    x: 50,
                    y: 50,
                  };
                  return (
                    <line
                      key={`${network.id}-${machine.id}`}
                      x1={from.x}
                      y1={from.y}
                      x2={to.x}
                      y2={to.y}
                      stroke="rgba(34,211,238,0.45)"
                      strokeWidth="1.25"
                      strokeDasharray="3 5"
                      vectorEffect="non-scaling-stroke"
                    />
                  );
                });
            })}
            {machines.map((machine) => {
              const to = layout.machines.get(machine.id) ?? { x: 50, y: 50 };
              const from =
                (machine.uplinkId !== undefined
                  ? layout.machines.get(machine.uplinkId)
                  : undefined) ?? layout.wan;
              const style =
                LINK_STYLES[machine.link ?? "lan"] ?? LINK_STYLES.lan;
              return (
                <line
                  key={`uplink-${machine.id}`}
                  x1={from.x}
                  y1={from.y}
                  x2={to.x}
                  y2={to.y}
                  stroke={style.stroke}
                  strokeWidth={style.width}
                  strokeDasharray={style.dash}
                  vectorEffect="non-scaling-stroke"
                />
              );
            })}
          </svg>
          <div
            className="admin-map-wan"
            style={{ left: `${layout.wan.x}%`, top: `${layout.wan.y}%` }}
          >
            <span>
              <Globe size={18} /> {INTERNET_UPLINK_LABEL}
            </span>
            <span className="admin-map-wan-core" />
          </div>
          {machines.map((machine) => {
            const position = layout.machines.get(machine.id) ?? {
              x: 50,
              y: 50,
            };
            const key = `machine-${machine.id}`;
            return (
              <button
                key={key}
                type="button"
                {...nodeHandlers("machine", machine.id)}
                className={`admin-map-node admin-map-machine-node ${dragging === key ? "dragging" : ""}`}
                style={{ left: `${position.x}%`, top: `${position.y}%` }}
                aria-label={`Drag ${machine.name} machine position`}
                title={`Drag ${machine.name}`}
              >
                <span className="admin-map-machine-icon">
                  <span
                    className={`admin-map-machine-ring ${MACHINE_RINGS[machine.kind]}`}
                  >
                    <MachineIcon kind={machine.kind} className="h-7 w-7" />
                  </span>
                  {machineHostable(machine) && (
                    <span className="admin-map-badge">
                      {hostedCounts.get(machine.id) ?? 0}
                    </span>
                  )}
                </span>
                <span className="admin-map-label">{machine.name}</span>
                <small>{machineKindLabel(machine.kind)}</small>
              </button>
            );
          })}
          {visibleNetworks.map((network) => {
            const position = layout.networks.get(network.id) ?? {
              x: 50,
              y: 78,
            };
            const key = `network-${network.id}`;
            const connected = machines.filter((machine) =>
              (machine.networkIds ?? []).includes(network.id),
            ).length;
            return (
              <button
                key={key}
                type="button"
                {...nodeHandlers("network", network.id)}
                className={`admin-map-node admin-map-network-node ${dragging === key ? "dragging" : ""}`}
                style={{ left: `${position.x}%`, top: `${position.y}%` }}
                aria-label={`Drag ${network.name} network position`}
                title={`Drag ${network.name}`}
              >
                <span className="admin-map-network-icon">
                  <span className="admin-map-network-box">
                    <NetworkKindIcon
                      kind={network.kind ?? "generic"}
                      className="h-8 w-8"
                    />
                  </span>
                  <span className="admin-map-badge">{connected}</span>
                </span>
                <span className="admin-map-label">{network.name}</span>
                <small>{networkKindLabel(network.kind ?? "generic")}</small>
              </button>
            );
          })}
          {!machines.length && (
            <p className="admin-map-empty">
              Add machines and networks in their tabs, then arrange them here.
            </p>
          )}
        </div>
      </div>
      <p className="admin-note">
        Positions are saved as percentages of the map canvas. On every screen,
        the topology map renders that layout on a 64rem × 38rem canvas with
        matching node sizes and spacing, panning horizontally when space is
        narrow.
      </p>
    </>
  );
}

function EntryEditor({
  entries,
  onChange,
  icons,
  onUploadIcon,
  kind,
  categories = [],
  onChangeCategories,
  machines = [],
}: {
  entries: CatalogEntry[];
  onChange: (entries: CatalogEntry[]) => void;
  icons: string[];
  onUploadIcon: (file: File) => Promise<string>;
  kind: "service" | "project";
  categories?: string[];
  onChangeCategories?: (next: string[]) => void;
  machines?: Machine[];
}) {
  const [selected, setSelected] = useState<number>();
  const [search, setSearch] = useState("");
  const entry = entries.find((item) => item.id === selected);
  const tagSuggestions = [
    ...new Map(
      [
        ...entries.flatMap((item) => [
          ...(item.tags ?? []),
          ...(item.category ? [item.category] : []),
        ]),
        ...PROJECT_TAG_SUGGESTIONS,
      ].map((tag) => [tag.toLowerCase(), tag] as const),
    ).values(),
  ];
  const update = (patch: Partial<CatalogEntry>) =>
    onChange(
      entries.map((item) =>
        item.id === selected ? { ...item, ...patch } : item,
      ),
    );
  const searchText = search.toLowerCase();
  const visibleEntries = entries.filter((item) =>
    `${item.title} ${item.description} ${item.category} ${(item.tags ?? []).join(" ")} ${item.port}`
      .toLowerCase()
      .includes(searchText),
  );
  const listRef = useRef<HTMLDivElement>(null);
  const sortable = useSortableList({
    listRef,
    ids: visibleEntries.map((item) => String(item.id)),
    onReorder: (sourceId, targetId, position) =>
      onChange(
        reorderItems(
          entries,
          (item) => String(item.id),
          sourceId,
          targetId,
          position,
        ),
      ),
  });
  const move = (visibleIndex: number, delta: number) => {
    const source = visibleEntries[visibleIndex];
    const target = visibleEntries[visibleIndex + delta];
    if (!source || !target) return;
    onChange(
      reorderItems(
        entries,
        (item) => String(item.id),
        String(source.id),
        String(target.id),
        delta < 0 ? "before" : "after",
      ),
    );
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
          placeholder="Name, description, category, tags, or port"
        />
      </Field>
      <div className="admin-catalog">
        <div className="admin-entry-list" ref={listRef}>
          {!entries.length && (
            <p className="admin-empty">
              No {kind}s yet. Add your first one or import an existing catalog
              in Backup.
            </p>
          )}
          {entries.length > 0 && !visibleEntries.length && (
            <p className="admin-empty">No matching entries.</p>
          )}
          {visibleEntries.map((item, index) => (
            <div
              className={`admin-entry admin-sortable-item ${selected === item.id ? "selected" : ""} ${sortableStateClass(sortable.drag, String(item.id))}`}
              key={item.id}
              data-sortable-id={String(item.id)}
            >
              <DragHandle
                id={String(item.id)}
                label={item.title}
                drag={sortable}
              />
              <button
                type="button"
                className="admin-entry-select"
                aria-pressed={selected === item.id}
                onClick={() => setSelected(item.id)}
              >
                <img src={iconUrl(item.icon)} alt="" />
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
                  disabled={index === visibleEntries.length - 1}
                  onClick={() => move(index, 1)}
                >
                  <ArrowDown size={14} />
                </button>
              </div>
            </div>
          ))}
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
              <Field label={kind === "service" ? "Deployment" : "Category"}>
                <select
                  value={entry.category ?? ""}
                  onChange={(e) => update({ category: e.target.value || undefined })}
                >
                  <option value="">Other</option>
                  {[
                    ...new Set([
                      ...categories,
                      ...entries
                        .map((item) => item.category)
                        .filter((item): item is string => Boolean(item)),
                    ]),
                  ].map((item) => (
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
            {kind === "project" && (
              <ProjectTagsField
                key={entry.id}
                tags={entry.tags ?? []}
                suggestions={tagSuggestions}
                onChange={(tags) =>
                  update({ tags: tags.length ? tags : undefined })
                }
              />
            )}
            <Field
              label="Machine"
              hint={`Hosts this ${kind} on a machine page and groups it under that machine. Unassigned ${kind}s stay in the catalog only.`}
            >
              <select
                value={entry.machineId ?? ""}
                onChange={(e) =>
                  update({
                    machineId: e.target.value
                      ? Number(e.target.value)
                      : undefined,
                  })
                }
              >
                <option value="">Unassigned</option>
                {machines.map((machine) => (
                  <option key={machine.id} value={machine.id}>
                    {machine.name}
                  </option>
                ))}
              </select>
            </Field>
            <IconPicker
              label="Icon"
              value={entry.icon}
              icons={icons}
              onChange={(icon) => update({ icon })}
              onUpload={onUploadIcon}
            />
            <Field
              label="Local URL (private)"
              hint="Use {host} for the hosting machine's LAN IP or hostname; falls back to the dashboard hostname."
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

function MonitoringEntriesList({
  title,
  entries,
  live,
}: {
  title: string;
  entries: MonitoringPreviewEntry[];
  live: boolean;
}) {
  return (
    <section className="admin-monitoring-group" aria-label={title}>
      <h4>
        {title} <span className="admin-tag">{entries.length}</span>
      </h4>
      {entries.length ? (
        <ul className="admin-monitoring-list">
          {entries.map((entry) => (
            <li key={entry.id}>
              <div>
                <strong>
                  {entry.title}
                  {!entry.enabled ? " (disabled)" : ""}
                </strong>
                {entry.monitorStatus && (
                  <small>
                    Uptime Kuma monitor: {entry.monitorStatus.monitor}
                  </small>
                )}
              </div>
              {!entry.enabled ? (
                <span className="admin-monitoring-none">Disabled</span>
              ) : entry.monitorStatus ? (
                <MonitorStatusBadge status={entry.monitorStatus} />
              ) : (
                <span className="admin-monitoring-none">
                  {live ? "No monitor matched" : "Not monitored"}
                </span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="admin-empty">No {title.toLowerCase()} configured.</p>
      )}
    </section>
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
  const [monitoringPreview, setMonitoringPreview] =
    useState<MonitoringPreview>();
  const dirty = JSON.stringify(record?.config) !== JSON.stringify(draft);
  const linksListRef = useRef<HTMLDivElement>(null);
  const linksSortable = useSortableList({
    listRef: linksListRef,
    ids: (draft?.links ?? []).map((_, index) => String(index)),
    onReorder: (sourceId, targetId, position) => {
      if (!draft) return;
      const links = moveItem(
        draft.links,
        Number(sourceId),
        Number(targetId),
        position,
      );
      if (links !== draft.links) setDraft({ ...draft, links });
    },
  });

  const fail = useCallback((error: unknown) => {
    setError(error instanceof Error ? error.message : "Request failed.");
    if (error instanceof ApiError && error.status === 401) {
      setSession({ authenticated: false, configured: true });
      setRecord(undefined);
      setDraft(undefined);
      setPreview(undefined);
      setHistory([]);
      setMonitoringPreview(undefined);
    }
  }, []);
  const uploadIcon = useCallback(
    async (file: File) => {
      setError("");
      setNotice("");
      try {
        if (file.size > MAX_ICON_BYTES)
          throw new Error(
            `Choose an SVG or PNG icon smaller than ${MAX_ICON_BYTES / 1024} KB.`,
          );
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () =>
            reject(new Error("Could not read the icon file."));
          reader.readAsDataURL(file);
        });
        const separator = dataUrl.indexOf(",");
        if (separator === -1) throw new Error("Could not read the icon file.");
        const result = await api<{ name: string }>("/admin/icons", "POST", {
          filename: file.name,
          data: dataUrl.slice(separator + 1),
        });
        setIcons((current) =>
          current.includes(result.name) ? current : [...current, result.name],
        );
        setNotice(`Uploaded ${result.name}. Save changes to use it.`);
        return result.name;
      } catch (error) {
        fail(error);
        throw error;
      }
    },
    [fail],
  );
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
  const loadMonitoring = useCallback(
    () =>
      api<MonitoringPreview>("/admin/monitoring")
        .then(setMonitoringPreview)
        .catch(fail),
    [fail],
  );
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (session?.authenticated && tab === "Monitoring")
      void loadMonitoring();
  }, [session?.authenticated, tab, record?.revision, loadMonitoring]);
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
      notifyDashboardUpdated();
      setNotice("Saved. Open dashboards refresh automatically.");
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
  const setUptimeKuma = (
    patch: Partial<DashboardConfig["monitoring"]["uptimeKuma"]>,
  ) => {
    if (draft)
      setDraft({
        ...draft,
        monitoring: {
          ...draft.monitoring,
          uptimeKuma: { ...draft.monitoring.uptimeKuma, ...patch },
        },
      });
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
            Manage this home network dashboard. Private data stays behind
            sign-in.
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
                  setMonitoringPreview(undefined);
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
          <span>
            Changes publish when you save; private entries stay behind sign-in.
          </span>
        </div>
        <nav className="admin-tabs" aria-label="Admin sections">
          {(
            [
              "General",
              "Machines",
              "Networks",
              "Map",
              "Services",
              "Projects",
              "Links",
              "Monitoring",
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
              {item === "Machines" && (
                <span>{draft.machines?.length ?? 0}</span>
              )}
              {item === "Networks" && (
                <span>{draft.networks?.length ?? 0}</span>
              )}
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
                    <h2>Dashboard identity</h2>
                    <p>
                      The name and branding visitors see at the top of the
                      dashboard.
                    </p>
                  </div>
                  <img
                    className="admin-logo"
                    src={iconUrl(settings.logo)}
                    alt="Current dashboard logo"
                  />
                </div>
                <div className="admin-grid">
                  <Field label="Dashboard name">
                    <input
                      required
                      maxLength={80}
                      value={settings.name}
                      onChange={(e) => setting("name", e.target.value)}
                      placeholder="Home Network"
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
                    placeholder="What runs on this home network?"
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
                    onUpload={uploadIcon}
                  />
                  <IconPicker
                    label="Favicon"
                    value={settings.favicon}
                    icons={icons}
                    onChange={(value) => setting("favicon", value)}
                    onUpload={uploadIcon}
                  />
                </div>
              </>
            )}
            {tab === "Machines" && (
              <MachineManager
                machines={draft.machines ?? []}
                networks={draft.networks ?? []}
                services={draft.services}
                projects={draft.projects}
                onChange={(machines) =>
                  setDraft((current) =>
                    current ? { ...current, machines } : current,
                  )
                }
                onChangeServices={(services) =>
                  setDraft((current) =>
                    current ? { ...current, services } : current,
                  )
                }
                onChangeProjects={(projects) =>
                  setDraft((current) =>
                    current ? { ...current, projects } : current,
                  )
                }
              />
            )}
            {tab === "Networks" && (
              <NetworkManager
                networks={draft.networks ?? []}
                machines={draft.machines ?? []}
                onChange={(networks) =>
                  setDraft((current) =>
                    current ? { ...current, networks } : current,
                  )
                }
                onChangeMachines={(machines) =>
                  setDraft((current) =>
                    current ? { ...current, machines } : current,
                  )
                }
              />
            )}
            {tab === "Map" && (
              <MapLayoutEditor
                machines={draft.machines ?? []}
                networks={draft.networks ?? []}
                services={draft.services}
                projects={draft.projects}
                onChange={(machines, networks) =>
                  setDraft((current) =>
                    current ? { ...current, machines, networks } : current,
                  )
                }
              />
            )}
            {(tab === "Services" || tab === "Projects") && (
              <EntryEditor
                key={tab}
                kind={tab === "Services" ? "service" : "project"}
                entries={tab === "Services" ? draft.services : draft.projects}
                icons={icons}
                onUploadIcon={uploadIcon}
                categories={draft.categories ?? []}
                machines={draft.machines ?? []}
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
                <div className="admin-link-list" ref={linksListRef}>
                  {draft.links.map((link, index) => (
                    <div
                      className={`admin-link-row admin-sortable-item ${sortableStateClass(linksSortable.drag, String(index))}`}
                      key={index}
                      data-sortable-id={String(index)}
                    >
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
                        <DragHandle
                          id={String(index)}
                          label={link.name || `link ${index + 1}`}
                          drag={linksSortable}
                        />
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
                </div>
              </>
            )}
            {tab === "Monitoring" && (
              <>
                <div className="admin-section-heading">
                  <div>
                    <h2>Uptime Kuma monitoring</h2>
                    <p>
                      Read monitor states from a public Uptime Kuma status page
                      and show them on service and project cards.
                    </p>
                  </div>
                </div>
                <label className="admin-check">
                  <input
                    type="checkbox"
                    checked={draft.monitoring.uptimeKuma.enabled}
                    onChange={(e) =>
                      setUptimeKuma({ enabled: e.target.checked })
                    }
                  />
                  Show Uptime Kuma monitor statuses
                </label>
                <div className="admin-grid">
                  <Field
                    label="Uptime Kuma URL"
                    hint="Base URL of the Uptime Kuma instance, e.g. https://status.example.com. Pasting a full /status/<slug> page URL fills both fields."
                  >
                    <input
                      value={draft.monitoring.uptimeKuma.url}
                      onChange={(e) => {
                        const parsed = parseUptimeKumaStatusPageUrl(
                          e.target.value,
                        );
                        if (parsed) setUptimeKuma(parsed);
                        else setUptimeKuma({ url: e.target.value });
                      }}
                      placeholder="https://status.example.com"
                    />
                  </Field>
                  <Field
                    label="Status page slug"
                    hint="Slug from the public status page URL, e.g. default or homelab."
                  >
                    <input
                      value={draft.monitoring.uptimeKuma.slug}
                      onChange={(e) => setUptimeKuma({ slug: e.target.value })}
                      placeholder="default"
                    />
                  </Field>
                </div>
                <p className="admin-note">
                  Public status-page monitors are matched to services and
                  projects by URL or by monitor name (case-insensitive) against
                  entry titles. Results are cached on the server for 30 seconds.
                  Private entries keep their status hidden with the entry.
                </p>
                <div className="admin-monitoring-preview">
                  <div className="admin-section-heading">
                    <div>
                      <h3>Service monitoring labels</h3>
                      <p>
                        Saved Uptime Kuma labels for services and projects. Save
                        changes before refreshing this preview.
                      </p>
                    </div>
                  </div>
                  {!monitoringPreview ? (
                    <p className="admin-empty">Reading monitoring labels…</p>
                  ) : (
                    <>
                      {(!monitoringPreview.enabled ||
                        !monitoringPreview.configured) && (
                        <p className="admin-note">
                          Monitoring is disabled or missing its URL or slug. Save
                          a valid URL and slug to read labels from Uptime Kuma.
                        </p>
                      )}
                      {monitoringPreview.enabled &&
                        monitoringPreview.configured &&
                        monitoringPreview.monitors.length === 0 && (
                          <p className="admin-note">
                            No public monitors were returned. Check the Uptime
                            Kuma URL, slug, and that the status page is published.
                          </p>
                        )}
                      {monitoringPreview.enabled &&
                        monitoringPreview.configured && (
                          <p className="admin-monitoring-summary">
                            {monitoringPreview.monitors.length}{" "}
                            {monitoringPreview.monitors.length === 1
                              ? "public monitor"
                              : "public monitors"}{" "}
                            read from Uptime Kuma
                          </p>
                        )}
                      <MonitoringEntriesList
                        title="Services"
                        entries={monitoringPreview.services}
                        live={
                          monitoringPreview.enabled &&
                          monitoringPreview.configured
                        }
                      />
                      <MonitoringEntriesList
                        title="Projects"
                        entries={monitoringPreview.projects}
                        live={
                          monitoringPreview.enabled &&
                          monitoringPreview.configured
                        }
                      />
                    </>
                  )}
                </div>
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
                      This replaces all settings, links, machines, networks,
                      services, and projects on{" "}
                      <strong>{record.config.settings.name}</strong>. The
                      instance ID and administrator stay unchanged.
                    </p>
                    <p>
                      Name: <strong>{preview.settings.name}</strong> ·{" "}
                      {preview.machines?.length ?? 0} machines ·{" "}
                      {preview.networks?.length ?? 0} networks ·{" "}
                      {preview.services.length} services ·{" "}
                      {preview.projects.length} projects ·{" "}
                      {preview.links.length} public links
                    </p>
                    <p>Review every URL and visibility before saving.</p>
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
                <p className="admin-instance">
                  Instance ID: <code>{record.instanceId}</code>
                </p>
              </>
            )}
          </fieldset>
        </form>
      </div>
    </main>
  );
}
