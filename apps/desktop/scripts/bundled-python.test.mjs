import { describe, expect, it } from "vitest";
import { packagesToBundle } from "./bundled-python.mjs";

const lock = {
  packages: {
    pandas: { file_name: "pandas-3.0-wasm32.whl", sha256: "a", depends: ["numpy", "pytz"] },
    numpy: { file_name: "numpy-2.4-wasm32.whl", sha256: "b", depends: [] },
    pytz: { file_name: "pytz-2026-py3-none-any.whl", sha256: "c", depends: ["numpy"] },
    scipy: { file_name: "scipy-1.0-wasm32.whl", sha256: "d", depends: ["numpy"] },
    bad: { file_name: "../evil.whl", sha256: "e", depends: [] },
  },
};

describe("bundled Python", () => {
  it("bundles the analysis packages and everything they depend on, once each", () => {
    expect(packagesToBundle(lock, ["pandas"])).toEqual([
      { fileName: "numpy-2.4-wasm32.whl", sha256: "b" },
      { fileName: "pandas-3.0-wasm32.whl", sha256: "a" },
      { fileName: "pytz-2026-py3-none-any.whl", sha256: "c" },
    ]);
  });

  it("stops on a missing package or a file name that leaves the folder", () => {
    expect(() => packagesToBundle(lock, ["matplotlib"])).toThrow("matplotlib");
    expect(() => packagesToBundle(lock, ["bad"])).toThrow("Unexpected file name");
  });
});
