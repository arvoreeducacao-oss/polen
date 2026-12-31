import { describe, expect, it } from "vitest";
import type { DriveComment } from "@polen/shared";
import { threadsOf, type CommentThread } from "./comment-threads.ts";
import {
  designThreadsMatching,
  filtersFor,
  foldText,
  noDesignCommentsFilter,
  waitingOnPerson,
  waitsOnPerson,
} from "./design-comment-filter.ts";

const lia = { id: "person_lia_0001", name: "Lia Moreno", email: "lia@northwind.example.com" };
const theo = { id: "person_theo_001", name: "Theo Park", email: "theo@northwind.example.com" };
const mentionOfLia = [{ id: lia.id, name: lia.name }];

let clock = 0;
const comment = (id: string, extra: Partial<DriveComment> = {}): DriveComment => ({
  id,
  parentId: null,
  author: theo,
  body: "The due date field is cut on the phone.",
  version: 24,
  anchor: null,
  createdAt: new Date(Date.UTC(2026, 11, 16, 12, clock++)).toISOString(),
  deleted: false,
  mine: false,
  ...extra,
});

const resolved = { by: { id: lia.id, name: lia.name }, at: "2026-12-16T18:00:00.000Z" };

function thread(...comments: DriveComment[]): CommentThread {
  const [first] = threadsOf(comments);
  if (!first) throw new Error("no thread");
  return first;
}

describe("a mention waiting on a person", () => {
  it("waits until the person answers in the conversation", () => {
    const asked = comment("comment_00000001", { body: "@Lia Moreno is this right?", mentions: mentionOfLia });
    expect(waitsOnPerson(thread(asked), lia.id)).toBe(true);
    const answered = comment("comment_00000002", { parentId: asked.id, author: lia, mine: true });
    expect(waitsOnPerson(thread(asked, answered), lia.id)).toBe(false);
  });

  it("keeps waiting when the AI answers in the person's name", () => {
    const asked = comment("comment_00000003", { mentions: mentionOfLia });
    const byAi = comment("comment_00000004", { parentId: asked.id, author: lia, madeBy: "ai", mine: true });
    expect(waitsOnPerson(thread(asked, byAi), lia.id)).toBe(true);
  });

  it("waits again when a later reply mentions the person after the answer", () => {
    const asked = comment("comment_00000005", { mentions: mentionOfLia });
    const answered = comment("comment_00000006", { parentId: asked.id, author: lia });
    const again = comment("comment_00000007", { parentId: asked.id, mentions: mentionOfLia });
    expect(waitsOnPerson(thread(asked, answered, again), lia.id)).toBe(true);
  });

  it("does not wait on a resolved conversation, a deleted mention or a note", () => {
    expect(waitsOnPerson(thread(comment("comment_00000008", { mentions: mentionOfLia, resolved })), lia.id)).toBe(
      false,
    );
    expect(waitsOnPerson(thread(comment("comment_00000009", { mentions: mentionOfLia, deleted: true })), lia.id)).toBe(
      false,
    );
    expect(waitsOnPerson(thread(comment("comment_00000010", { mentions: mentionOfLia, kind: "note" })), lia.id)).toBe(
      false,
    );
  });

  it("counts the conversations waiting on the person", () => {
    const threads = threadsOf([
      comment("comment_00000011", { mentions: mentionOfLia }),
      comment("comment_00000012"),
      comment("comment_00000013", { mentions: mentionOfLia }),
      comment("comment_00000014", { parentId: "comment_00000013", author: lia }),
    ]);
    expect(waitingOnPerson(threads, lia.id)).toBe(1);
  });
});

describe("design comment filters", () => {
  const threads = threadsOf([
    comment("comment_00000020", { body: "The título breaks on the phone." }),
    comment("comment_00000021", { author: lia, body: "Spacing feels tight." }),
    comment("comment_00000022", { author: lia, madeBy: "ai", body: "Changed frames 1 and 2." }),
    comment("comment_00000023", { body: "Can we ship version 2?", mentions: mentionOfLia }),
  ]);
  const textOf = (found: CommentThread) => [found.comment.body ?? "", found.comment.author?.name ?? ""];
  const ids = (found: CommentThread[]) => found.map((one) => one.comment.id);

  it("offers a filter only when the design has a conversation for it", () => {
    expect(filtersFor(threads, lia.id)).toEqual({ mentions: true, mine: true });
    expect(filtersFor(threads.slice(0, 1), lia.id)).toEqual({ mentions: false, mine: false });
  });

  it("keeps the conversations the person started, without the ones the AI wrote for them", () => {
    expect(ids(designThreadsMatching(threads, { query: "", only: "mine" }, lia.id, textOf))).toEqual([
      "comment_00000021",
    ]);
  });

  it("keeps the conversations that mention the person", () => {
    expect(ids(designThreadsMatching(threads, { query: "", only: "mentions" }, lia.id, textOf))).toEqual([
      "comment_00000023",
    ]);
  });

  it("finds every word of the search, ignoring case and accents", () => {
    expect(ids(designThreadsMatching(threads, { query: "TITULO phone", only: null }, lia.id, textOf))).toEqual([
      "comment_00000020",
    ]);
    expect(ids(designThreadsMatching(threads, { query: "theo", only: "mentions" }, lia.id, textOf))).toEqual([
      "comment_00000023",
    ]);
    expect(designThreadsMatching(threads, { query: "font", only: null }, lia.id, textOf)).toEqual([]);
    expect(designThreadsMatching(threads, noDesignCommentsFilter, lia.id, textOf)).toHaveLength(4);
  });

  it("folds accents and case", () => {
    expect(foldText("Pólen Ação")).toBe("polen acao");
  });
});
