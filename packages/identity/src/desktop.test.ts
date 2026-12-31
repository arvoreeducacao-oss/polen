import { generateKeyPairSync, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  DesktopCallVerifier,
  DeviceCallVerifier,
  DeviceRef,
  deriveDesktopDriveKey,
  deriveDesktopOrgKey,
  desktopReturnLifetimeSeconds,
  deviceLabel,
  isDesktopReturnState,
  ownerComputer,
  signDesktopCall,
  signDesktopReturnState,
  signDeviceCall,
  signDeviceClaims,
  type DesktopRef,
} from "./device.ts";

const desktop: DesktopRef = { kind: "desktop", computer: "moss-ada", id: "dev_0123456789abcdef" };
const now = 1_800_000_000;
const body = JSON.stringify({ title: "Pricing" });
const target = "/drive/api/folders";

function keyPair() {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const x = publicKey.export({ format: "jwk" }).x ?? "";
  return { privateKey, x };
}

const ada = keyPair();

function gateway(keys: Record<string, string | null> = { [desktop.id]: ada.x }, at = now) {
  return new DesktopCallVerifier({
    publicKeyFor: async (device) => keys[device.id] ?? null,
    nowSeconds: () => at,
  });
}

function signed(overrides: { privateKey?: typeof ada.privateKey; device?: DesktopRef; at?: number } = {}) {
  return signDesktopCall({
    privateKey: overrides.privateKey ?? ada.privateKey,
    device: overrides.device ?? desktop,
    method: "POST",
    target,
    body,
    nowSeconds: overrides.at ?? now,
  });
}

