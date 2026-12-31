import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { defaultDrivePolicy, type DriveItem, type DriveMe, type ScreensFile } from "@polen/shared";
import { openTestDrive, type TestDrive } from "./test-drive.ts";

type Who = "ada" | "grace";

let drive: TestDrive;
let orders: ScreensFile;

const call = (who: Who, method: string, path: string, payload?: unknown) => drive.call(who, method, path, payload);
const readOnlyAnswer = { status: 409, json: { error: "read_only" } };
const screen = (name: string) => ({ name, section: "Orders", html: `<main>${name}</main>` });

async function setReadOnly(screensReadOnly: boolean): Promise<void> {
  const saved = await call("ada", "PUT", "/admin/policy", { ...defaultDrivePolicy, screensReadOnly });
  expect(saved.status).toBe(200);
}

type ListedTool = { name: string; annotations?: { readOnlyHint?: boolean } };

async function listedTools(who: Who): Promise<ListedTool[]> {
  const answered = await call(who, "POST", "/screens-tools/mcp?session=chat_northwind_01&model=Northwind%20Large", {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/list",
    params: {},
  });
  return (answered.json.result as { tools?: ListedTool[] }).tools ?? [];
}

async function toolNames(who: Who): Promise<string[]> {
  return (await listedTools(who)).map((tool) => tool.name);
}

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace"]);
  await drive.database.query("UPDATE people SET role = 'admin' WHERE id = $1", [await drive.personId("ada")]);
  orders = (await call("ada", "POST", "/screens-files", { title: "Orders app", parentId: null })).json as ScreensFile;
  expect((await call("ada", "POST", `/screens-files/${orders.item.id}/screens`, screen("Order list"))).status).toBe(
    201,
  );
  await call("ada", "PUT", `/items/${orders.item.id}/grants`, {
    principal: { kind: "person", id: await drive.personId("grace") },
    role: "editor",
  });
});

afterAll(async () => {
  await drive.close();
});

describe("Screens files when the company makes them read only", () => {
  it("stay writable until an admin turns it on", async () => {
    expect(((await call("grace", "GET", `/items/${orders.item.id}`)).json as DriveItem).readOnly).toBeUndefined();
    expect(((await call("grace", "GET", "/me")).json as DriveMe).screensReadOnly).toBeUndefined();
    expect(await toolNames("grace")).toContain("screens_write_screen");
  });

  it("open and read as before, marked read only", async () => {
    await setReadOnly(true);
    expect(((await call("grace", "GET", `/items/${orders.item.id}`)).json as DriveItem).readOnly).toBe(true);
    expect(((await call("grace", "GET", "/me")).json as DriveMe).screensReadOnly).toBe(true);
    expect((await call("grace", "GET", `/screens-files/${orders.item.id}`)).status).toBe(200);
    expect((await call("grace", "GET", `/screens-files/${orders.item.id}/screens/order-list`)).status).toBe(200);
    expect((await call("grace", "GET", `/items/${orders.item.id}/comments`)).status).toBe(200);
  });

  it("refuse new screens, new files, proposals and comments, even to the owner", async () => {
    await setReadOnly(true);
    for (const who of ["ada", "grace"] as const) {
      expect(await call(who, "POST", `/screens-files/${orders.item.id}/screens`, screen("Order detail"))).toEqual(
        readOnlyAnswer,
      );
      expect(await call(who, "POST", `/screens-files/${orders.item.id}/proposals`, { title: "Checkout" })).toEqual(
        readOnlyAnswer,
      );
      expect(await call(who, "POST", `/items/${orders.item.id}/comments`, { body: "Looks good" })).toEqual(
        readOnlyAnswer,
      );
    }
    expect(await call("ada", "POST", "/screens-files", { title: "Billing app", parentId: null })).toEqual(
      readOnlyAnswer,
    );
  });

  it("leave only the reading tools to AI tools", async () => {
    await setReadOnly(true);
    const names = await toolNames("grace");
    expect(names).toContain("screens_read_screen");
    expect(names).toContain("screens_open");
    expect(names).not.toContain("screens_write_screen");
    expect(names).not.toContain("screens_create_file");
    expect(names).not.toContain("screens_comment");
    expect((await listedTools("grace")).every((tool) => tool.annotations?.readOnlyHint === true)).toBe(true);
  });

  it("take changes again once an admin turns it off", async () => {
    await setReadOnly(false);
    expect(
      (await call("grace", "POST", `/screens-files/${orders.item.id}/screens`, screen("Order detail"))).status,
    ).toBe(201);
    expect(await toolNames("grace")).toContain("screens_write_screen");
  });
});
