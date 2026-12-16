import {
  Network as NetworkIcon,
  Router,
  ShieldCheck,
  Waypoints,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { NetworkKind } from "../data/catalog-shared.ts";

const ICONS: Record<NetworkKind, LucideIcon> = {
  generic: NetworkIcon,
  router: Router,
  tailscale: Waypoints,
  warp: ShieldCheck,
};

export function NetworkKindIcon({
  kind,
  className,
}: {
  kind: NetworkKind;
  className?: string;
}) {
  const Icon = ICONS[kind] ?? NetworkIcon;
  return <Icon className={className} aria-hidden="true" />;
}
