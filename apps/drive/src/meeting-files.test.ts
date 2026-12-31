import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  driveMeetingListPath,
  driveMeetingSavePath,
  type DocumentBlock,
  type DriveMeetingFile,
  type DriveVersion,
} from "@polen/shared";
import { carryBlockIds } from "./meeting-content.ts";
import { openTestDrive, testPublicUrl, type TestDrive } from "./test-drive.ts";

let drive: TestDrive;

const ownerEmail = "ada@northwind.example.com";
const plan = ["# Launch plan", "## Steps", "- Write the page", "- Call the partners"].join("\n");

const save = (meeting: string, markdown: string, more: Record<string, unknown> = {}) =>
  drive.fromMeetings(driveMeetingSavePath, {
    ownerEmail,
    meeting,
    file: 1,
    title: "Launch plan",
    kind: "document",
    markdown,
    baseVersion: null,
    ...more,
  });

async function blocksOf(id: string, version: number): Promise<{ content: string; blocks: DocumentBlock[] }> {
  const found = (await drive.call("ada", "GET", `/items/${id}/versions/${version}`)).json as unknown as DriveVersion;
  if (found.manifest.kind !== "artifact") throw new Error("not an artifact");
  const { bytes } = await drive.download("ada", id, found.manifest.content.sha256);
  const content = new TextDecoder().decode(bytes);
  return { content, blocks: (JSON.parse(content) as { blocks: DocumentBlock[] }).blocks };
}

async function personWrites(file: DriveMeetingFile, change: (blocks: DocumentBlock[]) => DocumentBlock[]) {
  const { blocks } = await blocksOf(file.id, file.version);
  const bytes = new TextEncoder().encode(JSON.stringify({ schemaVersion: 1, blocks: change(blocks) }));
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  await drive.upload("ada", sha256, bytes);
  const saved = await drive.call("ada", "POST", `/items/${file.id}/versions`, {
    baseVersion: file.version,
    manifest: {
      kind: "artifact",
      artifactKind: "document",
      language: null,
      content: { sha256, size: bytes.byteLength, mediaType: "application/json", name: "document.json" },
    },
  });
  expect(saved.status).toBeLessThan(300);
}

const rewrite = (from: string, to: string) => (blocks: DocumentBlock[]) =>
  JSON.parse(JSON.stringify(blocks).replace(from, to)) as DocumentBlock[];

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace"]);
  await drive.personId("ada");
  await drive.personId("grace");
});

afterAll(async () => {
  await drive.close();
});

describe("files a meeting leaves in the Drive", () => {
  it("creates an editable document that only the caller opens, and answers its link", async () => {
    const made = await save("meeting-one", plan);
    const file = made.json as unknown as DriveMeetingFile;
    expect(made.status).toBe(200);
    expect(file).toMatchObject({ title: "Launch plan", kind: "document", version: 1, meeting: "meeting-one", file: 1 });
    expect(file.link).toBe(`${testPublicUrl}/drive/i/${file.id}`);
    expect((await drive.call("ada", "GET", `/items/${file.id}`)).json).toMatchObject({ access: { owner: true } });
    expect((await drive.call("grace", "GET", `/items/${file.id}`)).status).toBe(404);
    expect((await blocksOf(file.id, 1)).blocks.map((block) => block.type)).toEqual([
      "heading",
      "heading",
      "bulletListItem",
      "bulletListItem",
    ]);
  });

  it("saves changes as versions of the same file, and a repeated save changes nothing", async () => {
    const first = (await save("meeting-two", plan)).json as unknown as DriveMeetingFile;
    const longer = `${plan}\n- Thank the team`;
    const second = (await save("meeting-two", longer, { baseVersion: 1, title: "Launch steps" })).json;
    expect(second).toMatchObject({ id: first.id, version: 2, title: "Launch steps" });
    expect((await save("meeting-two", longer, { baseVersion: 2, title: "Launch steps" })).json).toMatchObject({
      id: first.id,
      version: 2,
    });
  });

  it("keeps what a person wrote meanwhile, and refuses when both changed the same line", async () => {
    const file = (await save("meeting-three", plan)).json as unknown as DriveMeetingFile;
    await personWrites(file, rewrite("Call the partners", "Call the three partners"));
    const merged = await save("meeting-three", `${plan}\n- Thank the team`, { baseVersion: 1 });
    expect(merged.json).toMatchObject({ version: 3 });
    const { content } = await blocksOf(file.id, 3);
    expect(content).toContain("Call the three partners");
    expect(content).toContain("Thank the team");
    const clash = await save("meeting-three", plan.replace("Call the partners", "Email the partners"), {
      baseVersion: 1,
    });
    expect(clash).toMatchObject({ status: 409, json: { error: "version_conflict" } });
  });

  it("lists the files of one meeting or of all, only for who called it", async () => {
    await save("meeting-four", plan);
    await save("meeting-four", "# Budget\n- Print 200 flyers", { file: 2, title: "Budget" });
    const one = await drive.fromMeetings(driveMeetingListPath, { ownerEmail, meeting: "meeting-four" });
    expect((one.json.files as DriveMeetingFile[]).map((file) => [file.file, file.title])).toEqual([
      [2, "Budget"],
      [1, "Launch plan"],
    ]);
    const all = await drive.fromMeetings(driveMeetingListPath, { ownerEmail });
    expect((all.json.files as DriveMeetingFile[]).length).toBeGreaterThan(2);
    const other = await drive.fromMeetings(driveMeetingListPath, {
      ownerEmail: "grace@northwind.example.com",
      meeting: "meeting-four",
    });
    expect(other.json.files).toEqual([]);
  });

  it("refuses someone else's meeting, people it does not know and unsigned calls", async () => {
    await save("meeting-five", plan);
    expect((await save("meeting-five", plan, { ownerEmail: "grace@northwind.example.com" })).status).toBe(404);
    expect((await save("meeting-six", plan, { ownerEmail: "nobody@northwind.example.com" })).status).toBe(404);
    expect((await save("../x", plan)).status).toBe(400);
    expect((await drive.fromOrg(driveMeetingSavePath, {})).status).toBe(401);
    expect((await drive.fromGateway(driveMeetingListPath, { ownerEmail })).status).toBe(401);
  });
});

