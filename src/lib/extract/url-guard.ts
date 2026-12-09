import { isIP } from "node:net";

/** Expand an IPv6 address into 8 numeric groups. Returns null if unparseable. */
function ipv6Groups(ip: string): number[] | null {
  let addr = ip.toLowerCase().split("%")[0];
  // Embedded dotted IPv4 tail (e.g. ::ffff:127.0.0.1)
  const v4tail = addr.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (v4tail) {
    const o = v4tail[1].split(".").map(Number);
    if (o.some((n) => n > 255)) return null;
    addr = addr.slice(0, -v4tail[1].length) +
      ((o[0] << 8) | o[1]).toString(16) + ":" + ((o[2] << 8) | o[3]).toString(16);
  }
  const halves = addr.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? head.length !== 8 : missing < 0) return null;
  const all = [...head, ...Array(halves.length === 2 ? missing : 0).fill("0"), ...tail];
  const nums = all.map((g) => parseInt(g || "0", 16));
  return nums.length === 8 && nums.every((n) => Number.isInteger(n) && n >= 0 && n <= 0xffff) ? nums : null;
}

function isPrivateIpv4(a: number, b: number, c: number): boolean {
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // carrier-grade NAT
  if (a === 169 && b === 254) return true; // link-local, cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && c === 0) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a >= 224) return true; // multicast + reserved + broadcast
  return false;
}

/** True for any address that must never be fetched (private, loopback, link-local, reserved). Unparseable input is treated as private. */
export function isPrivateIp(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) {
    const [a, b, c] = ip.split(".").map(Number);
    return isPrivateIpv4(a, b, c);
  }
  if (kind === 6) {
    const g = ipv6Groups(ip);
    if (!g) return true;
    if (g.every((n) => n === 0)) return true; // ::
    if (g.slice(0, 7).every((n) => n === 0) && g[7] === 1) return true; // ::1
    if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
    if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((g[0] & 0xff00) === 0xff00) return true; // multicast
    const v4 = (hi: number, lo: number) => isPrivateIpv4(hi >> 8, hi & 255, lo >> 8);
    if (g.slice(0, 5).every((n) => n === 0) && g[5] === 0xffff) return v4(g[6], g[7]); // ::ffff:a.b.c.d
    if (g[0] === 0x64 && g[1] === 0xff9b) return v4(g[6], g[7]); // NAT64
    if (g[0] === 0x2002) return v4(g[1], g[2]); // 6to4
    return false;
  }
  return true;
}

export class UnsafeUrlError extends Error {}

/** Validate a user-supplied URL before any network access. */
export function assertPublicHttpUrl(input: string): URL {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new UnsafeUrlError("That doesn't look like a valid URL.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:")
    throw new UnsafeUrlError("Only http and https links are supported.");
  if (url.username || url.password) throw new UnsafeUrlError("Links with embedded credentials are not allowed.");
  if (url.port && url.port !== "80" && url.port !== "443")
    throw new UnsafeUrlError("Only the standard web ports (80 and 443) are allowed.");
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal"))
    throw new UnsafeUrlError("Local and internal addresses are not allowed.");
  if (isIP(host) && isPrivateIp(host)) throw new UnsafeUrlError("Private network addresses are not allowed.");
  url.hash = "";
  return url;
}
