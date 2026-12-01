// Classify the connecting client's address so the dashboard can decide
// whether local-only services exist for this viewer. Express derives req.ip
// from the socket, or from X-Forwarded-For when TRUSTED_PROXIES is set — a
// spoofable header must never be trusted from an untrusted proxy.
//
// "Local" here means the home LAN (loopback, RFC 1918, link-local) or a
// Tailscale network (its CGNAT range and unique-local addresses).

export function isLocalNetwork(ip: string | undefined): boolean {
  if (!ip) return false;
  // Express may report IPv4-mapped IPv6 ("::ffff:192.168.1.5"); strip it,
  // plus any IPv6 zone suffix.
  const address = ip.replace(/^::ffff:/, "").split("%")[0].toLowerCase();
  if (address === "::1") return true;
  if (address.includes(":")) {
    // Unique-local fc00::/7 covers Tailscale's fd7a:115c:a1e0::/48,
    // link-local fe80::/10 covers directly attached hosts.
    return /^f[cd]/.test(address) || /^fe[89ab]/.test(address);
  }
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return false;
  }
  const [first, second] = parts;
  if (first === 127) return true; // loopback
  if (first === 10) return true; // 10/8
  if (first === 192 && second === 168) return true; // 192.168/16
  if (first === 172 && second >= 16 && second <= 31) return true; // 172.16/12
  if (first === 100 && second >= 64 && second <= 127) return true; // 100.64/10 Tailscale
  if (first === 169 && second === 254) return true; // link-local
  return false;
}
