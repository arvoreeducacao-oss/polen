import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { deriveDriveKey } from "@polen/identity";
import { driveKeyResolver } from "./keys.ts";

const driveMaster = randomBytes(32);

describe("Drive keys", () => {
  it("checks computers with their Drive key and refuses services", () => {
    const resolve = driveKeyResolver(driveMaster);
    expect(resolve({ kind: "computer", name: "moss-ada" })?.equals(deriveDriveKey(driveMaster, "moss-ada"))).toBe(true);
    expect(resolve({ kind: "service", name: "drive" })).toBeNull();
  });
});
