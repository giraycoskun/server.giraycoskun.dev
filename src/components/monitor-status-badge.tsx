import type {
  MonitorState,
  MonitorStatus,
} from "../data/catalog-shared.ts";

const MONITOR_STATUS_STYLES: Record<
  MonitorState,
  { label: string; bg: string; border: string; dot: string }
> = {
  up: {
    label: "Up",
    bg: "bg-emerald-600/20",
    border: "border-emerald-500/40",
    dot: "bg-emerald-400",
  },
  down: {
    label: "Down",
    bg: "bg-red-600/20",
    border: "border-red-500/40",
    dot: "bg-red-400",
  },
  pending: {
    label: "Pending",
    bg: "bg-amber-600/20",
    border: "border-amber-500/40",
    dot: "bg-amber-300",
  },
  maintenance: {
    label: "Maintenance",
    bg: "bg-sky-600/20",
    border: "border-sky-500/40",
    dot: "bg-sky-300",
  },
};

export function MonitorStatusBadge({ status }: { status: MonitorStatus }) {
  const style = MONITOR_STATUS_STYLES[status.state];
  return (
    <span
      title={`Uptime Kuma monitor: ${status.monitor}`}
      className={`inline-flex items-center gap-2 rounded-full border px-2.5 py-1 text-xs text-white ${style.bg} ${style.border}`}
    >
      <span className={`h-2 w-2 rounded-full ${style.dot}`} />
      {style.label}
    </span>
  );
}
