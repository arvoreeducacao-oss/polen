import type { IncomingMessage } from "node:http";
import { requestTarget } from "@polen/identity";
import { DesktopCallVerifier, deviceHeaderValue } from "@polen/identity/device";
import type { DeviceSession } from "./relay/routes.ts";

export const executorConnectPath = "/gateway/executor/connect";
export const executorEnginePath = "/api/executor/desktop";

export type ExecutorAdmission = { ok: true; session: DeviceSession } | { ok: false; status: 401 | 403 };

function single(value: string | string[] | undefined): string | null {
  return typeof value === "string" ? value : null;
}

export function createExecutorAdmission(options: {
  deviceOf: (request: IncomingMessage) => Promise<DeviceSession | null>;
  nowSeconds?: () => number;
}): (request: IncomingMessage, body?: string) => Promise<ExecutorAdmission> {
  const nowSeconds = options.nowSeconds ?? (() => Math.floor(Date.now() / 1000));
  const usedNonces = new Map<string, number>();
  const firstUse = (nonce: string, expiresAt: number): boolean => {
    const now = nowSeconds();
    for (const [seen, until] of usedNonces) if (until < now) usedNonces.delete(seen);
    if (usedNonces.has(nonce)) return false;
    usedNonces.set(nonce, expiresAt);
    return true;
  };
  return async (request, body = "") => {
    const session = await options.deviceOf(request);
    if (!session) return { ok: false, status: 401 };
    const publicKey = session.device.publicKey;
    if (!publicKey) return { ok: false, status: 403 };
    const verifier = new DesktopCallVerifier({
      publicKeyFor: async (device) =>
        device.id === session.device.id && device.computer === session.computer ? publicKey : null,
      nowSeconds,
    });
    const result = await verifier.verify({
      method: request.method ?? "GET",
      target: requestTarget(request.url ?? "/"),
      body,
      header: single(deviceHeaderValue((name) => request.headers[name])),
    });
    if (!result.ok || !firstUse(result.claims.nonce, result.claims.exp)) return { ok: false, status: 401 };
    return { ok: true, session };
  };
}
