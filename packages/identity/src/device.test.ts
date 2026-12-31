import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  DeviceCallVerifier,
  computerKeyResolver,
  deviceCallLifetimeSeconds,
  deviceHeaders,
  deviceHeaderValue,
  signDeviceCall,
} from "./device.ts";
import { deriveComputerKey } from "./index.ts";

const master = randomBytes(32);
const computer = { kind: "computer", name: "moss-ada" } as const;
const key = deriveComputerKey(master, computer.name);
const now = 1_800_000_000;
const body = JSON.stringify({ title: "Pricing" });

function verifier(at = now) {
  const seen = new Set<string>();
  return new DeviceCallVerifier({
    keyFor: computerKeyResolver(master),
    firstUse: async (nonce) => {
      if (seen.has(nonce)) return false;
      seen.add(nonce);
      return true;
    },
    nowSeconds: () => at,
  });
}

function sign(overrides: { signKey?: Buffer; at?: number; signedBody?: string; name?: string } = {}) {
  return signDeviceCall({
    key: overrides.signKey ?? key,
    device: { kind: "computer", name: overrides.name ?? computer.name },
    method: "POST",
    target: "/drive/folders",
    body: overrides.signedBody ?? body,
    nowSeconds: overrides.at ?? now,
  });
}

describe("device calls", () => {
  it("accepts a call signed by the computer for this method, path and body", async () => {
    const result = await verifier().verify({ method: "POST", target: "/drive/folders", body, header: sign() });
    expect(result).toMatchObject({ ok: true, claims: { device: computer } });
  });

  it("refuses a missing or malformed header", async () => {
    expect(await verifier().verify({ method: "POST", target: "/drive/folders", body, header: null })).toEqual({
      ok: false,
      reason: "missing",
    });
    expect(await verifier().verify({ method: "POST", target: "/drive/folders", body, header: "v1.a" })).toEqual({
      ok: false,
      reason: "malformed",
    });
  });

  it("refuses a body changed after signing", async () => {
    const header = sign();
    const result = await verifier().verify({
      method: "POST",
      target: "/drive/folders",
      body: JSON.stringify({ title: "Payroll" }),
      header,
    });
    expect(result).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("refuses a call moved to another path or method", async () => {
    const header = sign();
    expect(await verifier().verify({ method: "POST", target: "/drive/items", body, header })).toEqual({
      ok: false,
      reason: "bad_signature",
    });
    expect(await verifier().verify({ method: "PUT", target: "/drive/folders", body, header })).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("refuses a computer that claims another computer's name", async () => {
    const header = sign({ name: "moss-grace" });
    expect(await verifier().verify({ method: "POST", target: "/drive/folders", body, header })).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("refuses an expired call and one from the future", async () => {
    const old = sign({ at: now - deviceCallLifetimeSeconds - 1 });
    expect(await verifier().verify({ method: "POST", target: "/drive/folders", body, header: old })).toEqual({
      ok: false,
      reason: "expired",
    });
    const future = sign({ at: now + 120 });
    expect(await verifier().verify({ method: "POST", target: "/drive/folders", body, header: future })).toEqual({
      ok: false,
      reason: "expired",
    });
  });

  it("refuses the same call twice", async () => {
    const check = verifier();
    const header = sign();
    expect((await check.verify({ method: "POST", target: "/drive/folders", body, header })).ok).toBe(true);
    expect(await check.verify({ method: "POST", target: "/drive/folders", body, header })).toEqual({
      ok: false,
      reason: "replayed",
    });
  });
});

describe("device header names", () => {
  it("reads the device header under the new and the old name", () => {
    expect(deviceHeaderValue((name) => (name === "x-polen-device" ? "new" : undefined))).toBe("new");
    expect(deviceHeaderValue((name) => (name === "x-moss-device" ? "old" : undefined))).toBe("old");
    expect(deviceHeaderValue(() => undefined)).toBeUndefined();
  });

  it("sends the device header under both names", () => {
    expect(deviceHeaders("signed")).toEqual({ "x-polen-device": "signed", "x-moss-device": "signed" });
  });
});
