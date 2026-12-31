import { afterEach, describe, expect, it, vi } from "vitest";
import { applicationServerKey, defaultPushStep, needsHomeScreen, runningInstalled } from "./push-switch.tsx";

afterEach(() => vi.unstubAllGlobals());

describe("push switch", () => {
  it("turns the public key into the bytes the browser expects", () => {
    const bytes = applicationServerKey("BAEC_w");
    expect([...bytes]).toEqual([4, 1, 2, 255]);
  });

  it("asks iPhone and iPad people to add Pólen to the Home Screen first", () => {
    const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15";
    expect(needsHomeScreen(iphone, false)).toBe(true);
    expect(needsHomeScreen(iphone, true)).toBe(false);
    expect(needsHomeScreen("Mozilla/5.0 (Linux; Android 15) Chrome/140", false)).toBe(false);
  });

  it("counts a page held by another app as installed, since that app has no Home Screen to offer", () => {
    vi.stubGlobal("navigator", {});
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    expect(runningInstalled()).toBe(false);
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }), ReactNativeWebView: {} });
    expect(runningInstalled()).toBe(true);
  });

  it("turns notifications on by default, asking the browser only once", () => {
    const fresh = { state: "off" as const, permission: "default" as const, turnedOff: false, asked: false };
    expect(defaultPushStep(fresh)).toBe("ask");
    expect(defaultPushStep({ ...fresh, asked: true })).toBeNull();
    expect(defaultPushStep({ ...fresh, permission: "granted" })).toBe("subscribe");
    expect(defaultPushStep({ ...fresh, permission: "granted", asked: true })).toBe("subscribe");
  });

  it("leaves notifications alone when they are on, blocked or turned off by the person", () => {
    const fresh = { state: "off" as const, permission: "granted" as const, turnedOff: false, asked: false };
    expect(defaultPushStep({ ...fresh, turnedOff: true })).toBeNull();
    expect(defaultPushStep({ ...fresh, state: "on" })).toBeNull();
    expect(defaultPushStep({ ...fresh, state: "hidden" })).toBeNull();
    expect(defaultPushStep({ ...fresh, state: "install" })).toBeNull();
    expect(defaultPushStep({ ...fresh, state: "failed" })).toBeNull();
    expect(defaultPushStep({ ...fresh, permission: "denied" })).toBeNull();
    expect(defaultPushStep({ ...fresh, permission: null })).toBeNull();
  });
});
