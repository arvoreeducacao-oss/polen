import { describe, expect, it } from "vitest";
import type { DriveComment } from "@polen/shared";
import { threadsOf, type CommentThread } from "../../screens/drive/comment-threads.ts";
import type { CommentPlaces } from "../../screens/drive/design-comments.tsx";
import { aboutWhole, commentLists, leadsToPlace, quotedWords } from "./comment-shape.ts";

const comment = (id: string, extra: Partial<DriveComment> = {}): DriveComment => ({
  id,
  parentId: null,
  author: { id: "person_lia", name: "Lia Moreno", email: "lia@northwind.example" },
  body: "Does the rent cover the screen?",
  version: 3,
  anchor: null,
  createdAt: "2026-03-01T10:00:00.000Z",
  deleted: false,
  mine: false,
  ...extra,
});

const places: CommentPlaces = {
  design: false,
  frameNames: new Map(),
  liveRows: null,
  liveBlocks: new Map([["screen", "The screen comes with the rent of the room"]]),
  liveSlides: null,
  liveBoardPieces: null,
  liveSheets: null,
};

const resolved = { by: { id: "person_lia", name: "Lia Moreno" }, at: "2026-03-01T11:00:00.000Z" };

const one = (extra: Partial<DriveComment>): CommentThread => {
  const [thread] = threadsOf([comment("one", extra)]);
  if (!thread) throw new Error("No thread");
  return thread;
};

const passage = (block: string) =>
  one({ block: { block, kind: "paragraph", span: "passage", quote: "The screen comes with the rent" } });

describe("the comments of a file on the phone", () => {
  const threads = threadsOf([comment("open"), comment("closed", { resolved })]);
  const ids = (found: CommentThread[]) => found.map((thread) => thread.comment.id);

  it("lists the open ones or the resolved ones", () => {
    expect(commentLists(threads, "open", new Map()).resolved).toEqual([]);
    expect(ids(commentLists(threads, "open", new Map()).open)).toEqual(["open"]);
    expect(ids(commentLists(threads, "resolved", new Map()).resolved)).toEqual(["closed"]);
  });

  it("keeps the resolved ones apart when they mention the person", () => {
    const lists = commentLists(threads, "mentions", new Map());
    expect(ids(lists.open)).toEqual(["open"]);
    expect(ids(lists.resolved)).toEqual(["closed"]);
  });

  it("goes to the passage while it is still in the file", () => {
    expect(leadsToPlace(passage("screen"), places)).toBe(true);
    expect(quotedWords(passage("screen"), places)).toBe("The screen comes with the rent");
    expect(leadsToPlace(passage("gone"), places)).toBe(false);
    expect(quotedWords(passage("gone"), places)).toBeNull();
  });

  it("has nowhere to go for a comment about the whole file", () => {
    expect(aboutWhole(one({}))).toBe(true);
    expect(leadsToPlace(one({}), places)).toBe(false);
    expect(aboutWhole(passage("gone"))).toBe(false);
  });
});
