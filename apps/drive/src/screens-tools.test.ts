import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ScreenDetail, ScreensFile, ScreensLiveRead } from "@polen/shared";
import { openTestDrive, type TestDrive } from "./test-drive.ts";

type Who = "ada" | "grace" | "rita";

let drive: TestDrive;
let studentApp: ScreensFile;

const call = (who: Who, method: string, path: string, payload?: unknown) => drive.call(who, method, path, payload);
const tools = (query = "?session=chat_northwind_01&model=Northwind%20Large") => `/screens-tools/mcp${query}`;

type RpcResult = { content: { type: string; text?: string }[]; isError?: boolean };

async function rpc(who: Who, method: string, params: unknown, path = tools()) {
  const answered = await call(who, "POST", path, { jsonrpc: "2.0", id: 1, method, params });
  return { status: answered.status, result: answered.json.result as RpcResult & { tools?: { name: string }[] } };
}

const textOf = (result: RpcResult) => JSON.parse(result.content[0]?.text ?? "null") as Record<string, unknown>;

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace", "rita"]);
  for (const who of ["ada", "grace", "rita"] as const) await drive.personId(who);
  studentApp = (await call("ada", "POST", "/screens-files", { title: "Student app", parentId: null }))
    .json as ScreensFile;
  await call("ada", "PUT", `/items/${studentApp.item.id}/grants`, {
    principal: { kind: "person", id: await drive.personId("grace") },
    role: "viewer",
  });
});

afterAll(async () => {
  await drive.close();
});

describe("Screens tools for a person's own assistant", () => {
  it("serves only the Screens tools to the person's engine", async () => {
    const listed = await rpc("ada", "tools/list", {});
    expect(listed.status).toBe(200);
    const names = (listed.result.tools ?? []).map((tool) => tool.name);
    expect(names).toContain("screens_open");
    expect(names).toContain("screens_write_screen");
    expect(names.every((name) => name.startsWith("screens_"))).toBe(true);
  });

  it("draws as the person, marked as made by the model, and shows the assistant on the canvas", async () => {
    const drawn = await rpc("ada", "tools/call", {
      name: "screens_write_screen",
      arguments: {
        fileId: studentApp.item.id,
        name: "Reading list",
        section: "Library",
        html: '<main data-el="list">Books</main>',
      },
    });
    expect(drawn.result.isError).toBeFalsy();
    const saved = textOf(drawn.result);
    expect(saved).toMatchObject({ screen: "reading-list", version: 1 });

    const detail = (await call("ada", "GET", `/screens-files/${studentApp.item.id}/screens/reading-list`))
      .json as ScreenDetail;
    expect(detail.versions[0]?.madeBy).toEqual({ type: "ai", model: "Northwind Large" });

    const live = (await call("grace", "GET", `/screens-files/${studentApp.item.id}/live`)).json as ScreensLiveRead;
    expect(live.agents).toEqual([
      expect.objectContaining({
        handle: "polen",
        via: "ada",
        session: "chat_northwind_01",
        action: "drew",
        screen: "reading-list",
        version: 1,
      }),
    ]);
  });

  it("keeps each person to what they can open", async () => {
    const outside = await rpc("rita", "tools/call", {
      name: "screens_open",
      arguments: { fileId: studentApp.item.id },
    });
    expect(outside.result.isError).toBe(true);
    const viewer = await rpc("grace", "tools/call", {
      name: "screens_write_screen",
      arguments: { fileId: studentApp.item.id, name: "Shelf", section: "Library", html: "<main></main>" },
    });
    expect(viewer.result.isError).toBe(true);
  });

  it("refuses a missing session or model, and follows the company's AI reading switch", async () => {
    expect((await call("ada", "POST", tools("?model=Northwind"), { jsonrpc: "2.0", id: 1 })).status).toBe(400);
    expect((await call("ada", "POST", tools("?session=chat_01"), { jsonrpc: "2.0", id: 1 })).status).toBe(400);
    await drive.database.query("UPDATE people SET role = 'admin' WHERE id = $1", [await drive.personId("ada")]);
    const policy = (aiReadsDrive: boolean) => ({
      sharing: "editors",
      teamFolders: "admins",
      trashDays: 30,
      offlineCopyDays: 30,
      aiReadsDrive,
    });
    await call("ada", "PUT", "/admin/policy", policy(false));
    const off = await call("ada", "POST", tools(), { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
    expect(off.status).toBe(403);
    expect(off.json.error).toBe("ai_reading_off");
    await call("ada", "PUT", "/admin/policy", policy(true));
  });
});
