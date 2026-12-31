import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { macSigningOptions, signsMacApp } from "./mac-signing.mjs";

const entitlements = new URL("../build/entitlements.mac.plist", import.meta.url);

const certificate = { CSC_LINK: "fake-certificate", CSC_KEY_PASSWORD: "fake-password" };
const notarization = {
  APPLE_API_KEY: "/tmp/notary/AuthKey.p8",
  APPLE_API_KEY_ID: "fake-key-id",
  APPLE_API_ISSUER: "fake-issuer",
};

describe("macOS signing", () => {
  it("stays unsigned, as before, without the certificate or off macOS", () => {
    const unsigned = { hardenedRuntime: false, identity: null, notarize: false };
    expect(macSigningOptions({ platform: "darwin", env: {}, entitlements: "e.plist" })).toEqual(unsigned);
    expect(macSigningOptions({ platform: "darwin", env: { CSC_LINK: "x" }, entitlements: "e.plist" })).toEqual(
      unsigned,
    );
    expect(
      macSigningOptions({ platform: "linux", env: { ...certificate, ...notarization }, entitlements: "e.plist" }),
    ).toEqual(unsigned);
    expect(signsMacApp("win32", certificate)).toBe(false);
  });

  it("signs with the hardened runtime and the entitlements, then notarizes, when the secrets are there", () => {
    expect(
      macSigningOptions({ platform: "darwin", env: { ...certificate, ...notarization }, entitlements: "e.plist" }),
    ).toEqual({ hardenedRuntime: true, entitlements: "e.plist", entitlementsInherit: "e.plist", notarize: true });
  });

  it("refuses to sign an app it could not notarize", () => {
    expect(() =>
      macSigningOptions({
        platform: "darwin",
        env: { ...certificate, APPLE_API_KEY_ID: notarization.APPLE_API_KEY_ID },
        entitlements: "e.plist",
      }),
    ).toThrow("set APPLE_API_KEY, APPLE_API_ISSUER");
  });

  it("grants only JIT, the microphone and outgoing network to the app and its helpers", () => {
    const keys = [...readFileSync(entitlements, "utf8").matchAll(/<key>([^<]+)<\/key>\s*<true\/>/g)].map(
      ([, key]) => key,
    );
    expect(keys).toEqual([
      "com.apple.security.cs.allow-jit",
      "com.apple.security.device.audio-input",
      "com.apple.security.network.client",
    ]);
  });
});
