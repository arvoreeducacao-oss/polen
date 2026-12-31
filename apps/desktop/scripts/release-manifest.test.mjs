import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DesktopReleaseManifest } from "../../../packages/shared/src/desktop-release.ts";
import { releaseManifest, releaseVersionFromTag, writeReleaseManifest } from "./release-manifest.mjs";

const folders = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

describe("the release manifest", () => {
  it("reads the version from a release tag", () => {
    expect(releaseVersionFromTag("v0.3.0")).toBe("0.3.0");
    expect(releaseVersionFromTag("v1.2.3-beta.1")).toBe("1.2.3-beta.1");
    expect(releaseVersionFromTag("0.3.0")).toBeNull();
    expect(releaseVersionFromTag("v0.3")).toBeNull();
    expect(releaseVersionFromTag("")).toBeNull();
  });

  it("lists the installers in name order and leaves itself out", () => {
    expect(
      releaseManifest("v0.3.0", [
        { name: "polen-win-x64.exe", size: 30 },
        { name: "release.json", size: 1 },
        { name: "polen-mac-arm64.dmg", size: 10 },
      ]),
    ).toEqual({
      version: "0.3.0",
      files: [
        { name: "polen-mac-arm64.dmg", size: 10 },
        { name: "polen-win-x64.exe", size: 30 },
      ],
    });
  });

  it("refuses a tag that is not a release", () => {
    expect(() => releaseManifest("main", [])).toThrow("is not v<major>.<minor>.<patch>");
  });

  it("writes a manifest the engine accepts, next to the installers", () => {
    const folder = mkdtempSync(join(tmpdir(), "release-manifest-"));
    folders.push(folder);
    writeFileSync(join(folder, "polen-mac-arm64.dmg"), "dmg");
    writeFileSync(join(folder, "polen-linux-amd64.deb"), "deb file");
    mkdirSync(join(folder, "nested"));

    const written = writeReleaseManifest(folder, "v0.3.0");
    const saved = JSON.parse(readFileSync(join(folder, "release.json"), "utf8"));

    expect(saved).toEqual(written);
    expect(saved.files).toEqual([
      { name: "polen-linux-amd64.deb", size: 8 },
      { name: "polen-mac-arm64.dmg", size: 3 },
    ]);
    expect(DesktopReleaseManifest.parse(saved)).toEqual(saved);
  });
});
