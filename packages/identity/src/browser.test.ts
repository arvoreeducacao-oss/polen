import { describe, expect, it } from "vitest";
import { browserDevice, readBrowserDevice, verifyBrowserConnect, type BrowserPublicKey } from "./browser.ts";

const vector = {
  nowSeconds: 1796072400,
  host: "polen.example.com",
  target:
    "/gateway/browser/connect?device=brw_0123456789abcdef_ana-souza&ts=1796072400&nonce=n0nce-for-the-vector&sig=jUb7g6IWBSz_hydKrd8hVGho7hqbVKktyC_KbHNyMAhFzv-2a6LCORXyEXBoT5oRykQgEILZiNLPrIVwpfl27g",
  device: "brw_0123456789abcdef_ana-souza",
  publicKey: {
    kty: "EC",
    crv: "P-256",
    x: "ztG_9zUhb5CjssA8PHqZYAd0oMCwyjZJ63_ThdzyJaM",
    y: "ozvlGl_yR-o3e1wjCPZKk2hAhtBie2R8xcJGIJ854rY",
  } as BrowserPublicKey,
};

function nonces() {
  const seen = new Set<string>();
  return async (nonce: string) => {
    if (seen.has(nonce)) return false;
    seen.add(nonce);
    return true;
  };
}

const keyFor = async (device: string) => (device === vector.device ? vector.publicKey : null);

describe("browser links", () => {
  it("names a browser by its id and the computer it belongs to", () => {
    const device = browserDevice("ana-souza", "brw_0123456789abcdef");
    expect(device).toBe(vector.device);
    expect(readBrowserDevice(device)).toEqual({ id: "brw_0123456789abcdef", computer: "ana-souza" });
    expect(readBrowserDevice("dev_0123456789abcdef_ana-souza")).toBeNull();
    expect(readBrowserDevice("brw_0123456789abcdef_Ana!")).toBeNull();
  });

  it("accepts an address signed by the Canopy extension once", async () => {
    const firstUse = nonces();
    const input = {
      host: vector.host,
      target: vector.target,
      publicKeyFor: keyFor,
      firstUse,
      nowSeconds: vector.nowSeconds,
    };
    expect(await verifyBrowserConnect(input)).toEqual({ ok: true, device: vector.device });
    expect(await verifyBrowserConnect(input)).toEqual({ ok: false, reason: "replayed" });
  });

  it("refuses the address on another host or path, late, or for an unknown browser", async () => {
    const base = { publicKeyFor: keyFor, firstUse: nonces(), nowSeconds: vector.nowSeconds };
    expect(await verifyBrowserConnect({ ...base, host: "evil.example.com", target: vector.target })).toMatchObject({
      reason: "bad_signature",
    });
    const moved = vector.target.replace("/gateway/browser/connect", "/gateway/other");
    expect(await verifyBrowserConnect({ ...base, host: vector.host, target: moved })).toMatchObject({
      reason: "bad_signature",
    });
    const late = { ...base, host: vector.host, target: vector.target, nowSeconds: vector.nowSeconds + 300 };
    expect(await verifyBrowserConnect(late)).toMatchObject({ reason: "expired" });
    const stranger = { ...base, host: vector.host, target: vector.target, publicKeyFor: async () => null };
    expect(await verifyBrowserConnect(stranger)).toMatchObject({ reason: "unknown_device" });
    const bare = { ...base, host: vector.host, target: "/gateway/browser/connect?device=x" };
    expect(await verifyBrowserConnect(bare)).toMatchObject({ reason: "malformed" });
  });
});
