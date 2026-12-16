// Network addresses are shown only in the admin board.
export type NetworkInfo = Record<
  "lanIPv4" | "tailscaleIPv4" | "publicIPv4",
  string | null
> & { observedAt?: string };
