import { createPublicKey, verify } from "node:crypto";
import { z } from "zod";
import { ComputerName } from "./index.ts";

export const browserLinkProtocol = "canopy-link/v1";
export const browserLinkSkewSeconds = 60;
export const browserRevokedCode = 4401;

const coordinate = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export const BrowserPublicKey = z.object({
  kty: z.literal("EC"),
  crv: z.literal("P-256"),
  x: coordinate,
  y: coordinate,
});
export type BrowserPublicKey = z.infer<typeof BrowserPublicKey>;

export const BrowserId = z.string().regex(/^brw_[a-z0-9]{16}$/);
export type BrowserId = z.infer<typeof BrowserId>;

export function browserDevice(computer: string, id: string): string {
  return `${id}_${computer}`;
}

export function readBrowserDevice(value: string): { id: string; computer: string } | null {
  const match = /^(brw_[a-z0-9]{16})_(.+)$/.exec(value);
  if (!match) return null;
  const computer = ComputerName.safeParse(match[2]);
  return computer.success ? { id: match[1] as string, computer: computer.data } : null;
}

export function browserConnectClaim(input: {
  host: string;
  path: string;
  device: string;
  ts: number;
  nonce: string;
}): string {
  return `${browserLinkProtocol}\n${input.host}${input.path}\n${input.device}\n${input.ts}\n${input.nonce}`;
}

export type BrowserConnectCheck =
  | { ok: true; device: string }
  | { ok: false; reason: "malformed" | "expired" | "unknown_device" | "bad_signature" | "replayed" };

function signatureHolds(publicKey: BrowserPublicKey, claim: string, sig: string): boolean {
  try {
    const key = createPublicKey({ key: { ...publicKey }, format: "jwk" });
    return verify("sha256", Buffer.from(claim), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(sig, "base64url"));
  } catch {
    return false;
  }
}

export async function verifyBrowserConnect(input: {
  host: string;
  target: string;
  publicKeyFor: (device: string) => Promise<BrowserPublicKey | null>;
  firstUse: (nonce: string, expiresAt: number) => Promise<boolean>;
  nowSeconds?: number;
}): Promise<BrowserConnectCheck> {
  let url: URL;
  try {
    url = new URL(input.target, "http://gateway.invalid");
  } catch {
    return { ok: false, reason: "malformed" };
  }
  const device = url.searchParams.get("device") ?? "";
  const ts = Number(url.searchParams.get("ts"));
  const nonce = url.searchParams.get("nonce") ?? "";
  const sig = url.searchParams.get("sig") ?? "";
  if (!device || !/^[A-Za-z0-9_-]{8,128}$/.test(nonce) || !/^[A-Za-z0-9_-]{86}$/.test(sig) || !Number.isInteger(ts)) {
    return { ok: false, reason: "malformed" };
  }
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - ts) > browserLinkSkewSeconds) return { ok: false, reason: "expired" };
  const publicKey = await input.publicKeyFor(device);
  if (!publicKey) return { ok: false, reason: "unknown_device" };
  const claim = browserConnectClaim({ host: input.host, path: url.pathname, device, ts, nonce });
  if (!signatureHolds(publicKey, claim, sig)) return { ok: false, reason: "bad_signature" };
  if (!(await input.firstUse(`${device}:${nonce}`, ts + browserLinkSkewSeconds)))
    return { ok: false, reason: "replayed" };
  return { ok: true, device };
}
