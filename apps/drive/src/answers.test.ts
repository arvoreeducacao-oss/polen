import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DriveAnswerRead, DriveItem, DriveSearchResults } from "@polen/shared";
import { findPassages } from "./answers.ts";
import { verifyAuditChain } from "./audit.ts";
import { indexPendingItems } from "./search.ts";
import { blobRefOf, openTestDrive, type TestDrive } from "./test-drive.ts";

type Who = "ada" | "grace" | "lin";

let drive: TestDrive;
let board: DriveItem;
let policy: DriveItem;
let logo: DriveItem;
let dashboard: DriveItem;

const image = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
const imageRef = blobRefOf(image, "logo.png", "image/png");
const schools = Array.from({ length: 60 }, (_, index) => ({
  name: index === 41 ? "Gateway Charter School" : `School ${index}`,
  teachersReady: index === 41 ? 10 : index,
  teachers: 48,
}));
const dashboardHtml = new TextEncoder().encode(
  `<html><head><style>body{margin:0}</style></head><body><h1>Deep dive</h1><p>Teachers ready counts each teacher once.</p><div id="app"></div><script>const DATA = ${JSON.stringify({ schools })};\nconst TEMPLATE = "Hi! I'm your teacher";\nrender(DATA);</script></body></html>`,
);
const dashboardRef = blobRefOf(dashboardHtml, "index.html", "text/html");

const message = (id: string, role: "user" | "assistant", text: string) => ({
  id,
  role,
  text,
  attachments: [],
  model: null,
  createdAt: "2026-11-25T12:00:00.000Z",
});

const call = (who: Who, method: string, path: string, payload?: unknown) => drive.call(who, method, path, payload);

const policyBody = (aiReadsDrive: boolean) => ({
  sharing: "editors",
  teamFolders: "admins",
  trashDays: 30,
  offlineCopyDays: 30,
  aiReadsDrive,
});

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace", "lin"]);
  for (const who of ["ada", "grace", "lin"] as const) await drive.personId(who);
  await drive.database.query("UPDATE people SET role = 'admin' WHERE id = $1", [await drive.personId("ada")]);
  await drive.upload("ada", imageRef.sha256, image);
  await drive.upload("ada", dashboardRef.sha256, dashboardHtml);
  board = (await call("ada", "POST", "/folders", { title: "Board", parentId: null })).json as DriveItem;
  policy = (
    await call("ada", "POST", "/items", {
      title: "Discount policy",
      parentId: board.id,
      manifest: {
        kind: "conversation",
        messages: [
          message("m1", "user", "What discount do nonprofits get?"),
          message("m2", "assistant", `Nonprofits get 30% off, yearly billing only. ${"Detail. ".repeat(4000)}`),
        ],
      },
    })
  ).json as DriveItem;
  logo = (
    await call("ada", "POST", "/items", {
      title: "Logo",
      parentId: board.id,
      manifest: { kind: "file", blob: imageRef },
    })
  ).json as DriveItem;
  dashboard = (
    await call("ada", "POST", "/items", {
      title: "Deep dive",
      parentId: board.id,
      manifest: { kind: "artifact", artifactKind: "html", language: null, content: dashboardRef },
    })
  ).json as DriveItem;
  await call("ada", "PUT", `/items/${board.id}/grants`, {
    principal: { kind: "person", id: await drive.personId("grace") },
    role: "viewer",
  });
  await indexPendingItems(drive.database, drive.blobs);
});

afterAll(async () => {
  await drive.close();
});

