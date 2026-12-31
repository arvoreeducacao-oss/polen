import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openTestDrive, type TestDrive } from "./test-drive.ts";

let drive: TestDrive;

beforeAll(async () => {
  drive = await openTestDrive(["ada"]);
});

afterAll(async () => {
  await drive.close();
});

describe("calls from a desktop, re-signed by the gateway", () => {
  it("are the person of the desktop's computer, and the Drive records which desktop it was", async () => {
    const me = await drive.callFromDesktop("ada", "dev_0123456789abcdef", "GET", "/me");
    expect(me.status).toBe(200);
    expect(me.json).toMatchObject({ email: "ada@northwind.example.com" });
    const devices = await drive.database.query("SELECT id, kind, name FROM devices WHERE kind = 'desktop'");
    expect(devices.rows).toEqual([
      { id: "desktop:moss-ada/dev_0123456789abcdef", kind: "desktop", name: "moss-ada/dev_0123456789abcdef" },
    ]);
    expect((await drive.call("ada", "GET", "/me")).json).toMatchObject({ id: me.json.id });
  });

  it("stop working when the Drive revokes that desktop, while the computer keeps working", async () => {
    await drive.database.query(
      "UPDATE devices SET revoked_at = now() WHERE id = 'desktop:moss-ada/dev_0123456789abcdef'",
    );
    expect(await drive.callFromDesktop("ada", "dev_0123456789abcdef", "GET", "/me")).toEqual({
      status: 401,
      json: { error: "device_revoked" },
    });
    expect((await drive.call("ada", "GET", "/me")).status).toBe(200);
  });

  it("refuse a call that claims to be a desktop but carries the computer's key", async () => {
    expect(await drive.callAsDesktopWithComputerKey("ada", "dev_fedcba9876543210", "GET", "/me")).toEqual({
      status: 401,
      json: { error: "signed_out" },
    });
  });

  it("refuse a desktop of a computer nobody owns", async () => {
    expect((await drive.callFromDesktop("mallory", "dev_0123456789abcdef", "GET", "/me")).status).toBe(401);
  });
});
