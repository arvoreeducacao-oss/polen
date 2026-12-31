import type { IncomingMessage } from "node:http";
import { deriveServiceKey, requestTarget } from "@polen/identity";
import { DeviceCallVerifier, deviceHeaderValue, type ServiceName } from "@polen/identity/device";

const nonceLimit = 50_000;

export type ServiceCallVerifier = (request: IncomingMessage, body: string) => Promise<ServiceName | null>;

export function createServiceCallVerifier(options: {
  driveMasterKey: Buffer | null;
  orgMasterKey: Buffer | null;
  nowSeconds?: () => number;
}): ServiceCallVerifier | null {
  const nowSeconds = options.nowSeconds ?? (() => Math.floor(Date.now() / 1000));
  const serviceKeys: Record<ServiceName, Buffer | null> = {
    drive: options.driveMasterKey ? deriveServiceKey(options.driveMasterKey, "drive") : null,
    org: options.orgMasterKey ? deriveServiceKey(options.orgMasterKey, "org") : null,
    gateway: null,
    meetings: null,
  };
  if (!serviceKeys.drive && !serviceKeys.org) return null;
  const seen = new Map<string, number>();
  const firstUse = async (nonce: string, expiresAtSeconds: number): Promise<boolean> => {
    const now = nowSeconds();
    for (const [key, expires] of seen) {
      if (expires >= now && seen.size <= nonceLimit) break;
      seen.delete(key);
    }
    if (seen.has(nonce)) return false;
    seen.set(nonce, expiresAtSeconds);
    return true;
  };
  const verifier = new DeviceCallVerifier({
    keyFor: (device) => (device.kind === "service" ? serviceKeys[device.name] : null),
    firstUse,
    nowSeconds,
  });
  return async (request, body) => {
    const header = deviceHeaderValue((name) => request.headers[name]);
    const result = await verifier.verify({
      method: request.method ?? "GET",
      target: requestTarget(request.url ?? "/"),
      body,
      header: header ?? null,
    });
    if (!result.ok || result.claims.device.kind !== "service") return null;
    return result.claims.device.name;
  };
}
