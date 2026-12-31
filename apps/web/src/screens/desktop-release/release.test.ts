import { afterEach, describe, expect, it, vi } from "vitest";
import { DesktopReleaseManifest } from "@polen/shared";
import { dismissUpdate, dismissedUpdate, installersFor, updateDownloads, updateOffer } from "./release.ts";

const latest = (version: string) => DesktopReleaseManifest.parse({ version, files: [] });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the installers offered for a system", () => {
  it("offers one installer for the Mac and Windows, and the AppImage before the deb on Linux", () => {
    expect(installersFor("mac").map((installer) => installer.file)).toEqual(["polen-mac-arm64.dmg"]);
    expect(installersFor("windows").map((installer) => installer.file)).toEqual(["polen-win-x64.exe"]);
    expect(installersFor("linux").map((installer) => installer.kind)).toEqual(["appimage", "deb"]);
  });
});

describe("the update download", () => {
  it("goes through the company's own address on the Mac and Windows, in the app window", () => {
    expect(updateDownloads("mac", { mode: "server" })).toEqual([
      { href: "/gateway/desktop/download/polen-mac-arm64.dmg", kind: "dmg", inBrowser: false },
    ]);
    expect(updateDownloads("windows", { mode: "server" })).toEqual([
      { href: "/gateway/desktop/download/polen-win-x64.exe", kind: "exe", inBrowser: false },
    ]);
  });

  it("offers the AppImage and the deb on Linux through the company, and nothing for an unknown system", () => {
    expect(updateDownloads("linux", { mode: "server" }).map((download) => download.href)).toEqual([
      "/gateway/desktop/download/polen-linux-x86_64.AppImage",
      "/gateway/desktop/download/polen-linux-amd64.deb",
    ]);
    expect(updateDownloads(null, { mode: "server" })).toEqual([]);
  });

  it("opens the company's address in the browser when a linked app shows this computer's own engine", () => {
    const linked = { mode: "local", companyOrigin: "https://polen.northwind.example.com" } as const;
    expect(updateDownloads("windows", linked)).toEqual([
      {
        href: "https://polen.northwind.example.com/gateway/desktop/download/polen-win-x64.exe",
        kind: "exe",
        inBrowser: true,
      },
    ]);
    expect(updateDownloads("linux", linked).map((download) => download.inBrowser)).toEqual([true, true]);
    expect(updateDownloads(null, linked)).toEqual([]);
  });

  it("opens the public release in the browser when the app is linked to no company", () => {
    expect(updateDownloads("mac", { mode: "local", companyOrigin: null })).toEqual([
      {
        href: "https://github.com/arvoreeducacao-oss/polen/releases/latest/download/polen-mac-arm64.dmg",
        kind: null,
        inBrowser: true,
      },
    ]);
    expect(updateDownloads("linux", { mode: "local", companyOrigin: null })).toEqual([
      { href: "https://github.com/arvoreeducacao-oss/polen/releases/latest", kind: null, inBrowser: true },
    ]);
  });
});

describe("the update offer", () => {
  const running = { version: "0.2.0", platform: "mac" as const };

  it("offers the latest version when it is newer than the running app", () => {
    expect(updateOffer(running, latest("0.3.0"))).toEqual({ running: "0.2.0", latest: "0.3.0" });
  });

  it("offers nothing outside the desktop app, without a release or when the app is current", () => {
    expect(updateOffer(null, latest("0.3.0"))).toBeNull();
    expect(updateOffer(running, null)).toBeNull();
    expect(updateOffer(running, undefined)).toBeNull();
    expect(updateOffer(running, latest("0.2.0"))).toBeNull();
  });
});

describe("a dismissed update", () => {
  it("remembers the version the person closed", () => {
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
    });
    expect(dismissedUpdate()).toBeNull();
    dismissUpdate("0.3.0");
    expect(dismissedUpdate()).toBe("0.3.0");
  });

  it("works without storage, as in a private window", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    });
    expect(dismissedUpdate()).toBeNull();
    expect(() => dismissUpdate("0.3.0")).not.toThrow();
  });
});
