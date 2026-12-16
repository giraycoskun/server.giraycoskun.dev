import type {
  Machine,
  MapPosition,
  Network,
} from "./catalog-shared.ts";

export type MapLayout = {
  custom: boolean;
  wan: MapPosition;
  machines: Map<number, MapPosition>;
  networks: Map<number, MapPosition>;
};

const round = (value: number) => Math.round(value * 10) / 10;

export function clampMapPosition(position: MapPosition): MapPosition {
  return {
    x: round(Math.min(100, Math.max(0, position.x))),
    y: round(Math.min(100, Math.max(0, position.y))),
  };
}

function spread(
  ids: number[],
  {
    minX,
    maxX,
    minY,
    maxY,
    maxColumns,
  }: {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    maxColumns: number;
  },
) {
  const positions = new Map<number, MapPosition>();
  if (!ids.length) return positions;
  const columns = Math.min(maxColumns, ids.length);
  const rows = Math.ceil(ids.length / columns);
  ids.forEach((id, index) => {
    const row = Math.floor(index / columns);
    const rowStart = row * columns;
    const rowCount = Math.min(columns, ids.length - rowStart);
    const column = index - rowStart;
    const x =
      rowCount === 1
        ? (minX + maxX) / 2
        : minX + ((maxX - minX) * column) / (rowCount - 1);
    const y =
      rows === 1
        ? (minY + maxY) / 2
        : minY + ((maxY - minY) * row) / (rows - 1);
    positions.set(id, { x: round(x), y: round(y) });
  });
  return positions;
}

function ellipsePosition(index: number, count: number): MapPosition {
  if (count <= 1) return { x: 50, y: 84 };
  if (count === 2)
    return index === 0 ? { x: 28, y: 82 } : { x: 72, y: 82 };
  const angle = 300 + (index * 300) / (count - 1);
  const radians = (angle * Math.PI) / 180;
  return {
    x: round(50 + 38 * Math.cos(radians)),
    y: round(53 + 31 * Math.sin(radians)),
  };
}

// Stable fallback for nodes added after a custom layout was saved, so the
// admin preview and anonymous dashboard agree without relying on array order.
function fallbackPosition(id: number, kind: "machine" | "network"): MapPosition {
  const hash = Math.imul(id, 2654435761) >>> 0;
  return {
    x: 12 + (hash % 77),
    y: kind === "machine" ? 28 + ((hash >>> 8) % 34) : 68 + ((hash >>> 8) % 18),
  };
}

export function networkHasMachines(network: Network, machines: Machine[]) {
  return machines.some((machine) =>
    (machine.networkIds ?? []).includes(network.id),
  );
}

export function resolveMapLayout(
  machines: Machine[],
  networks: Network[],
): MapLayout {
  const hasNetworks = networks.some((network) =>
    networkHasMachines(network, machines),
  );
  const custom =
    machines.some((machine) => machine.mapPosition !== undefined) ||
    networks.some((network) => network.mapPosition !== undefined);
  const wan = { x: 50, y: hasNetworks ? 13 : 53 };
  const machinePositions = new Map<number, MapPosition>();
  const networkPositions = new Map<number, MapPosition>();
  if (custom) {
    for (const machine of machines)
      machinePositions.set(
        machine.id,
        machine.mapPosition
          ? clampMapPosition(machine.mapPosition)
          : fallbackPosition(machine.id, "machine"),
      );
    for (const network of networks)
      networkPositions.set(
        network.id,
        network.mapPosition
          ? clampMapPosition(network.mapPosition)
          : fallbackPosition(network.id, "network"),
      );
    return {
      custom,
      wan,
      machines: machinePositions,
      networks: networkPositions,
    };
  }
  if (hasNetworks) {
    for (const [id, position] of spread(
      machines.map((machine) => machine.id),
      { minX: 18, maxX: 82, minY: 34, maxY: 48, maxColumns: 4 },
    ))
      machinePositions.set(id, position);
    for (const [id, position] of spread(
      networks.map((network) => network.id),
      { minX: 14, maxX: 86, minY: 72, maxY: 82, maxColumns: 4 },
    ))
      networkPositions.set(id, position);
  } else {
    machines.forEach((machine, index) =>
      machinePositions.set(
        machine.id,
        ellipsePosition(index, machines.length),
      ),
    );
    for (const [id, position] of spread(
      networks.map((network) => network.id),
      { minX: 14, maxX: 86, minY: 74, maxY: 82, maxColumns: 4 },
    ))
      networkPositions.set(id, position);
  }
  return { custom, wan, machines: machinePositions, networks: networkPositions };
}

// Write every node's resolved position into the config. The admin editor
// calls this when a drag starts so the whole layout freezes together.
export function withResolvedPositions(
  machines: Machine[],
  networks: Network[],
): { machines: Machine[]; networks: Network[] } {
  const layout = resolveMapLayout(machines, networks);
  return {
    machines: machines.map((machine) => ({
      ...machine,
      mapPosition:
        layout.machines.get(machine.id) ??
        fallbackPosition(machine.id, "machine"),
    })),
    networks: networks.map((network) => ({
      ...network,
      mapPosition:
        layout.networks.get(network.id) ??
        fallbackPosition(network.id, "network"),
    })),
  };
}