describe("desktop calls", () => {
  it("are signed by the desktop's own key and checked against its public key", async () => {
    const result = await gateway().verify({ method: "POST", target, body, header: signed() });
    expect(result).toMatchObject({ ok: true, claims: { device: desktop } });
  });

  it("refuse another desktop's key, a removed desktop, and a changed body, path or method", async () => {
    const mallory = keyPair();
    expect(
      await gateway().verify({ method: "POST", target, body, header: signed({ privateKey: mallory.privateKey }) }),
    ).toEqual({ ok: false, reason: "bad_signature" });
    expect(await gateway({}).verify({ method: "POST", target, body, header: signed() })).toEqual({
      ok: false,
      reason: "unknown_device",
    });
    expect(await gateway().verify({ method: "POST", target, body: "{}", header: signed() })).toEqual({
      ok: false,
      reason: "bad_signature",
    });
    expect(await gateway().verify({ method: "POST", target: "/org/api/me", body, header: signed() })).toEqual({
      ok: false,
      reason: "bad_signature",
    });
    expect(await gateway().verify({ method: "PUT", target, body, header: signed() })).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("refuse an expired call and a call that is not from a desktop", async () => {
    expect(await gateway(undefined, now + 120).verify({ method: "POST", target, body, header: signed() })).toEqual({
      ok: false,
      reason: "expired",
    });
    const computerCall = signDeviceCall({
      key: randomBytes(32),
      device: { kind: "computer", name: "moss-ada" },
      method: "POST",
      target,
      body,
      nowSeconds: now,
    });
    expect(await gateway().verify({ method: "POST", target, body, header: computerCall })).toEqual({
      ok: false,
      reason: "unknown_device",
    });
  });

  it("refuse a key that is not Ed25519, on both sides", async () => {
    const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    expect(() => signed({ privateKey })).toThrow();
    expect(
      await gateway({ [desktop.id]: "not-a-key" }).verify({ method: "POST", target, body, header: signed() }),
    ).toEqual({ ok: false, reason: "unknown_device" });
  });

  it("can be re-signed by the gateway with the service's key, keeping the nonce so a replay is caught", async () => {
    const checked = await gateway().verify({ method: "POST", target, body, header: signed() });
    if (!checked.ok) throw new Error("expected a valid desktop call");
    const driveKey = randomBytes(32);
    const forwarded = signDeviceClaims({ key: driveKey, claims: checked.claims, method: "POST", target });
    const seen = new Set<string>();
    const drive = new DeviceCallVerifier({
      keyFor: (device) => (device.kind === "desktop" ? driveKey : null),
      firstUse: async (nonce) => (seen.has(nonce) ? false : (seen.add(nonce), true)),
      nowSeconds: () => now,
    });
    expect(await drive.verify({ method: "POST", target, body, header: forwarded })).toMatchObject({
      ok: true,
      claims: { device: desktop, nonce: checked.claims.nonce },
    });
    const again = signDeviceClaims({ key: driveKey, claims: checked.claims, method: "POST", target });
    expect(await drive.verify({ method: "POST", target, body, header: again })).toEqual({
      ok: false,
      reason: "replayed",
    });
    expect(await drive.verify({ method: "POST", target, body, header: signed() })).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("name the desktop and its computer, and only accept the gateway's desktop id format", () => {
    expect(deviceLabel(desktop)).toBe("moss-ada/dev_0123456789abcdef");
    expect(ownerComputer(desktop)).toBe("moss-ada");
    expect(ownerComputer({ kind: "service", name: "drive" })).toBeNull();
    expect(DeviceRef.safeParse({ ...desktop, id: "dev_ABC" }).success).toBe(false);
    expect(DeviceRef.safeParse({ ...desktop, computer: "../etc" }).success).toBe(false);
  });

  it("get a key of their own for each service, which a computer's key cannot stand in for", () => {
    const master = randomBytes(32);
    const other: DesktopRef = { ...desktop, id: "dev_fedcba9876543210" };
    const driveKey = deriveDesktopDriveKey(master, desktop);
    expect(driveKey).toHaveLength(32);
    expect(deriveDesktopDriveKey(master, desktop).equals(driveKey)).toBe(true);
    expect(deriveDesktopDriveKey(master, other).equals(driveKey)).toBe(false);
    expect(deriveDesktopOrgKey(master, desktop).equals(driveKey)).toBe(false);
    expect(() => deriveDesktopDriveKey(randomBytes(8), desktop)).toThrow();
  });
});

describe("the desktop's sign-in return state", () => {
  const nonce = "n".repeat(43);
  const state = signDesktopReturnState({
    privateKey: ada.privateKey,
    device: desktop,
    port: 50780,
    nonce,
    nowSeconds: now,
  });

  function withPart(index: number, value: string): string {
    const parts = state.split(".");
    parts[index] = value;
    return parts.join(".");
  }

  it("names the loopback port the desktop signed", async () => {
    expect(isDesktopReturnState(state)).toBe(true);
    expect(isDesktopReturnState(nonce)).toBe(false);
    expect(await gateway().returnPort(state)).toBe(50780);
  });

  it("is refused when anything in it was changed, or another desktop signed it", async () => {
    for (const changed of [
      withPart(1, "moss-mallory"),
      withPart(2, "dev_fedcba9876543210"),
      withPart(3, "4444"),
      withPart(4, String(now + desktopReturnLifetimeSeconds - 1)),
      withPart(5, "m".repeat(43)),
      withPart(6, "A".repeat(86)),
      `${state}.more`,
      state.slice(0, state.lastIndexOf(".")),
    ]) {
      expect(await gateway().returnPort(changed)).toBeNull();
    }
    const forged = signDesktopReturnState({
      privateKey: keyPair().privateKey,
      device: desktop,
      port: 50780,
      nonce,
      nowSeconds: now,
    });
    expect(await gateway().returnPort(forged)).toBeNull();
    expect(await gateway({}).returnPort(state)).toBeNull();
  });

  it("ends after its lifetime and never names a port outside the range", async () => {
    expect(await gateway(undefined, now + desktopReturnLifetimeSeconds + 31).returnPort(state)).toBeNull();
    expect(await gateway(undefined, now - 31).returnPort(state)).toBeNull();
    for (const port of [0, 65_536, -1, 1.5]) {
      expect(() =>
        signDesktopReturnState({ privateKey: ada.privateKey, device: desktop, port, nonce, nowSeconds: now }),
      ).toThrow();
    }
  });
});
