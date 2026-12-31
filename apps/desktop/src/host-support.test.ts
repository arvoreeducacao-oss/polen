import { describe, expect, it } from "vitest";
import { hostSupport, ownerAnswer } from "./host-support.ts";

describe("what this computer offers an installed app", () => {
  it("offers everything on the Mac and on Windows", () => {
    for (const platform of ["darwin", "win32"] as const) {
      expect(hostSupport({ platform, sessionType: undefined, statusNotifierHost: null })).toEqual({
        menuBar: "available",
        globalShortcut: "available",
        alwaysOnTop: "available",
      });
    }
  });

  it("shows the menu bar item on Linux only where a desktop draws it", () => {
    const linux = (sessionType: string | undefined, statusNotifierHost: boolean | null) =>
      hostSupport({ platform: "linux", sessionType, statusNotifierHost }).menuBar;
    expect(linux("wayland", true)).toBe("available");
    expect(linux("wayland", false)).toBe("unavailable");
    expect(linux("wayland", null)).toBe("unknown");
    expect(linux("x11", false)).toBe("unknown");
  });

  it("does not promise global keys or a window on top under Wayland", () => {
    expect(hostSupport({ platform: "linux", sessionType: "wayland", statusNotifierHost: true })).toMatchObject({
      globalShortcut: "unknown",
      alwaysOnTop: "unknown",
    });
    expect(hostSupport({ platform: "linux", sessionType: "x11", statusNotifierHost: true })).toMatchObject({
      globalShortcut: "available",
      alwaysOnTop: "available",
    });
  });

  it("reads the session bus answer from gdbus and from dbus-send", () => {
    expect(ownerAnswer("(true,)\n")).toBe(true);
    expect(ownerAnswer("method return time=1 sender=org.freedesktop.DBus\n   boolean false\n")).toBe(false);
    expect(ownerAnswer("Error: no bus")).toBeNull();
  });
});
