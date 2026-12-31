import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DriveItem, DriveVersion, DriveVersionList } from "@polen/shared";
import { blobRefOf, openTestDrive, type TestDrive } from "./test-drive.ts";

let drive: TestDrive;
let calculator: DriveItem;

const page = (text: string) => new TextEncoder().encode(`<h1>${text}</h1>`);
const manifest = (text: string) => ({
  kind: "artifact",
  artifactKind: "html",
  language: null,
  content: blobRefOf(page(text), "index.html", "text/html"),
});

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace", "lin"]);
  for (const text of ["First", "Second", "Third"]) {
    const ref = manifest(text).content;
    await drive.upload("ada", ref.sha256, page(text));
  }
  calculator = (
    await drive.call("ada", "POST", "/items", { title: "Calculator", parentId: null, manifest: manifest("First") })
  ).json as DriveItem;
  await drive.call("ada", "POST", `/items/${calculator.id}/versions`, { baseVersion: 1, manifest: manifest("Second") });
  await drive.call("ada", "POST", `/items/${calculator.id}/versions`, { baseVersion: 2, manifest: manifest("Third") });
  await drive.call("ada", "PUT", `/items/${calculator.id}/grants`, {
    principal: { kind: "person", id: await drive.personId("grace") },
    role: "viewer",
  });
  await drive.call("ada", "PUT", `/items/${calculator.id}/grants`, {
    principal: { kind: "person", id: await drive.personId("lin") },
    role: "editor",
  });
});

afterAll(async () => {
  await drive.close();
});

describe("versions", () => {
  it("lists every version, newest first, with who saved it", async () => {
    const list = (await drive.call("grace", "GET", `/items/${calculator.id}/versions`)).json as DriveVersionList;
    expect(list.versions.map((version) => version.number)).toEqual([3, 2, 1]);
    expect(list.versions[0]?.author).toMatchObject({ email: "ada@northwind.example.com" });
    expect((await drive.call("rui", "GET", `/items/${calculator.id}/versions`)).status).toBe(401);
  });

  it("restores an older version as the next one, for people who can edit", async () => {
    expect(
      (await drive.call("grace", "POST", `/items/${calculator.id}/versions/1/restore`, { baseVersion: 3 })).status,
    ).toBe(403);
    const restored = await drive.call("lin", "POST", `/items/${calculator.id}/versions/1/restore`, { baseVersion: 3 });
    expect(restored.status).toBe(201);
    expect((restored.json as DriveItem).currentVersion).toBe(4);
    const fourth = (await drive.call("ada", "GET", `/items/${calculator.id}/versions/4`)).json as DriveVersion;
    expect(fourth.manifest).toEqual(manifest("First"));
    const bytes = await drive.download("grace", calculator.id, manifest("First").content.sha256);
    expect(new TextDecoder().decode(bytes.bytes)).toBe("<h1>First</h1>");
    const audit = await drive.database.query(
      "SELECT details FROM audit_events WHERE action = 'item.version_added' ORDER BY seq DESC LIMIT 1",
    );
    expect(audit.rows[0]?.details).toEqual({ version: 4, restoredFrom: 1 });
  });

  it("refuses a restore based on an old current version, the current version itself, and chats", async () => {
    expect(await drive.call("ada", "POST", `/items/${calculator.id}/versions/2/restore`, { baseVersion: 3 })).toEqual({
      status: 409,
      json: { error: "version_conflict" },
    });
    expect(
      (await drive.call("ada", "POST", `/items/${calculator.id}/versions/4/restore`, { baseVersion: 4 })).status,
    ).toBe(400);
    const chat = (
      await drive.call("ada", "POST", "/items", {
        title: "Weekly",
        parentId: null,
        manifest: { kind: "conversation", messages: [] },
      })
    ).json as DriveItem;
    await drive.call("ada", "POST", `/items/${chat.id}/versions`, {
      baseVersion: 1,
      manifest: { kind: "conversation", messages: [] },
    });
    expect((await drive.call("ada", "POST", `/items/${chat.id}/versions/1/restore`, { baseVersion: 2 })).status).toBe(
      403,
    );
  });
});
