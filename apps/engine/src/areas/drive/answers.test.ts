import { describe, expect, it } from "vitest";
import type { TurnRequest } from "../../chat/chat-service.ts";
import { driveAnswers } from "./answers.ts";
import { DriveClient } from "./client.ts";

const item = {
  id: "item_policy_01",
  kind: "conversation",
  title: "Discount policy",
  parentId: "folder_board_1",
  ownerId: "person_iara_001",
  ownerName: "Iara Teles",
  teamFolder: false,
  currentVersion: 3,
  access: { owner: false, role: "viewer" },
  starred: false,
  createdAt: "2026-11-20T12:00:00.000Z",
  updatedAt: "2026-11-24T12:00:00.000Z",
  trashedAt: null,
};

const photo = { ...item, id: "item_photo_001", kind: "file", title: "School visit" };
const dashboard = { ...item, id: "item_deep_dive1", kind: "artifact", title: "Deep dive" };
const bigPhoto = { ...photo, id: "item_photo_big", title: "School visit, full size" };
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1]);

function fakeDrive(options: { enabled?: boolean; reading?: "ok" | "off" } = {}) {
  const seen: string[] = [];
  const client = new DriveClient({
    baseUrl: "http://drive.internal:8090",
    sign: () => "signed",
    fetch: (async (input: string | URL | Request) => {
      const url = new URL(String(input));
      seen.push(`${url.pathname}${url.search}`);
      if (url.pathname === "/drive/api/answers/status") return Response.json({ enabled: options.enabled ?? true });
      if (options.reading === "off") return Response.json({ error: "ai_reading_off" }, { status: 403 });
      if (url.pathname === "/drive/api/answers/search") {
        return Response.json({
          results: [{ item, snippet: "Nonprofits get 30% off, yearly billing only.", path: ["Board"] }],
        });
      }
      if (url.pathname === "/drive/api/answers/items/item_photo_001/image") {
        return new Response(jpeg, { headers: { "content-type": "image/jpeg" } });
      }
      for (const file of [photo, bigPhoto]) {
        if (url.pathname !== `/drive/api/answers/items/${file.id}`) continue;
        const size = file === photo ? jpeg.byteLength : 9 * 1024 * 1024;
        const text = "[visit.jpg (image/jpeg) cannot be read as text.]";
        return Response.json({
          item: file,
          path: ["Visits"],
          text,
          offset: 0,
          total: text.length,
          image: { mediaType: "image/jpeg", size },
        });
      }
      if (url.pathname === "/drive/api/answers/items/item_deep_dive1") {
        const view = url.searchParams.get("view") ?? "text";
        const find = url.searchParams.get("find");
        if (find) {
          return Response.json({
            item: dashboard,
            path: [],
            text: '[at 16068]\n{"name":"Gateway Charter School","teachersReady":10}',
            offset: 0,
            total: 149_032,
            view,
            matches: 2,
          });
        }
        return Response.json({
          item: dashboard,
          path: [],
          text: "Deep dive. Teachers ready counts each teacher once.",
          offset: 0,
          total: 51,
          view,
          sourceTotal: 149_032,
        });
      }
      if (url.pathname === "/drive/api/answers/items/item_policy_01") {
        const offset = Number(url.searchParams.get("offset") ?? "0");
        return Response.json({
          item,
          path: ["Board"],
          text: offset === 0 ? "user: What discount?" : "assistant: 30% off.",
          offset,
          total: 39,
        });
      }
      return Response.json({ error: "not_found" }, { status: 404 });
    }) as typeof fetch,
  });
  return { client, seen };
}

const request = {} as TurnRequest;
const context = { conversationId: "chat_1", signal: new AbortController().signal };

