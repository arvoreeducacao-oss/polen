import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DriveComment, DriveCommentList, DrivePendingMentions, ScreensFile } from "@polen/shared";
import { addComment, pendingMentions } from "./comments.ts";
import { openTestDrive, type TestDrive } from "./test-drive.ts";

type Who = "ada" | "grace" | "lin" | "rita";

let drive: TestDrive;
let file: ScreensFile;
let proposal: ScreensFile;

const call = (who: Who, method: string, path: string, payload?: unknown) => drive.call(who, method, path, payload);
const pending = async (who: Who) =>
  ((await call(who, "GET", "/mentions/pending")).json as DrivePendingMentions).mentions;

beforeAll(async () => {
  drive = await openTestDrive(["ada", "grace", "lin", "rita"]);
  for (const who of ["ada", "grace", "lin", "rita"] as const) await drive.personId(who);
  file = (await call("ada", "POST", "/screens-files", { title: "Student app", parentId: null })).json as ScreensFile;
  for (const [who, role] of [
    ["grace", "editor"],
    ["lin", "commenter"],
  ] as const) {
    await call("ada", "PUT", `/items/${file.item.id}/grants`, {
      principal: { kind: "person", id: await drive.personId(who) },
      role,
    });
  }
  await call("ada", "POST", `/screens-files/${file.item.id}/screens`, {
    name: "Book page",
    section: "Reading",
    html: '<main><div data-el="goal">Goal</div></main>',
  });
  proposal = (await call("grace", "POST", `/screens-files/${file.item.id}/proposals`, { title: "Goals" }))
    .json as ScreensFile;
  await call("grace", "POST", `/screens-files/${proposal.item.id}/screens/book-page/versions`, {
    html: '<div data-el="goal">Goal v2</div>',
  });
});

afterAll(async () => {
  await drive.close();
});

async function aiTool(who: Who) {
  return {
    personId: await drive.personId(who),
    email: `${who}@northwind.example.com`,
    name: who,
    deviceId: `app:${who}`,
    app: {
      grantId: `grant-${who}`,
      clientId: `client-${who}`,
      name: "Claude Code",
      scopes: ["drive:read", "drive:write"],
    },
  };
}

