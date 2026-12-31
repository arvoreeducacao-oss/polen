import { describe, expect, it } from "vitest";
import { adoptLegacyEnvironment } from "./legacy-environment.ts";

describe("adoptLegacyEnvironment", () => {
  it("copies an old variable to its new name", () => {
    const env: Record<string, string | undefined> = { MOSS_DATA_DIR: "/data" };
    adoptLegacyEnvironment(env);
    expect(env.POLEN_DATA_DIR).toBe("/data");
  });

  it("keeps the new variable when both are set", () => {
    const env: Record<string, string | undefined> = { MOSS_DATA_DIR: "/old", POLEN_DATA_DIR: "/new" };
    adoptLegacyEnvironment(env);
    expect(env.POLEN_DATA_DIR).toBe("/new");
  });

  it("leaves other variables alone", () => {
    const env: Record<string, string | undefined> = { HOME: "/home/ada", MOSSY: "1" };
    adoptLegacyEnvironment(env);
    expect(env).toEqual({ HOME: "/home/ada", MOSSY: "1" });
  });
});
