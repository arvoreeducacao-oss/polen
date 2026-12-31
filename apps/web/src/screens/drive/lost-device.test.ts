import { describe, expect, it } from "vitest";
import { isLostDevice, shownDriveState } from "./lost-device.ts";

describe("lost device", () => {
  it("covers a removed device and a refused signature, and nothing else", () => {
    expect(isLostDevice("device_revoked")).toBe(true);
    expect(isLostDevice("signed_out")).toBe(true);
    expect(isLostDevice("forbidden")).toBe(false);
    expect(isLostDevice("unreachable")).toBe(false);
  });

  it("shows a removed device whenever this Pólen's company account was removed", () => {
    expect(shownDriveState("not_connected", true)).toBe("device_revoked");
    expect(shownDriveState("unreachable", true)).toBe("device_revoked");
    expect(shownDriveState("device_revoked", false)).toBe("device_revoked");
    expect(shownDriveState("not_connected", false)).toBe("not_connected");
  });
});
