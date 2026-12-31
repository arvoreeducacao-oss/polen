import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DriveComment, DriveCommentList, DriveItem, DriveMentionable } from "@polen/shared";
import { verifyAuditChain } from "./audit.ts";
import { openTestDrive, type TestDrive } from "./test-drive.ts";

type Who = "ada" | "grace" | "lin" | "rita";

let drive: TestDrive;
let chat: DriveItem;
let board: DriveItem;

const call = (who: Who, method: string, path: string, payload?: unknown) => drive.call(who, method, path, payload);
const comments = async (who: Who, itemId: string) =>
  (await call(who, "GET", `/items/${itemId}/comments`)).json as DriveCommentList;

async function share(itemId: string, to: Who, role: "viewer" | "commenter" | "editor") {
  await call("ada", "PUT", `/items/${itemId}/grants`, {
    principal: { kind: "person", id: await drive.personId(to) },
    role,
  });
}

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace", "lin", "rita"]);
  for (const who of ["ada", "grace", "lin", "rita"] as const) await drive.personId(who);
  chat = (
    await call("ada", "POST", "/items", {
      title: "Churn by plan, Q3",
      parentId: null,
      manifest: {
        kind: "conversation",
        messages: [
          {
            id: "m2",
            role: "assistant",
            text: "The jump comes from teams of 1 to 3 seats that joined after the June price change.",
            attachments: [],
            model: null,
            createdAt: "2026-11-25T12:00:00.000Z",
          },
        ],
      },
    })
  ).json as DriveItem;
  board = (await call("ada", "POST", "/folders", { title: "Board", parentId: null })).json as DriveItem;
  await share(chat.id, "grace", "commenter");
  await share(chat.id, "lin", "viewer");
});

afterAll(async () => {
  await drive.close();
});

