import { describe, expect, it } from "vitest";
import { macBundleInfo } from "./mac-bundle.mjs";

const composed = "Pólen";
const decomposed = "Pólen";

describe("macOS bundle info", () => {
  it("writes the bundle name with the same bytes electron-builder uses for the helper apps on disk", () => {
    const { CFBundleName } = macBundleInfo(composed);
    expect(CFBundleName).toBe(decomposed);
    expect(CFBundleName).not.toBe(composed);
    expect(CFBundleName.normalize("NFC")).toBe(composed);
  });

  it("keeps an ASCII name as it is", () => {
    expect(macBundleInfo("Northwind")).toEqual({ CFBundleName: "Northwind" });
  });
});