describe("comments on a piece of a screen", () => {
  it("pin to a piece and a version of a screen, in the file or in a proposal", async () => {
    const pinned = await call("lin", "POST", `/items/${proposal.item.id}/comments`, {
      body: "The goal fights with the progress bar. Can you move it under the bar?",
      screen: { screen: "book-page", version: 2, els: ["goal"], point: { x: 0.5, y: 0.31 } },
      mentions: [await drive.personId("grace")],
    });
    expect(pinned.status).toBe(201);
    expect((pinned.json as DriveComment).screen).toEqual({
      screen: "book-page",
      version: 2,
      els: ["goal"],
      point: { x: 0.5, y: 0.31 },
    });
    expect((pinned.json as DriveComment).anchor).toBeNull();

    expect(
      (
        await call("lin", "POST", `/items/${file.item.id}/comments`, {
          body: "x",
          screen: { screen: "ghost", version: 1 },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call("lin", "POST", `/items/${file.item.id}/comments`, {
          body: "x",
          screen: { screen: "book-page", version: 9 },
        })
      ).status,
    ).toBe(400);
    expect((await call("rita", "POST", `/items/${file.item.id}/comments`, { body: "x" })).status).toBe(404);
  });

  it("wake whoever was mentioned until they answer in the thread", async () => {
    const waiting = await pending("grace");
    expect(waiting).toHaveLength(1);
    expect(waiting[0]).toMatchObject({
      item: { id: proposal.item.id, kind: "screens" },
      comment: { screen: { screen: "book-page" } },
    });
    expect(await pending("lin")).toEqual([]);

    const threadId = waiting[0]?.threadId ?? "";
    await call("grace", "POST", `/items/${proposal.item.id}/comments`, { body: "Moved it in v3.", parentId: threadId });
    expect(await pending("grace")).toEqual([]);
  });

  it("leave an @claude request waiting for any AI tool that can open the file, until an AI answers", async () => {
    const asked = (
      await call("lin", "POST", `/items/${proposal.item.id}/comments`, {
        body: "@claude make the goal bigger",
        screen: { screen: "book-page", version: 2, els: ["goal"] },
      })
    ).json as DriveComment;
    await call("lin", "POST", `/items/${proposal.item.id}/comments`, {
      body: "Email claude@northwind.example.com about it",
      screen: { screen: "book-page", version: 2 },
    });
    const graceTool = await aiTool("grace");
    const ritaTool = await aiTool("rita");
    const waiting = await pendingMentions(drive.database, graceTool);
    expect(waiting.mentions.map((mention) => mention.comment.id)).toContain(asked.id);
    expect(waiting.mentions.filter((mention) => mention.comment.body?.includes("Email claude"))).toEqual([]);
    expect((await pendingMentions(drive.database, ritaTool)).mentions).toEqual([]);
    expect((await pending("grace")).map((mention) => mention.comment.id)).not.toContain(asked.id);

    await call("grace", "POST", `/items/${proposal.item.id}/comments`, { body: "On it", parentId: asked.id });
    expect((await pendingMentions(drive.database, graceTool)).mentions.map((mention) => mention.comment.id)).toContain(
      asked.id,
    );

    const answer = await addComment(drive.database, graceTool, proposal.item.id, {
      body: "Bigger in v3.",
      parentId: asked.id,
    });
    expect(answer.madeBy).toBe("ai");
    expect(
      (await pendingMentions(drive.database, graceTool)).mentions.map((mention) => mention.comment.id),
    ).not.toContain(asked.id);

    const named = (
      await call("lin", "POST", `/items/${proposal.item.id}/comments`, {
        body: "@screens-team check the goal",
        screen: { screen: "book-page", version: 2 },
      })
    ).json as DriveComment;
    const forTeam = await pendingMentions(drive.database, graceTool, "screens-team");
    expect(forTeam.mentions.map((mention) => mention.comment.id)).toEqual([named.id]);
    expect(
      (await pendingMentions(drive.database, graceTool)).mentions.map((mention) => mention.comment.id),
    ).not.toContain(named.id);
    await expect(pendingMentions(drive.database, graceTool, "Bad Handle!")).rejects.toThrow();
  });

  it("resolve a thread, reopen it with a reply, and never resolve a note", async () => {
    const list = (await call("ada", "GET", `/items/${proposal.item.id}/comments`)).json as DriveCommentList;
    const root = list.comments.find((comment) => comment.parentId === null);
    const resolved = (await call("grace", "POST", `/items/${proposal.item.id}/comments/${root?.id}/resolve`, {}))
      .json as DriveComment;
    expect(resolved.resolved?.by.id).toBe(await drive.personId("grace"));

    await call("lin", "POST", `/items/${proposal.item.id}/comments`, { body: "Still too close.", parentId: root?.id });
    const again = (await call("ada", "GET", `/items/${proposal.item.id}/comments`)).json as DriveCommentList;
    expect(again.comments.find((comment) => comment.id === root?.id)?.resolved).toBeUndefined();

    const note = (
      await call("grace", "POST", `/items/${proposal.item.id}/comments`, {
        body: "Goal under the bar\nIt keeps the cover the same size.",
        kind: "note",
        category: "Decision",
        screen: { screen: "book-page", version: 2, els: ["goal"] },
      })
    ).json as DriveComment;
    expect(note).toMatchObject({ kind: "note", category: "Decision" });
    expect((await call("grace", "POST", `/items/${proposal.item.id}/comments/${note.id}/resolve`, {})).status).toBe(
      400,
    );
    expect(
      (
        await call("grace", "POST", `/items/${proposal.item.id}/comments`, {
          body: "x",
          kind: "note",
          mentions: [await drive.personId("lin")],
        })
      ).status,
    ).toBe(400);
    expect(
      (await call("lin", "POST", `/items/${proposal.item.id}/comments`, { body: "x", category: "Risk" })).status,
    ).toBe(400);
  });

  it("carry pictures, and let only the author edit the text", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    const sha256 = createHash("sha256").update(png).digest("hex");
    expect((await drive.upload("lin", sha256, png)).status).toBe(201);
    const image = { sha256, size: png.byteLength, mediaType: "image/png" };

    const borrowed = await call("grace", "POST", `/items/${proposal.item.id}/comments`, {
      body: "",
      screen: { screen: "book-page", version: 2 },
      images: [image],
    });
    expect(borrowed.json).toEqual({ error: "blob_missing" });

    const added = await call("lin", "POST", `/items/${proposal.item.id}/comments`, {
      body: "",
      screen: { screen: "book-page", version: 2, els: ["goal"] },
      images: [image],
    });
    expect(added.status).toBe(201);
    const comment = added.json as unknown as DriveComment;
    expect(comment.images).toEqual([{ position: 0, mediaType: "image/png", size: png.byteLength }]);

    const picture = await drive.rawAs("ada", "GET", `/items/${proposal.item.id}/comments/${comment.id}/images/0`);
    expect(picture.status).toBe(200);
    expect(picture.headers.get("content-type")).toBe("image/png");
    expect(Array.from(picture.bytes)).toEqual(Array.from(png));

    const overview = (await call("ada", "GET", `/screens-files/${file.item.id}/viewer/overview`)).json as {
      notes: { id: string; images?: { file: string }[] }[];
    };
    expect(overview.notes.find((note) => note.id === comment.id)?.images).toEqual([{ file: `${comment.id}-0.png` }]);

    expect(
      (await call("ada", "PATCH", `/items/${proposal.item.id}/comments/${comment.id}`, { body: "Mine" })).status,
    ).toBe(403);
    const edited = await call("lin", "PATCH", `/items/${proposal.item.id}/comments/${comment.id}`, {
      body: "Like this one",
    });
    expect(edited.json).toMatchObject({ body: "Like this one", edited: expect.any(String) });

    await call("lin", "DELETE", `/items/${proposal.item.id}/comments/${comment.id}`);
    expect((await drive.rawAs("ada", "GET", `/items/${proposal.item.id}/comments/${comment.id}/images/0`)).status).toBe(
      404,
    );
  });

  it("stop waking someone who lost access to the item", async () => {
    await call("grace", "POST", `/items/${file.item.id}/comments`, {
      body: "Can you check the shelf too?",
      mentions: [await drive.personId("lin")],
    });
    expect(await pending("lin")).toHaveLength(1);
    await call("ada", "PUT", `/items/${file.item.id}/grants`, {
      principal: { kind: "person", id: await drive.personId("lin") },
      role: null,
    });
    expect(await pending("lin")).toEqual([]);
  });
});