describe("comments on Drive items", () => {
  it("let commenters comment on a passage of a chat and reply, while viewers only read", async () => {
    const anchor = { messageId: "m2", quote: "teams of 1 to 3 seats" };
    const added = await call("grace", "POST", `/items/${chat.id}/comments`, {
      body: "Did these teams use the free trial first?",
      anchor,
    });
    expect(added.status).toBe(201);
    const question = added.json as DriveComment;
    expect(question).toMatchObject({ parentId: null, anchor, version: 1, mine: true, deleted: false });

    const reply = (
      await call("ada", "POST", `/items/${chat.id}/comments`, {
        body: "72% of them did.",
        parentId: question.id,
      })
    ).json as DriveComment;
    expect(reply).toMatchObject({
      parentId: question.id,
      anchor: null,
      author: { email: "ada@northwind.example.com" },
    });

    expect((await call("lin", "POST", `/items/${chat.id}/comments`, { body: "Me too" })).status).toBe(403);
    expect((await call("rita", "GET", `/items/${chat.id}/comments`)).status).toBe(404);
    const seen = await comments("lin", chat.id);
    expect(seen.canComment).toBe(false);
    expect(seen.comments.map((comment) => [comment.body, comment.mine])).toEqual([
      ["Did these teams use the free trial first?", false],
      ["72% of them did.", false],
    ]);
    expect((await comments("grace", chat.id)).canComment).toBe(true);
  });

  it("refuse replies to replies, anchors outside chats and empty text", async () => {
    const thread = (await comments("ada", chat.id)).comments;
    const reply = thread.find((comment) => comment.parentId !== null);
    expect(
      (await call("ada", "POST", `/items/${chat.id}/comments`, { body: "Nested", parentId: reply?.id })).status,
    ).toBe(404);
    expect(
      (
        await call("ada", "POST", `/items/${board.id}/comments`, {
          body: "Here",
          anchor: { messageId: "m1", quote: "x" },
        })
      ).status,
    ).toBe(400);
    expect((await call("ada", "POST", `/items/${chat.id}/comments`, { body: "   " })).status).toBe(400);
    expect((await call("ada", "POST", `/items/${board.id}/comments`, { body: "Folder note" })).status).toBe(201);
  });

  it("let authors delete their own, owners delete any, and keep an answered thread readable", async () => {
    const [question, reply] = (await comments("ada", chat.id)).comments;
    expect((await call("lin", "DELETE", `/items/${chat.id}/comments/${question?.id}`)).status).toBe(403);
    expect((await call("grace", "DELETE", `/items/${chat.id}/comments/${question?.id}`)).json).toEqual({
      deleted: true,
    });
    const after = (await comments("lin", chat.id)).comments;
    expect(after.map((comment) => [comment.deleted, comment.body])).toEqual([
      [true, null],
      [false, "72% of them did."],
    ]);
    const lone = (await call("grace", "POST", `/items/${chat.id}/comments`, { body: "Typo, ignore" }))
      .json as DriveComment;
    expect((await call("ada", "DELETE", `/items/${chat.id}/comments/${lone.id}`)).status).toBe(200);
    expect((await comments("grace", chat.id)).comments.map((comment) => comment.id)).not.toContain(lone.id);
    expect((await call("ada", "DELETE", `/items/${chat.id}/comments/${reply?.id}`)).status).toBe(200);
    expect((await call("ada", "DELETE", `/items/${chat.id}/comments/${reply?.id}`)).status).toBe(404);
    expect((await comments("lin", chat.id)).comments).toEqual([]);

    const audit = await drive.database.query(
      "SELECT action FROM audit_events WHERE action LIKE 'comment.%' ORDER BY seq",
    );
    expect(audit.rows.map((row) => row.action)).toEqual([
      "comment.added",
      "comment.added",
      "comment.added",
      "comment.deleted",
      "comment.added",
      "comment.deleted",
      "comment.deleted",
    ]);
    expect(await verifyAuditChain(drive.database)).toMatchObject({ ok: true });
  });

  it("show the photo of each author and of the people one can mention", async () => {
    const photo = "https://lh3.googleusercontent.com/a/grace-photo=s96-c";
    await drive.database.query("UPDATE people SET picture = $2 WHERE id = $1", [await drive.personId("grace"), photo]);
    const added = (await call("grace", "POST", `/items/${chat.id}/comments`, { body: "Pinned the source" }))
      .json as DriveComment;
    expect(added.author).toMatchObject({ email: "grace@northwind.example.com", picture: photo });
    const seen = (await comments("lin", chat.id)).comments.find((comment) => comment.id === added.id);
    expect(seen?.author?.picture).toBe(photo);
    const found = (await call("ada", "GET", `/items/${chat.id}/mentionable?q=`)).json as DriveMentionable;
    expect(found.people.map((person) => [person.email, person.picture ?? null])).toEqual([
      ["grace@northwind.example.com", photo],
      ["lin@northwind.example.com", null],
    ]);
    await drive.database.query("UPDATE people SET picture = NULL");
  });

  it("list the people whose name starts with the search before those who only contain it", async () => {
    const folder = (await call("ada", "POST", "/folders", { title: "Planning", parentId: null })).json as DriveItem;
    for (const who of ["grace", "lin", "rita"] as const) await share(folder.id, who, "viewer");
    const named = { grace: "Ana Duarte", lin: "Lia Artigas", rita: "Arturo Silva" } as const;
    const ids = await Promise.all(Object.keys(named).map((who) => drive.personId(who)));
    const before = await drive.database.query<{ id: string; name: string | null }>(
      "SELECT id, name FROM people WHERE id = ANY($1::text[])",
      [ids],
    );
    for (const [who, name] of Object.entries(named)) {
      await drive.database.query("UPDATE people SET name = $2 WHERE id = $1", [await drive.personId(who), name]);
    }
    const found = (await call("ada", "GET", `/items/${folder.id}/mentionable?q=art`)).json as DriveMentionable;
    expect(found.people.map((person) => person.name)).toEqual(["Arturo Silva", "Lia Artigas", "Ana Duarte"]);
    const directory = (await call("ada", "GET", "/directory?q=art")).json as {
      results: { name: string; principal: { kind: string } }[];
    };
    expect(
      directory.results.filter((result) => result.principal.kind === "person").map((result) => result.name),
    ).toEqual(["Arturo Silva", "Lia Artigas", "Ana Duarte"]);
    for (const row of before.rows) {
      await drive.database.query("UPDATE people SET name = $2 WHERE id = $1", [row.id, row.name]);
    }
  });

  it("anchor a comment to a row of a document table, and only on artifacts", async () => {
    const bytes = new TextEncoder().encode('{"schemaVersion":1,"blocks":[]}');
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    await drive.upload("ada", sha256, bytes);
    const document = (
      await call("ada", "POST", "/items", {
        title: "Team points",
        parentId: null,
        manifest: {
          kind: "artifact",
          artifactKind: "document",
          language: null,
          content: { sha256, size: bytes.byteLength, mediaType: "application/json", name: "points.moss-doc.json" },
        },
      })
    ).json as DriveItem;
    await share(document.id, "grace", "commenter");
    const row = { block: "table0001", row: "row001", quote: "Search ignores typos" };
    const added = await call("grace", "POST", `/items/${document.id}/comments`, { body: "Seen on mobile too", row });
    expect(added.status).toBe(201);
    const comment = added.json as DriveComment;
    expect(comment).toMatchObject({ parentId: null, anchor: null, row });
    expect((await comments("ada", document.id)).comments.map((entry) => entry.row)).toEqual([row]);
    const reply = await call("ada", "POST", `/items/${document.id}/comments`, { body: "Fixing", parentId: comment.id });
    expect(reply.status).toBe(201);

    const refused = [
      { body: "Reply", parentId: comment.id, row },
      { body: "Both", row, page: { tab: "document", quote: "Search" } },
      { body: "Passage", page: { tab: "document", quote: "Search" } },
      { body: "Bad id", row: { ...row, row: "../x" } },
      { body: "No quote", row: { block: "table0001", row: "row001" } },
    ];
    for (const payload of refused) {
      expect((await call("ada", "POST", `/items/${document.id}/comments`, payload)).status).toBe(400);
    }
    expect((await call("ada", "POST", `/items/${chat.id}/comments`, { body: "Chat", row })).status).toBe(400);
  });

  it("anchor a comment to a moment of a video, with what the person drew, and only on videos", async () => {
    const bytes = new TextEncoder().encode('{"scenes":[]}');
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    await drive.upload("ada", sha256, bytes);
    const create = async (artifactKind: string) =>
      (
        await call("ada", "POST", "/items", {
          title: `Our year ${artifactKind}`,
          parentId: null,
          manifest: {
            kind: "artifact",
            artifactKind,
            language: null,
            content: { sha256, size: bytes.byteLength, mediaType: "application/json", name: "year.json" },
          },
        })
      ).json as DriveItem;
    const film = await create("video");
    const deck = await create("deck");
    await share(film.id, "grace", "commenter");
    const video = {
      scene: "s_grow0001",
      title: "Growth",
      seconds: 1.5,
      at: 4.5,
      mark: [
        [
          [0.2, 0.3],
          [0.4, 0.5],
        ],
      ],
      element: { path: "0.1", selector: "p", label: "1,200 orders", html: "<p>1,200 orders</p>" },
    };
    const added = await call("grace", "POST", `/items/${film.id}/comments`, { body: "Bigger", video });
    expect(added.status).toBe(201);
    expect((await comments("ada", film.id)).comments[0]).toMatchObject({ parentId: null, anchor: null, video });
    const refused = [
      { body: "Outside", video: { ...video, mark: [[[1.2, 0]]] } },
      { body: "Two places", video, slide: { slide: "s_grow0001", title: "Growth" } },
      { body: "Reply", parentId: (added.json as DriveComment).id, video },
    ];
    for (const payload of refused) {
      expect((await call("ada", "POST", `/items/${film.id}/comments`, payload)).status).toBe(400);
    }
    expect((await call("ada", "POST", `/items/${deck.id}/comments`, { body: "Not a video", video })).status).toBe(400);
  });

  it("anchor a comment to a second of a video file, with what the person drew, and only on video files", async () => {
    const bytes = new TextEncoder().encode("not really a film");
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    await drive.upload("ada", sha256, bytes);
    const create = async (name: string, mediaType: string) =>
      (
        await call("ada", "POST", "/items", {
          title: name,
          parentId: null,
          manifest: { kind: "file", blob: { sha256, size: bytes.byteLength, mediaType, name } },
        })
      ).json as DriveItem;
    const mp4 = await create("our-year.mp4", "video/mp4");
    const pdf = await create("our-year.pdf", "application/pdf");
    await share(mp4.id, "grace", "commenter");
    const film = {
      at: 42.5,
      mark: [
        [
          [0.2, 0.3],
          [0.4, 0.5],
        ],
      ],
    };
    const added = await call("grace", "POST", `/items/${mp4.id}/comments`, { body: "Slower here", film });
    expect(added.status).toBe(201);
    const first = (added.json as DriveComment).id;
    expect((await comments("ada", mp4.id)).comments[0]).toMatchObject({ parentId: null, anchor: null, film });
    expect((await call("ada", "POST", `/items/${mp4.id}/comments`, { body: "Done", parentId: first })).status).toBe(
      201,
    );
    const resolved = await call("ada", "POST", `/items/${mp4.id}/comments/${first}/resolve`, { reopen: false });
    expect(resolved.json).toMatchObject({ id: first, film, resolved: { by: { id: await drive.personId("ada") } } });
    const scene = { scene: "s_grow0001", title: "Growth", seconds: 1.5, at: 4.5, mark: [] };
    const refused = [
      { body: "Before the start", film: { at: -1, mark: [] } },
      { body: "Outside", film: { ...film, mark: [[[1.2, 0]]] } },
      { body: "A scene", video: scene },
      { body: "Two places", film, slide: { slide: "s_grow0001", title: "Growth" } },
      { body: "Reply", parentId: first, film },
    ];
    for (const payload of refused) {
      expect((await call("ada", "POST", `/items/${mp4.id}/comments`, payload)).status).toBe(400);
    }
    expect((await call("ada", "POST", `/items/${pdf.id}/comments`, { body: "Not a film", film })).status).toBe(400);
  });

  it("anchor a comment to a slide or a piece of a presentation, and only on presentations", async () => {
    const bytes = new TextEncoder().encode('{"slides":[]}');
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    await drive.upload("ada", sha256, bytes);
    const create = async (artifactKind: string, name: string) =>
      (
        await call("ada", "POST", "/items", {
          title: `Quarterly review ${artifactKind}`,
          parentId: null,
          manifest: {
            kind: "artifact",
            artifactKind,
            language: null,
            content: { sha256, size: bytes.byteLength, mediaType: "application/json", name },
          },
        })
      ).json as DriveItem;
    const presentation = await create("presentation", "review.moss-presentation.json");
    const deck = await create("deck", "review.moss-deck.json");
    const document = await create("document", "review.moss-doc.json");
    await share(presentation.id, "grace", "commenter");
    const whole = { slide: "s_results01", title: "Quarter results" };
    const chart = { ...whole, piece: { id: "chart", label: "Chart" } };
    const element = { ...whole, piece: { id: "e_badge0001", label: "Badge" } };
    for (const slide of [whole, chart, element]) {
      const added = await call("grace", "POST", `/items/${presentation.id}/comments`, { body: "Source?", slide });
      expect(added.status).toBe(201);
      expect(added.json as DriveComment).toMatchObject({ parentId: null, anchor: null, slide });
    }
    const listed = (await comments("ada", presentation.id)).comments;
    expect(listed.map((entry) => entry.slide)).toEqual([whole, chart, element]);
    expect(listed.every((entry) => entry.frame === undefined && entry.block === undefined)).toBe(true);

    const htmlPiece = {
      ...whole,
      piece: { element: { path: "0.2", selector: "h2", label: "Heading", html: "<h2>Results</h2>" }, label: "Heading" },
    };
    const onDeck = await call("ada", "POST", `/items/${deck.id}/comments`, { body: "Shorter", slide: htmlPiece });
    expect(onDeck.status).toBe(201);
    expect((onDeck.json as DriveComment).slide).toEqual(htmlPiece);

    const refused = [
      { body: "Reply", parentId: listed[0]?.id, slide: whole },
      { body: "Both", slide: whole, frame: { frame: "f_abcd", point: { x: 0.5, y: 0.5 } } },
      { body: "Bad slide", slide: { ...whole, slide: "slide-1" } },
      { body: "Bad piece", slide: { ...whole, piece: { id: "footer", label: "Footer" } } },
      { body: "Two pieces", slide: { ...whole, piece: { ...htmlPiece.piece, id: "chart" } } },
      { body: "No piece", slide: { ...whole, piece: { label: "Nothing" } } },
      { body: "Long title", slide: { ...whole, title: "x".repeat(121) } },
    ];
    for (const payload of refused) {
      expect((await call("ada", "POST", `/items/${presentation.id}/comments`, payload)).status).toBe(400);
    }
    expect((await call("ada", "POST", `/items/${document.id}/comments`, { body: "Doc", slide: whole })).status).toBe(
      400,
    );
  });

  it("anchor a comment to a cell or a range of a spreadsheet, and only on spreadsheets", async () => {
    const bytes = new TextEncoder().encode('{"schemaVersion":1,"sheets":[]}');
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    await drive.upload("ada", sha256, bytes);
    const create = async (artifactKind: string, name: string) =>
      (
        await call("ada", "POST", "/items", {
          title: `Readers ${artifactKind}`,
          parentId: null,
          manifest: {
            kind: "artifact",
            artifactKind,
            language: null,
            content: { sha256, size: bytes.byteLength, mediaType: "application/json", name },
          },
        })
      ).json as DriveItem;
    const spreadsheet = await create("spreadsheet", "readers.moss-sheet.json");
    const board = await create("board", "readers.moss-board.json");
    await share(spreadsheet.id, "grace", "commenter");
    const cell = { sheet: "sheet-1", sheetName: "2026", range: "C5", header: "Readers", quote: "1240" };
    const range = { ...cell, range: "D6:D8", quote: "6140" };
    for (const cells of [cell, range]) {
      const added = await call("grace", "POST", `/items/${spreadsheet.id}/comments`, { body: "Why?", cells });
      expect(added.status).toBe(201);
      expect(added.json as DriveComment).toMatchObject({ parentId: null, anchor: null, cells });
    }
    const listed = (await comments("ada", spreadsheet.id)).comments;
    expect(listed.map((entry) => entry.cells)).toEqual([cell, range]);
    expect(listed.every((entry) => entry.board === undefined && entry.row === undefined)).toBe(true);

    const refused = [
      { body: "Reply", parentId: listed[0]?.id, cells: cell },
      { body: "Both", cells: cell, board: { piece: "q", kind: "note", label: "" } },
      { body: "Backwards", cells: { ...cell, range: "D8:D6" } },
      { body: "Dollar", cells: { ...cell, range: "$C$5" } },
      { body: "Bad sheet", cells: { ...cell, sheet: "sheet 1" } },
      { body: "Long header", cells: { ...cell, header: "x".repeat(121) } },
    ];
    for (const payload of refused) {
      expect((await call("ada", "POST", `/items/${spreadsheet.id}/comments`, payload)).status).toBe(400);
    }
    expect((await call("ada", "POST", `/items/${board.id}/comments`, { body: "Cells", cells: cell })).status).toBe(400);
  });

  it("move cell comments when rows or columns go in or out, only for editors of a spreadsheet", async () => {
    const bytes = new TextEncoder().encode('{"schemaVersion":1,"sheets":[]}');
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    await drive.upload("ada", sha256, bytes);
    const spreadsheet = (
      await call("ada", "POST", "/items", {
        title: "Readers that move",
        parentId: null,
        manifest: {
          kind: "artifact",
          artifactKind: "spreadsheet",
          language: null,
          content: { sha256, size: bytes.byteLength, mediaType: "application/json", name: "moving.moss-sheet.json" },
        },
      })
    ).json as DriveItem;
    await share(spreadsheet.id, "grace", "commenter");
    const cell = { sheet: "sheet-1", sheetName: "2026", range: "C5", header: "Readers", quote: "1240" };
    const other = { ...cell, sheet: "sheet-2", sheetName: "2025" };
    for (const cells of [cell, { ...cell, range: "D6:D8" }, other]) {
      await call("grace", "POST", `/items/${spreadsheet.id}/comments`, { body: "Why?", cells });
    }
    const shift = { sheet: "sheet-1", axis: "rows", type: "insert", start: 1, count: 2 };
    const url = `/items/${spreadsheet.id}/comments/cell-shifts`;
    expect((await call("grace", "POST", url, { shifts: [shift] })).status).toBe(403);
    expect((await call("ada", "POST", url, { shifts: [] })).status).toBe(400);
    const moved = await call("ada", "POST", url, {
      shifts: [shift, { sheet: "sheet-1", axis: "rows", type: "delete", start: 7, count: 3 }],
    });
    expect(moved.json).toEqual({ moved: 2 });
    const listed = (await comments("ada", spreadsheet.id)).comments.map((entry) => entry.cells);
    expect(listed).toEqual([{ ...cell, range: "C7" }, { ...cell, range: "D8:D10", removed: true }, other]);
  });

  it("anchor a comment to a piece of a board, and only on boards", async () => {
    const bytes = new TextEncoder().encode('{"elements":[]}');
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    await drive.upload("ada", sha256, bytes);
    const create = async (artifactKind: string, name: string) =>
      (
        await call("ada", "POST", "/items", {
          title: `Discovery ${artifactKind}`,
          parentId: null,
          manifest: {
            kind: "artifact",
            artifactKind,
            language: null,
            content: { sha256, size: bytes.byteLength, mediaType: "application/json", name },
          },
        })
      ).json as DriveItem;
    const board = await create("board", "discovery.moss-board.json");
    const presentation = await create("presentation", "discovery.moss-presentation.json");
    await share(board.id, "grace", "commenter");
    const note = { piece: "q_sticky", kind: "note", label: "Interview five teachers" };
    const added = await call("grace", "POST", `/items/${board.id}/comments`, { body: "Grade 5 too?", board: note });
    expect(added.status).toBe(201);
    expect(added.json as DriveComment).toMatchObject({ parentId: null, anchor: null, board: note });
    const listed = (await comments("ada", board.id)).comments;
    expect(listed.map((entry) => entry.board)).toEqual([note]);
    expect(listed.every((entry) => entry.slide === undefined && entry.block === undefined)).toBe(true);

    const refused = [
      { body: "Reply", parentId: listed[0]?.id, board: note },
      { body: "Both", board: note, slide: { slide: "s_results01", title: "Results" } },
      { body: "Bad kind", board: { ...note, kind: "sticky" } },
      { body: "Long label", board: { ...note, label: "x".repeat(121) } },
      { body: "No piece", board: { kind: "note", label: "Nothing" } },
    ];
    for (const payload of refused) {
      expect((await call("ada", "POST", `/items/${board.id}/comments`, payload)).status).toBe(400);
    }
    expect(
      (await call("ada", "POST", `/items/${presentation.id}/comments`, { body: "Slides", board: note })).status,
    ).toBe(400);
  });

  it("anchor a comment to a passage or a whole block of a document, and only on artifacts", async () => {
    const bytes = new TextEncoder().encode('{"schemaVersion":1,"blocks":[]}');
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    await drive.upload("ada", sha256, bytes);
    const document = (
      await call("ada", "POST", "/items", {
        title: "Rollout notes",
        parentId: null,
        manifest: {
          kind: "artifact",
          artifactKind: "document",
          language: null,
          content: { sha256, size: bytes.byteLength, mediaType: "application/json", name: "rollout.moss-doc.json" },
        },
      })
    ).json as DriveItem;
    await share(document.id, "grace", "commenter");
    const passage = { block: "para0001", kind: "paragraph", span: "passage", quote: "owner and a line in Decisions" };
    const image = { block: "image0001", kind: "image", span: "block", quote: "" };
    for (const block of [passage, image]) {
      const added = await call("grace", "POST", `/items/${document.id}/comments`, { body: "Who picks?", block });
      expect(added.status).toBe(201);
      expect(added.json as DriveComment).toMatchObject({ parentId: null, anchor: null, block });
    }
    const listed = (await comments("ada", document.id)).comments;
    expect(listed.map((entry) => entry.block)).toEqual([passage, image]);
    expect(listed.every((entry) => entry.row === undefined && entry.page === undefined)).toBe(true);

    const refused = [
      { body: "Reply", parentId: listed[0]?.id, block: passage },
      { body: "Both", block: passage, row: { block: "table0001", row: "row001", quote: "Search" } },
      { body: "Empty passage", block: { ...passage, quote: " " } },
      { body: "Unknown kind", block: { ...passage, kind: "table" } },
      { body: "Long quote", block: { ...passage, quote: "x".repeat(501) } },
    ];
    for (const payload of refused) {
      expect((await call("ada", "POST", `/items/${document.id}/comments`, payload)).status).toBe(400);
    }
    expect((await call("ada", "POST", `/items/${chat.id}/comments`, { body: "Chat", block: passage })).status).toBe(
      400,
    );
    const design = (
      await call("ada", "POST", "/items", {
        title: "Rollout screens",
        parentId: null,
        manifest: {
          kind: "artifact",
          artifactKind: "design",
          language: null,
          content: { sha256, size: bytes.byteLength, mediaType: "application/json", name: "rollout.polen-design.json" },
        },
      })
    ).json as DriveItem;
    expect((await call("ada", "POST", `/items/${design.id}/comments`, { body: "Design", block: passage })).status).toBe(
      400,
    );
  });

  it("anchor a comment to a spot of a design frame, and only on artifacts", async () => {
    const bytes = new TextEncoder().encode('{"schemaVersion":1,"css":"","start":null,"frames":[]}');
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    await drive.upload("ada", sha256, bytes);
    const design = (
      await call("ada", "POST", "/items", {
        title: "Signup flow",
        parentId: null,
        manifest: {
          kind: "artifact",
          artifactKind: "design",
          language: null,
          content: { sha256, size: bytes.byteLength, mediaType: "application/json", name: "signup.polen-design.json" },
        },
      })
    ).json as DriveItem;
    await share(design.id, "grace", "commenter");
    const frame = { frame: "f_k3m9q2", point: { x: 0.25, y: 0.6 } };
    const added = await call("grace", "POST", `/items/${design.id}/comments`, { body: "Button too low", frame });
    expect(added.status).toBe(201);
    const comment = added.json as DriveComment;
    expect(comment).toMatchObject({ parentId: null, anchor: null, frame });
    expect((await comments("ada", design.id)).comments.map((entry) => entry.frame)).toEqual([frame]);
    const element = { path: "0.3", selector: "button.primary", label: "Sign up", html: "<button>Sign up</button>" };
    const onPiece = await call("grace", "POST", `/items/${design.id}/comments`, {
      body: "Label is vague",
      frame: { ...frame, element },
    });
    expect(onPiece.status).toBe(201);
    expect((onPiece.json as DriveComment).frame).toEqual({ ...frame, element });
    expect(
      (await call("ada", "POST", `/items/${design.id}/comments`, { body: "Moving it", parentId: comment.id })).status,
    ).toBe(201);

    const refused = [
      { body: "Reply", parentId: comment.id, frame },
      { body: "Both", frame, row: { block: "table0001", row: "row001", quote: "Search" } },
      { body: "Bad frame", frame: { ...frame, frame: "../x" } },
      { body: "Off the frame", frame: { ...frame, point: { x: 1.2, y: 0.5 } } },
      { body: "Bad piece", frame: { ...frame, element: { ...element, path: "0.x" } } },
      { body: "Huge piece", frame: { ...frame, element: { ...element, html: "x".repeat(4001) } } },
    ];
    for (const payload of refused) {
      expect((await call("ada", "POST", `/items/${design.id}/comments`, payload)).status).toBe(400);
    }
    expect((await call("ada", "POST", `/items/${chat.id}/comments`, { body: "Chat", frame })).status).toBe(400);
  });

  it("anchor a comment to a passage of a page tab, and never on a chat", async () => {
    const published = await call("ada", "POST", "/pages/publish", {
      folderId: null,
      tab: "document",
      title: "Northwind rollout",
      html: "<h2>Cutoff</h2><p>Cutoff by region: North 42 days before the event.</p>",
    });
    const page = (published.json as { item: DriveItem }).item;
    await share(page.id, "grace", "commenter");
    const passage = { tab: "document", quote: "North 42 days", prefix: "Cutoffbyregion:", suffix: "beforetheevent." };
    const added = await call("grace", "POST", `/items/${page.id}/comments`, { body: "Why 42?", page: passage });
    expect(added.status).toBe(201);
    const comment = added.json as DriveComment;
    expect(comment).toMatchObject({ parentId: null, anchor: null, page: passage });
    expect((await comments("ada", page.id)).comments.map((entry) => entry.page)).toEqual([passage]);

    const refused = [
      { body: "Reply", parentId: comment.id, page: passage },
      { body: "Both", page: passage, anchor: { messageId: "m2", quote: "x" } },
      { body: "No tab", page: { quote: "North" } },
    ];
    for (const payload of refused) {
      expect((await call("ada", "POST", `/items/${page.id}/comments`, payload)).status).toBe(400);
    }
    expect((await call("ada", "POST", `/items/${chat.id}/comments`, { body: "Chat", page: passage })).status).toBe(400);
  });

  it("anchor a comment to a spot of a page, and never on a chat", async () => {
    const published = await call("ada", "POST", "/pages/publish", {
      folderId: null,
      tab: "document",
      title: "Northwind map",
      html: '<svg viewBox="0 0 10 10"><rect class="b" width="4" height="4"/><text>Intake</text></svg>',
    });
    const page = (published.json as { item: DriveItem }).item;
    await share(page.id, "grace", "commenter");
    const pagePiece = {
      tab: "document",
      point: { x: 0.4, y: 0.25 },
      element: { path: "1.0.0", selector: "rect.b", label: "Intake", html: '<rect class="b"></rect>' },
    };
    const added = await call("grace", "POST", `/items/${page.id}/comments`, { body: "Which queue?", pagePiece });
    expect(added.status).toBe(201);
    const comment = added.json as DriveComment;
    expect(comment).toMatchObject({ parentId: null, anchor: null, pagePiece });
    expect((await comments("ada", page.id)).comments.map((entry) => [entry.pagePiece, entry.page])).toEqual([
      [pagePiece, undefined],
    ]);
    const refused = [
      { body: "Reply", parentId: comment.id, pagePiece },
      { body: "Both", pagePiece, page: { tab: "document", quote: "Intake" } },
      { body: "Outside", pagePiece: { ...pagePiece, point: { x: 2, y: 0 } } },
    ];
    for (const payload of refused) {
      expect((await call("ada", "POST", `/items/${page.id}/comments`, payload)).status).toBe(400);
    }
    expect((await call("ada", "POST", `/items/${chat.id}/comments`, { body: "Chat", pagePiece })).status).toBe(400);
  });

  it("anchor a comment to a passage of an app", async () => {
    const bytes = new TextEncoder().encode("<h2>Models</h2><p>Leave the model on Auto.</p>");
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    await drive.upload("ada", sha256, bytes);
    const app = (
      await call("ada", "POST", "/items", {
        title: "AI policy",
        parentId: null,
        manifest: {
          kind: "artifact",
          artifactKind: "html",
          language: null,
          content: { sha256, size: bytes.byteLength, mediaType: "text/html", name: "policy.html" },
        },
      })
    ).json as DriveItem;
    await share(app.id, "grace", "commenter");
    const passage = { tab: "document", quote: "model on Auto", prefix: "Leavethe", suffix: "." };
    const added = await call("grace", "POST", `/items/${app.id}/comments`, { body: "Why Auto?", page: passage });
    expect(added.status).toBe(201);
    expect(added.json as DriveComment).toMatchObject({ parentId: null, anchor: null, page: passage });
    expect((await comments("ada", app.id)).comments.map((entry) => entry.page)).toEqual([passage]);
  });
});
