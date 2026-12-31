import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { desktopInstallerInternalPath } from "@polen/shared";
import { openTestDrive, type TestDrive } from "./test-drive.ts";

let drive: TestDrive;

beforeAll(async () => {
  drive = await openTestDrive(["ada"]);
});

afterAll(async () => {
  await drive.close();
});

describe("desktop installer links", () => {
  it("answer only the gateway, with a link for a known installer or nothing when it is missing", async () => {
    const unsigned = await drive.raw(desktopInstallerInternalPath, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ file: "polen-win-x64.exe" }),
    });
    expect(unsigned.status).toBe(401);

    expect((await drive.fromGateway(desktopInstallerInternalPath, { file: "polen-win-x64.exe" })).json).toEqual({
      url: null,
    });

    drive.blobs.desktopInstallerUrl = async (file) => `https://storage.northwind.example.com/${file}?signed=1`;
    const found = await drive.fromGateway(desktopInstallerInternalPath, { file: "polen-mac-arm64.dmg" });
    expect(found.status).toBe(200);
    expect(found.json).toEqual({ url: "https://storage.northwind.example.com/polen-mac-arm64.dmg?signed=1" });

    expect((await drive.fromGateway(desktopInstallerInternalPath, { file: "release.json" })).status).toBe(400);
    expect((await drive.fromGateway(desktopInstallerInternalPath, { file: "../blobs/x" })).status).toBe(400);
  });
});

describe("the desktop release manifest", () => {
  it("answers any signed device of the company with the latest release, or none", async () => {
    expect(await drive.call("ada", "GET", "/desktop-release")).toEqual({ status: 200, json: { latest: null } });

    const manifest = { version: "0.2.5", files: [{ name: "polen-win-x64.exe", size: 175_787_243 }] };
    drive.blobs.desktopReleaseManifest = async () => manifest;
    expect(await drive.call("ada", "GET", "/desktop-release")).toEqual({ status: 200, json: { latest: manifest } });
    expect(await drive.callFromDesktop("ada", "dev_0123456789abcdef", "GET", "/desktop-release")).toEqual({
      status: 200,
      json: { latest: manifest },
    });

    const unsigned = await drive.raw("/drive/api/desktop-release");
    expect(unsigned.status).toBe(401);
  });
});