describe("answers reading the Drive", () => {
  it("search and read only what the person can open, in parts, and record every read", async () => {
    expect((await call("grace", "GET", "/answers/status")).json).toEqual({ enabled: true });
    const found = (await call("grace", "GET", "/answers/search?q=nonprofits")).json as DriveSearchResults;
    expect(found.results.map((result) => result.item.id)).toEqual([policy.id]);
    expect(((await call("lin", "GET", "/answers/search?q=nonprofits")).json as DriveSearchResults).results).toEqual([]);
    expect((await call("lin", "GET", `/answers/items/${policy.id}`)).status).toBe(404);

    const first = (await call("grace", "GET", `/answers/items/${policy.id}`)).json as DriveAnswerRead;
    expect(first.path).toEqual(["Board"]);
    expect(first.text.startsWith("user: What discount do nonprofits get?\n\nassistant: Nonprofits get 30% off")).toBe(
      true,
    );
    expect(first.text).toHaveLength(20_000);
    expect(first.total).toBeGreaterThan(20_000);
    const rest = (await call("grace", "GET", `/answers/items/${policy.id}?offset=20000`)).json as DriveAnswerRead;
    expect(rest.offset).toBe(20_000);
    expect(rest.text.length).toBe(first.total - 20_000);

    const reads = await drive.database.query(
      "SELECT actor_id, details FROM audit_events WHERE action = 'item.read_by_ai' ORDER BY seq",
    );
    expect(reads.rows).toEqual([
      { actor_id: await drive.personId("grace"), details: { version: 1, offset: 0 } },
      { actor_id: await drive.personId("grace"), details: { version: 1, offset: 20_000 } },
    ]);
  });

  it("describe what cannot be read as text, and list a folder's contents the person can open", async () => {
    const file = (await call("grace", "GET", `/answers/items/${logo.id}`)).json as DriveAnswerRead;
    expect(file.text).toBe("[logo.png (image/png) cannot be read as text.]");
    expect(file.image).toEqual({ mediaType: "image/png", size: image.byteLength });
    expect(((await call("grace", "GET", `/answers/items/${policy.id}`)).json as DriveAnswerRead).image).toBeNull();
    const folder = (await call("grace", "GET", `/answers/items/${board.id}`)).json as DriveAnswerRead;
    expect(folder.text).toBe(
      `This folder holds:\n- Deep dive (artifact, drive:${dashboard.id})\n- Discount policy (conversation, drive:${policy.id})\n- Logo (file, drive:${logo.id})`,
    );
  });

  it("point to the code a dashboard keeps out of its text, read that code, and jump to a word in it", async () => {
    const text = (await call("grace", "GET", `/answers/items/${dashboard.id}`)).json as DriveAnswerRead;
    expect(text.text).toBe("Deep dive Teachers ready counts each teacher once.");
    expect(text.view).toBe("text");
    expect(text.sourceTotal).toBe(dashboardHtml.byteLength);
    expect(text.matches).toBeNull();

    const source = (await call("grace", "GET", `/answers/items/${dashboard.id}?view=source`)).json as DriveAnswerRead;
    expect(source.view).toBe("source");
    expect(source.total).toBe(dashboardHtml.byteLength);
    expect(source.text).toContain('const TEMPLATE = "Hi! I\'m your teacher";');
    expect(source.sourceTotal).toBeNull();

    const found = (await call("grace", "GET", `/answers/items/${dashboard.id}?view=source&find=gateway%20charter`))
      .json as DriveAnswerRead;
    expect(found.matches).toBe(1);
    expect(found.offset).toBe(0);
    const at = new TextDecoder().decode(dashboardHtml).indexOf("Gateway Charter");
    expect(found.text.startsWith(`[at ${at - 300}]\n`)).toBe(true);
    expect(found.text).toContain('"name":"Gateway Charter School","teachersReady":10,"teachers":48');
    expect(found.text.length).toBeLessThan(1_100);

    const none = (await call("grace", "GET", `/answers/items/${dashboard.id}?find=nowhere`)).json as DriveAnswerRead;
    expect(none).toMatchObject({ text: "", matches: 0 });

    const conversation = (await call("grace", "GET", `/answers/items/${policy.id}?view=source`))
      .json as DriveAnswerRead;
    expect(conversation.view).toBe("text");
    expect(conversation.sourceTotal).toBeNull();

    const reads = await drive.database.query(
      "SELECT details FROM audit_events WHERE action = 'item.read_by_ai' AND item_id = $1 ORDER BY seq",
      [dashboard.id],
    );
    expect(reads.rows.map((row) => row.details)).toEqual([
      { version: 1, offset: 0 },
      { version: 1, offset: 0, view: "source" },
      { version: 1, offset: 0, view: "source", find: true },
      { version: 1, offset: 0, find: true },
    ]);
  });

  it("find passages at the offsets of the original text, taking the word literally", () => {
    const body = `${"İ".repeat(400)}Gateway`;
    expect(findPassages(body, "gateway")).toEqual({ text: `[at 100]\n${body.slice(100)}`, matches: 1 });
    expect(findPassages("axb a.b", "a.b")).toEqual({ text: "[at 0]\naxb a.b", matches: 1 });
  });

  it("hand an image file to the AI as its bytes, only to someone who can open it, and record the read", async () => {
    const shown = await drive.rawAs("grace", "GET", `/answers/items/${logo.id}/image`);
    expect(shown.status).toBe(200);
    expect(shown.headers.get("content-type")).toBe("image/png");
    expect(shown.headers.get("x-content-type-options")).toBe("nosniff");
    expect(shown.bytes).toEqual(image);
    const last = await drive.database.query(
      "SELECT actor_id, item_id, details FROM audit_events WHERE action = 'item.read_by_ai' ORDER BY seq DESC LIMIT 1",
    );
    expect(last.rows).toEqual([
      { actor_id: await drive.personId("grace"), item_id: logo.id, details: { version: 1, image: true } },
    ]);

    expect((await drive.rawAs("lin", "GET", `/answers/items/${logo.id}/image`)).status).toBe(404);
    expect((await drive.rawAs("grace", "GET", `/answers/items/${policy.id}/image`)).status).toBe(404);
    expect((await drive.rawAs("grace", "GET", `/answers/items/${board.id}/image`)).status).toBe(404);
  });

  it("stop when the company turns AI reading off", async () => {
    await call("ada", "PUT", "/admin/policy", policyBody(false));
    expect((await call("grace", "GET", "/answers/status")).json).toEqual({ enabled: false });
    expect(await call("grace", "GET", "/answers/search?q=nonprofits")).toEqual({
      status: 403,
      json: { error: "ai_reading_off" },
    });
    expect((await call("grace", "GET", `/answers/items/${policy.id}`)).status).toBe(403);
    expect((await drive.rawAs("grace", "GET", `/answers/items/${logo.id}/image`)).status).toBe(403);
    expect((await call("grace", "GET", "/search?q=nonprofits")).status).toBe(200);
    await call("ada", "PUT", "/admin/policy", policyBody(true));
    expect((await call("grace", "GET", "/answers/search?q=x&limit=50")).status).toBe(400);
    expect(await verifyAuditChain(drive.database)).toMatchObject({ ok: true });
  });
});
