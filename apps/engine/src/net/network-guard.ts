import { lookup as dnsLookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

const blocked = new BlockList();

const ipv4Ranges: [string, number][] = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
];

const ipv6Ranges: [string, number][] = [
  ["::", 96],
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
];

for (const [address, prefix] of ipv4Ranges) blocked.addSubnet(address, prefix, "ipv4");
for (const [address, prefix] of ipv6Ranges) blocked.addSubnet(address, prefix, "ipv6");

function canonicalIpv6(address: string): string {
  try {
    return new URL(`http://[${address}]/`).hostname.slice(1, -1);
  } catch {
    return address.toLowerCase();
  }
}

function embeddedIpv4(address: string): string | null {
  const lower = canonicalIpv6(address);
  const dotted = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(lower);
  if (dotted?.[1]) return dotted[1];
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
  if (hex?.[1] && hex[2]) {
    const high = Number.parseInt(hex[1], 16);
    const low = Number.parseInt(hex[2], 16);
    return [high >> 8, high & 255, low >> 8, low & 255].join(".");
  }
  return null;
}

export function isPublicAddress(input: string): boolean {
  const address = input.replace(/^\[|\]$/g, "").split("%")[0] ?? "";
  const family = isIP(address);
  if (family === 4) return !blocked.check(address, "ipv4");
  if (family === 6) {
    const mapped = embeddedIpv4(address);
    if (mapped) return isPublicAddress(mapped);
    return !blocked.check(address, "ipv6");
  }
  return false;
}

const internalSuffixes = [
  ".localhost",
  ".local",
  ".internal",
  ".intranet",
  ".lan",
  ".home.arpa",
  ".svc",
  ".cluster.local",
];

export function isInternalHostname(input: string): boolean {
  const host = input.toLowerCase().replace(/\.$/, "");
  if (isIP(host.replace(/^\[|\]$/g, ""))) return false;
  if (!host.includes(".")) return true;
  return internalSuffixes.some((suffix) => host.endsWith(suffix));
}

export type ResolvedTarget = { host: string; address: string; family: 4 | 6; public: boolean };

export type Lookup = (host: string) => Promise<{ address: string; family: number }[]>;

export const systemLookup: Lookup = (host) => dnsLookup(host, { all: true, verbatim: true });

export class BlockedAddressError extends Error {
  readonly code = "EBLOCKEDADDRESS";
  constructor(host: string) {
    super(`${host} is not a public address`);
    this.name = "BlockedAddressError";
  }
}

export type PublicAddress = { address: string; family: 4 | 6 };

export async function publicAddresses(host: string, lookup: Lookup = systemLookup): Promise<PublicAddress[]> {
  const bare = host.replace(/^\[|\]$/g, "");
  const literal = isIP(bare);
  if (literal) {
    if (!isPublicAddress(bare)) throw new BlockedAddressError(bare);
    return [{ address: bare, family: literal === 6 ? 6 : 4 }];
  }
  if (isInternalHostname(bare)) throw new BlockedAddressError(bare);
  const found = await lookup(bare);
  if (found.length === 0) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${bare}`), { code: "ENOTFOUND" });
  if (!found.every((entry) => isPublicAddress(entry.address))) throw new BlockedAddressError(bare);
  return found.map((entry): PublicAddress => ({ address: entry.address, family: isIP(entry.address) === 6 ? 6 : 4 }));
}

export async function resolveTarget(host: string, lookup: Lookup = systemLookup): Promise<ResolvedTarget> {
  const bare = host.replace(/^\[|\]$/g, "");
  const literal = isIP(bare);
  if (literal) return { host: bare, address: bare, family: literal === 6 ? 6 : 4, public: isPublicAddress(bare) };
  if (isInternalHostname(bare)) {
    const [first] = await lookup(bare).catch(() => []);
    return { host: bare, address: first?.address ?? "", family: first?.family === 6 ? 6 : 4, public: false };
  }
  const found = await lookup(bare);
  const [first] = found;
  if (!first) throw new Error("not_found");
  return {
    host: bare,
    address: first.address,
    family: first.family === 6 ? 6 : 4,
    public: found.every((entry) => isPublicAddress(entry.address)),
  };
}
