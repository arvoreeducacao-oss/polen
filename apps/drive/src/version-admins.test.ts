import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DriveItem } from "@polen/shared";
import { blobRefOf, openTestDrive, type TestDrive } from "./test-drive.ts";

let drive: TestDrive;
let calculator: DriveItem;

const calculatorPage = new TextEncoder().encode("<html><body>Pricing calculator</body></html>");
const calculatorRef = blobRefOf(calculatorPage, "index.html", "text/html");
const artifact = { kind: "artifact", artifactKind: "html", language: null, content: calculatorRef };

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace"]);
  await drive.upload("ada", calculatorRef.sha256, calculatorPage);
  for (const who of ["ada", "grace"]) await drive.personId(who);
  calculator = (await drive.call("ada", "POST", "/items", { title: "Calculator", parentId: null, manifest: artifact }))
    .json as unknown as DriveItem;
  await drive.database.query(
    `INSERT INTO grants (item_id, principal_kind, principal_id, role, created_by)
     VALUES ($1, 'person', $2, 'editor', $3)`,
    [calculator.id, await drive.personId("grace"), await drive.personId("ada")],
  );
  await drive.call("grace", "POST", `/items/${calculator.id}/versions`, { baseVersion: 1, manifest: artifact });
});

afterAll(async () => {
  await drive.close();
});

const adminIds = async (number: number) =>
  (
    (await drive.call("grace", "GET", `/items/${calculator.id}/versions/${number}`)).json as {
      adminAuthorIds: string[];
    }
  ).adminAuthorIds;

describe("version authors who are admins", () => {
  it("names no admin while the author is a member", async () => {
    expect(await adminIds(1)).toEqual([]);
    expect(await adminIds(2)).toEqual([]);
  });

  it("names the author of a version only while that person is an active admin", async () => {
    const ada = await drive.personId("ada");
    await drive.database.query("UPDATE people SET role = 'admin' WHERE id = $1", [ada]);
    expect(await adminIds(1)).toEqual([ada]);
    expect(await adminIds(2)).toEqual([]);
    await drive.database.query("UPDATE people SET active = false WHERE id = $1", [ada]);
    expect(await adminIds(1)).toEqual([]);
    await drive.database.query("UPDATE people SET active = true, role = 'member' WHERE id = $1", [ada]);
    expect(await adminIds(1)).toEqual([]);
  });
});