describe("answers that read the Drive", () => {
  it("offer the tools only when the Drive is connected and the company allows it, asking once a minute", async () => {
    expect(await driveAnswers(null)("chat_1", request)).toEqual({ instructions: [], tools: [] });

    const off = fakeDrive({ enabled: false });
    expect((await driveAnswers(off.client)("chat_1", request)).tools).toEqual([]);

    let now = 0;
    const on = fakeDrive();
    const contributor = driveAnswers(on.client, () => now);
    const first = await contributor("chat_1", request);
    expect(first.tools.map((tool) => tool.definition.name)).toEqual(["drive_search", "drive_read"]);
    expect(first.instructions).toHaveLength(1);
    await contributor("chat_1", request);
    now = 61_000;
    await contributor("chat_1", request);
    expect(on.seen).toEqual(["/drive/api/answers/status", "/drive/api/answers/status"]);
  });

  it("search, then read in parts, citing the item once", async () => {
    const { client, seen } = fakeDrive();
    const [search, read] = (await driveAnswers(client)("chat_1", request)).tools;
    const found = await search?.run({ query: "nonprofit discount", kind: "conversation" }, context);
    expect(found).toEqual({
      output:
        "1. Discount policy (conversation, drive:item_policy_01)\n   In Board, owned by Iara Teles, updated 2026-11-24. Link: /drive/i/item_policy_01\n   Nonprofits get 30% off, yearly billing only.",
      isError: false,
    });

    const first = await read?.run({ itemId: "item_policy_01" }, context);
    expect(first?.output).toBe(
      "Discount policy (conversation, drive:item_policy_01), in Board, version 3. Link: /drive/i/item_policy_01\n\nuser: What discount?\n\n[Continues. Read again with offset 20 for the rest, or use find to jump to a part.]",
    );
    expect(first?.parts).toEqual([{ type: "source", url: "/drive/i/item_policy_01", title: "Discount policy" }]);
    const rest = await read?.run({ itemId: "item_policy_01", offset: 20 }, context);
    expect(rest?.output.endsWith("assistant: 30% off.\n\n[End of item.]")).toBe(true);
    expect(rest?.parts).toEqual([]);
    expect(seen.slice(1)).toEqual([
      "/drive/api/answers/search?q=nonprofit+discount&limit=10&kind=conversation",
      "/drive/api/answers/items/item_policy_01",
      "/drive/api/answers/items/item_policy_01?offset=20",
    ]);
  });

  it("tell the model a dashboard keeps its numbers in code, and jump to a word in that code", async () => {
    const { client, seen } = fakeDrive();
    const [, read] = (await driveAnswers(client)("chat_1", request)).tools;
    const text = await read?.run({ itemId: "item_deep_dive1" }, context);
    expect(text?.output).toBe(
      'Deep dive (artifact, drive:item_deep_dive1), in the top level, version 3. Link: /drive/i/item_deep_dive1\n\nDeep dive. Teachers ready counts each teacher once.\n\n[This text leaves out 148981 characters of code and data, such as the numbers a dashboard shows. Read it with view "source", and use find to jump to the part you need.]\n\n[End of item.]',
    );
    const found = await read?.run({ itemId: "item_deep_dive1", view: "source", find: "Gateway Charter" }, context);
    expect(found?.output).toBe(
      'Deep dive (artifact, drive:item_deep_dive1), in the top level, version 3, full code. Link: /drive/i/item_deep_dive1\n\n[at 16068]\n{"name":"Gateway Charter School","teachersReady":10}\n\n[2 matches in 149032 characters. Read with the same view from an offset shown above for more around a passage.]',
    );
    expect(seen.slice(1)).toEqual([
      "/drive/api/answers/items/item_deep_dive1",
      "/drive/api/answers/items/item_deep_dive1?view=source&find=Gateway+Charter",
    ]);
  });

  it("hand a photo to the model as an image, and say so when it is too large to show", async () => {
    const { client, seen } = fakeDrive();
    const [, read] = (await driveAnswers(client)("chat_1", request)).tools;
    const shown = await read?.run({ itemId: "item_photo_001" }, context);
    expect(shown?.isError).toBe(false);
    expect(shown?.images).toEqual([{ mime: "image/jpeg", base64: Buffer.from(jpeg).toString("base64") }]);
    expect(shown?.output).toBe(
      "School visit (file, drive:item_photo_001), in Visits, version 3. Link: /drive/i/item_photo_001\n\n[visit.jpg (image/jpeg) cannot be read as text.]\n\n[The image itself is attached to this result.]\n\n[End of item.]",
    );

    const big = await read?.run({ itemId: "item_photo_big" }, context);
    expect(big?.images).toBeUndefined();
    expect(big?.output).toContain("[An image over 5 MB, too large for the model to see.]");
    expect(seen.filter((path) => path.endsWith("/image"))).toEqual(["/drive/api/answers/items/item_photo_001/image"]);
  });

  it("explain refusals to the model and reject bad input before calling the Drive", async () => {
    const off = fakeDrive({ reading: "off" });
    const [search, read] = (await driveAnswers(off.client)("chat_1", request)).tools;
    expect(await search?.run({ query: "pricing" }, context)).toEqual({
      output: "The company has turned off AI access to the Drive.",
      isError: true,
    });
    expect(await read?.run({ itemId: "item_missing_1" }, context)).toMatchObject({ isError: true });
    const calls = off.seen.length;
    expect((await read?.run({ itemId: "../admin/policy" }, context))?.isError).toBe(true);
    expect((await search?.run({ query: "" }, context))?.isError).toBe(true);
    expect(off.seen).toHaveLength(calls);
  });
});
