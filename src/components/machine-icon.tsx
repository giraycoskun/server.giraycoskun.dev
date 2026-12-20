import {
  Box,
  Cloud,
  Cpu,
  HardDrive,
  Laptop,
  Monitor,
  Network,
  Printer,
  Router,
  Server,
  Smartphone,
  Tablet,
  Tv,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { MachineKind } from "../data/catalog-shared.ts";

const ICONS: Record<MachineKind, LucideIcon> = {
  server: Server,
  desktop: Monitor,
  laptop: Laptop,
  nas: HardDrive,
  phone: Smartphone,
  tablet: Tablet,
  tv: Tv,
  router: Router,
  gateway: Network,
  cloud: Cloud,
  iot: Cpu,
  printer: Printer,
  other: Box,
};

export function MachineIcon({
  kind,
  className,
}: {
  kind: MachineKind;
  className?: string;
}) {
  const Icon = ICONS[kind] ?? Box;
  return <Icon className={className} aria-hidden="true" />;
}