describe("every kind of file a meeting makes", () => {
  const send = (kind: string, body: Record<string, unknown>, baseVersion: number | null = null) =>
    drive.fromMeetings(driveMeetingSavePath, {
      ownerEmail,
      meeting: `meeting-${kind}`,
      file: 1,
      title: "Launch",
      kind,
      baseVersion,
      ...body,
    });
  const contentOf = async (id: string, version: number) => {
    const found = (await drive.call("ada", "GET", `/items/${id}/versions/${version}`)).json as unknown as DriveVersion;
    if (found.manifest.kind !== "artifact") throw new Error("not an artifact");
    const { bytes } = await drive.download("ada", id, found.manifest.content.sha256);
    return { kind: found.manifest.artifactKind, text: new TextDecoder().decode(bytes) };
  };

  it("writes a spreadsheet with numbers and formulas", async () => {
    const sheets = (total: string) => [
      {
        name: "Costs",
        rows: [
          ["Item", "Cost"],
          ["Flyers", 120.5],
          ["Total", total],
        ],
      },
    ];
    const made = await send("spreadsheet", { sheets: sheets("=SUM(B2:B2)") });
    expect(made.json).toMatchObject({ kind: "spreadsheet", version: 1 });
    const { kind, text } = await contentOf(String(made.json.id), 1);
    expect(kind).toBe("spreadsheet");
    expect(text).toContain("120.5");
    expect(text).toContain("SUM(B2:B2)");
    expect((await send("spreadsheet", { sheets: sheets("=B2*2") }, 1)).json).toMatchObject({ version: 2 });
    expect((await send("spreadsheet", { sheets: sheets("=B2*3") }, 1)).status).toBe(409);
    expect((await send("spreadsheet", { sheets: [] }, 2)).status).toBe(400);
  });

  it("keeps the slides of a presentation and the frames of a design across changes", async () => {
    const slides = (...texts: string[]) => ({ css: "h1{color:teal}", slides: texts.map((html) => ({ html })) });
    const deck = await send("deck", slides("<h1>One</h1>", "<h1>Two</h1>"));
    await send("deck", slides("<h1>One</h1>", "<h1>Between</h1>", "<h1>Two</h1>"), 1);
    const ids = async (id: unknown, version: number, list: string) =>
      (JSON.parse((await contentOf(String(id), version)).text) as Record<string, { id: string }[]>)[list]?.map(
        (entry) => entry.id,
      ) ?? [];
    const before = await ids(deck.json.id, 1, "slides");
    const after = await ids(deck.json.id, 2, "slides");
    expect([after[0], after[2]]).toEqual(before);
    const frames = (html: string) => ({
      design: {
        css: "",
        frames: [
          { name: "Home", html: '<a href="#Cart">Cart</a>' },
          { name: "Cart", html },
        ],
      },
    });
    const design = await send("design", frames("<p>Empty</p>"));
    expect((await send("design", frames("<p>Two items</p>"), 1)).json).toMatchObject({ kind: "design", version: 2 });
    expect(await ids(design.json.id, 2, "frames")).toEqual(await ids(design.json.id, 1, "frames"));
  });

  it("writes a page, and never turns a file into another kind", async () => {
    const page = await send("html", { html: "<!doctype html><h1>Launch</h1>" });
    expect(await contentOf(String(page.json.id), 1)).toMatchObject({
      kind: "html",
      text: "<!doctype html><h1>Launch</h1>",
    });
    const other = await drive.fromMeetings(driveMeetingSavePath, {
      ownerEmail,
      meeting: "meeting-html",
      file: 1,
      title: "Launch",
      kind: "document",
      markdown: plan,
      baseVersion: 1,
    });
    expect(other).toMatchObject({ status: 409, json: { error: "version_conflict" } });
  });
});

describe("carryBlockIds", () => {
  const block = (id: string, text: string, type = "bulletListItem") =>
    ({ id, type, props: {}, content: [{ type: "text", text, styles: {} }], children: [] }) as DocumentBlock;

  it("keeps the id of lines that stay or change in place, and gives new lines their own", () => {
    const before = [block("a", "Plan", "heading"), block("b", "One"), block("c", "Two"), block("d", "Three")];
    const wanted = [block("1", "Plan", "heading"), block("2", "One, today"), block("3", "New"), block("4", "Three")];
    expect(carryBlockIds(before, wanted).map((item) => item.id)).toEqual(["a", "b", "c", "d"]);
    const longer = [block("1", "Plan", "heading"), block("2", "One"), block("3", "Between"), block("4", "Two")];
    expect(carryBlockIds(before, longer).map((item) => item.id)).toEqual(["a", "b", "3", "c"]);
  });

  it("does not compare two documents too long to compare", () => {
    const many = (prefix: string) => Array.from({ length: 2_100 }, (_, index) => block(`${prefix}${index}`, "Same"));
    expect(carryBlockIds(many("a"), many("b"))[0]?.id).toBe("b0");
  });
});
