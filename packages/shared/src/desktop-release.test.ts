import { describe, expect, it } from "vitest";
import {
  DesktopReleaseManifest,
  compareReleaseVersions,
  desktopAppOf,
  desktopDownloadUrl,
  desktopGatewayDownloadPath,
  desktopInstallers,
  desktopPlatformOf,
  desktopUpdateAvailable,
} from "./desktop-release.ts";

const macSafari =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15";
const windowsChrome =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
const linuxFirefox = "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0";
const androidChrome =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const iphoneSafari =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const chromebook =
  "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
const desktopMac =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) polen/0.2.0 Chrome/140.0.7339.41 Electron/45.3.0 Safari/537.36";
const desktopWindows =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) polen/0.3.0-beta.2 Chrome/140.0.7339.41 Electron/45.3.0 Safari/537.36";

const manifest = (version: string) => DesktopReleaseManifest.parse({ version, files: [] });

describe("desktop release versions", () => {
  it("orders versions by number, not by text", () => {
    expect(compareReleaseVersions("0.10.0", "0.9.9")).toBe(1);
    expect(compareReleaseVersions("1.0.0", "0.99.99")).toBe(1);
    expect(compareReleaseVersions("0.2.1", "0.2.1")).toBe(0);
    expect(compareReleaseVersions("0.2.0", "0.2.1")).toBe(-1);
  });

  it("puts a prerelease before its release and orders prereleases by their parts", () => {
    expect(compareReleaseVersions("0.3.0-beta.1", "0.3.0")).toBe(-1);
    expect(compareReleaseVersions("0.3.0", "0.3.0-rc.1")).toBe(1);
    expect(compareReleaseVersions("0.3.0-beta.10", "0.3.0-beta.2")).toBe(1);
    expect(compareReleaseVersions("0.3.0-alpha", "0.3.0-beta")).toBe(-1);
    expect(compareReleaseVersions("0.3.0-beta", "0.3.0-beta.1")).toBe(-1);
    expect(compareReleaseVersions("0.3.0-1", "0.3.0-alpha")).toBe(-1);
  });

  it("refuses anything that is not a release version", () => {
    expect(() => compareReleaseVersions("v0.2.0", "0.2.0")).toThrow();
    expect(() => compareReleaseVersions("0.2", "0.2.0")).toThrow();
  });

  it("offers an update only when the latest release is newer than the running app", () => {
    expect(desktopUpdateAvailable("0.2.0", manifest("0.3.0"))).toBe(true);
    expect(desktopUpdateAvailable("0.3.0", manifest("0.3.0"))).toBe(false);
    expect(desktopUpdateAvailable("0.4.0-beta.1", manifest("0.3.0"))).toBe(false);
    expect(desktopUpdateAvailable("0.2.0", null)).toBe(false);
    expect(desktopUpdateAvailable("not a version", manifest("0.3.0"))).toBe(false);
  });
});

describe("the release manifest", () => {
  it("takes the version and the files the release job writes", () => {
    const parsed = DesktopReleaseManifest.safeParse({
      version: "0.3.0",
      files: [
        { name: "polen-mac-arm64.dmg", size: 182_000_000 },
        { name: "polen-linux-x86_64.AppImage", size: 190_000_000 },
      ],
    });
    expect(parsed.success).toBe(true);
  });

  it("refuses a version with a v, a file name with a path and a negative size", () => {
    expect(DesktopReleaseManifest.safeParse({ version: "v0.3.0", files: [] }).success).toBe(false);
    expect(DesktopReleaseManifest.safeParse({ version: "0.3.0", files: [{ name: "../x", size: 1 }] }).success).toBe(
      false,
    );
    expect(DesktopReleaseManifest.safeParse({ version: "0.3.0", files: [{ name: "x.dmg", size: -1 }] }).success).toBe(
      false,
    );
  });
});

describe("desktop installers", () => {
  it("have names without the version, so the latest download address never changes", () => {
    for (const installer of desktopInstallers) expect(installer.file).not.toMatch(/\d+\.\d+\.\d+/);
    expect(desktopInstallers.map((installer) => installer.file)).toEqual([
      "polen-mac-arm64.dmg",
      "polen-win-x64.exe",
      "polen-linux-x86_64.AppImage",
      "polen-linux-amd64.deb",
    ]);
  });

  it("download from the latest public release", () => {
    expect(desktopDownloadUrl("polen-mac-arm64.dmg")).toBe(
      "https://github.com/arvoreeducacao-oss/polen/releases/latest/download/polen-mac-arm64.dmg",
    );
  });

  it("download on the web through the gateway of the same site", () => {
    expect(desktopGatewayDownloadPath("polen-win-x64.exe")).toBe("/gateway/desktop/download/polen-win-x64.exe");
  });
});

describe("the system of a browser", () => {
  it("tells the Mac, Windows and Linux apart", () => {
    expect(desktopPlatformOf(macSafari)).toBe("mac");
    expect(desktopPlatformOf(windowsChrome)).toBe("windows");
    expect(desktopPlatformOf(linuxFirefox)).toBe("linux");
  });

  it("offers no installer on a phone, a tablet or a Chromebook", () => {
    expect(desktopPlatformOf(androidChrome)).toBeNull();
    expect(desktopPlatformOf(iphoneSafari)).toBeNull();
    expect(desktopPlatformOf(chromebook)).toBeNull();
    expect(desktopPlatformOf(macSafari, 5)).toBeNull();
  });
});

describe("the desktop app in a page", () => {
  it("reads the app version from the desktop app's user agent", () => {
    expect(desktopAppOf(desktopMac)).toEqual({ version: "0.2.0", platform: "mac" });
    expect(desktopAppOf(desktopWindows)).toEqual({ version: "0.3.0-beta.2", platform: "windows" });
  });

  it("is nothing in a plain browser", () => {
    expect(desktopAppOf(macSafari)).toBeNull();
    expect(desktopAppOf(windowsChrome)).toBeNull();
    expect(desktopAppOf(`${windowsChrome} Electron/45.3.0`)).toBeNull();
  });
});
