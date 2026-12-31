import { describe, expect, it } from "vitest";
import type { DriveComment } from "@polen/shared";
import {
  blockCounts,
  blockPlaceOf,
  liveCount,
  openCount,
  locateQuote,
  maxPassageChars,
  passageOf,
  passageQuoteOf,
  quoteOf,
  rowCounts,
  rowKeyOf,
  htmlPieceKey,
  slideCounts,
  slidePlaceOf,
  threadsOf,
} from "./comment-threads.ts";

const comment = (id: string, extra: Partial<DriveComment> = {}): DriveComment => ({
  id,
  parentId: null,
  author: { id: "person_lia_0001", name: "Lia Moreno", email: "lia@northwind.example.com" },
  body: "Did these teams use the free trial first?",
  version: 4,
  anchor: null,
  createdAt: "2026-11-25T12:00:00.000Z",
  deleted: false,
  mine: false,
  ...extra,
});

describe("comment threads", () => {
  it("count the live comments of each table row, replies included, and give rows no pin", () => {
    const row = { block: "table0001", row: "row001", quote: "Search ignores typos" };
    const comments = [
      comment("comment_00000001", { row }),
      comment("comment_00000002", { parentId: "comment_00000001" }),
      comment("comment_00000003", { parentId: "comment_00000001", deleted: true, body: null }),
      comment("comment_00000004"),
    ];
    expect(rowCounts(comments)).toEqual(new Map([[rowKeyOf(row), 2]]));
    expect(threadsOf(comments).map((thread) => thread.pin)).toEqual([null, null]);
    expect(quoteOf({ row })).toBe("Search ignores typos");
  });

  it("number comments on a passage of a page like those on a passage of a chat", () => {
    const page = { tab: "document" as const, quote: "North 42 days", suffix: "beforetheevent" };
    const threads = threadsOf([
      comment("comment_00000001", { page }),
      comment("comment_00000002"),
      comment("comment_00000003", { anchor: { messageId: "m2", quote: "teams of 1 to 3 seats" } }),
    ]);
    expect(threads.map((thread) => thread.pin)).toEqual([1, null, 2]);
    expect(threads.map((thread) => passageQuoteOf(thread.comment))).toEqual([
      "North 42 days",
      null,
      "teams of 1 to 3 seats",
    ]);
    expect(quoteOf({ page })).toBe("North 42 days");
    expect(quoteOf({ anchor: { messageId: "m2", quote: "June" } })).toBe("June");
  });

  it("number comments on a spot of a page along with the passages", () => {
    const pagePiece = {
      tab: "document" as const,
      point: { x: 0.4, y: 0.25 },
      element: { path: "1.0.3", selector: "rect.b", label: "Intake", html: "<rect></rect>" },
    };
    const threads = threadsOf([
      comment("comment_00000001", { page: { tab: "document", quote: "North 42 days" } }),
      comment("comment_00000002"),
      comment("comment_00000003", { pagePiece }),
    ]);
    expect(threads.map((thread) => thread.pin)).toEqual([1, null, 2]);
  });

  it("number comments on a spot of a design frame along with the passages", () => {
    const frame = { frame: "f_k3m9q2", point: { x: 0.25, y: 0.6 } };
    const threads = threadsOf([
      comment("comment_00000001", { frame }),
      comment("comment_00000002"),
      comment("comment_00000003", { page: { tab: "document", quote: "North 42 days" } }),
      comment("comment_00000004", { parentId: "comment_00000001" }),
    ]);
    expect(threads.map((thread) => thread.pin)).toEqual([1, null, 2]);
    expect(threads[0]?.replies.map((reply) => reply.id)).toEqual(["comment_00000004"]);
  });

  it("group replies under their comment and number only the comments on a passage", () => {
    const threads = threadsOf([
      comment("comment_00000001", { anchor: { messageId: "m2", quote: "teams of 1 to 3 seats" } }),
      comment("comment_00000002"),
      comment("comment_00000003", { parentId: "comment_00000001" }),
      comment("comment_00000004", { anchor: { messageId: "m4", quote: "June price change" } }),
    ]);
    expect(threads.map((thread) => [thread.comment.id, thread.pin, thread.replies.map((reply) => reply.id)])).toEqual([
      ["comment_00000001", 1, ["comment_00000003"]],
      ["comment_00000002", null, []],
      ["comment_00000004", 2, []],
    ]);
  });

  it("count each conversation once, open or resolved, and leave out replies and notes", () => {
    const resolved = { by: { id: "person_lia_0001", name: "Lia Moreno" }, at: "2026-11-26T12:00:00.000Z" };
    expect(
      liveCount([
        comment("comment_00000001"),
        comment("comment_00000002", { parentId: "comment_00000001" }),
        comment("comment_00000003", { resolved }),
        comment("comment_00000004", { kind: "note" }),
        comment("comment_00000005", { deleted: true, body: null }),
        comment("comment_00000006", { parentId: "comment_00000005" }),
      ]),
    ).toBe(3);
  });

  it("count as open only what still waits for someone: not resolved, not a note, not on a deleted frame", () => {
    const resolved = { by: { id: "person_lia_0001", name: "Lia Moreno" }, at: "2026-11-26T12:00:00.000Z" };
    const onFrame = (frame: string) => ({ frame, point: { x: 0.5, y: 0.5 } });
    const comments = [
      comment("comment_00000001", { frame: onFrame("f_plans") }),
      comment("comment_00000002", { parentId: "comment_00000001" }),
      comment("comment_00000003", { resolved }),
      comment("comment_00000004", { kind: "note" }),
      comment("comment_00000005", { deleted: true, body: null }),
      comment("comment_00000006", { frame: onFrame("f_gone") }),
    ];
    expect(openCount(comments)).toBe(2);
    expect(openCount(comments, new Map([["f_plans", "8 Plans"]]))).toBe(1);
    expect(liveCount(comments)).toBe(3);
  });

  it("count only comments that were not deleted", () => {
    expect(liveCount([comment("comment_00000001", { deleted: true, body: null }), comment("comment_00000002")])).toBe(
      1,
    );
  });
});

describe("passages", () => {
  it("flatten the selected text and keep it within the limit", () => {
    expect(passageOf("  The jump comes\n\nfrom teams  ")).toBe("The jump comes from teams");
    expect(passageOf(" \n ")).toBeNull();
    expect(passageOf("a".repeat(maxPassageChars + 40))).toHaveLength(maxPassageChars);
    expect(passageOf(`${"a".repeat(maxPassageChars - 1)}😀`)).toHaveLength(maxPassageChars - 1);
  });

  it("find a quote across the text pieces of a message, whatever the spacing", () => {
    const segments = ["Starter churn went from ", "3.1% to 5.4%", " a month.", "The jump comes from teams"];
    expect(locateQuote(segments, "5.4% a month. The jump")).toEqual({
      start: { segment: 1, offset: 8 },
      end: { segment: 3, offset: 8 },
    });
    expect(locateQuote(segments, "churn")).toEqual({
      start: { segment: 0, offset: 8 },
      end: { segment: 0, offset: 13 },
    });
    expect(locateQuote(segments, "Business stayed flat")).toBeNull();
    expect(locateQuote(segments, "   ")).toBeNull();
  });
});

describe("comments on document blocks", () => {
  const passage = { block: "para0001", kind: "paragraph" as const, span: "passage" as const, quote: "an owner" };
  const whole = { block: "image0001", kind: "image" as const, span: "block" as const, quote: "signup.png" };

  it("counts the comments of open conversations per block", () => {
    const resolvedAt = { by: { id: "person_lia_0001", name: "Lia Moreno" }, at: "2026-11-25T13:00:00.000Z" };
    const counts = blockCounts([
      comment("comment_00000001", { block: passage }),
      comment("comment_00000002", { parentId: "comment_00000001" }),
      comment("comment_00000003", { parentId: "comment_00000001", deleted: true }),
      comment("comment_00000004", { block: whole, resolved: resolvedAt }),
      comment("comment_00000005", { block: { ...passage, quote: "a line" } }),
    ]);
    expect([...counts]).toEqual([["para0001", 3]]);
  });

  it("tells a live place from a changed passage and a deleted block", () => {
    const live = new Map([
      ["para0001", "The point gets an\n owner."],
      ["image0001", "signup-v2.png"],
    ]);
    expect(blockPlaceOf(passage, live)).toBe("live");
    expect(blockPlaceOf(whole, live)).toBe("live");
    expect(blockPlaceOf(passage, new Map([["para0001", "The point gets a lead."]]))).toBe("changed");
    expect(blockPlaceOf(whole, new Map())).toBe("gone");
    expect(blockPlaceOf(passage, null)).toBe("live");
  });
});

describe("comments on presentation slides", () => {
  const whole = { slide: "s_results01", title: "Quarter results" };
  const chart = { ...whole, piece: { id: "chart" as const, label: "" } };

  it("counts the open conversations per slide", () => {
    const resolvedAt = { by: { id: "person_lia_0001", name: "Lia Moreno" }, at: "2026-11-25T13:00:00.000Z" };
    const counts = slideCounts([
      comment("comment_00000031", { slide: whole }),
      comment("comment_00000032", { slide: chart }),
      comment("comment_00000033", { parentId: "comment_00000031" }),
      comment("comment_00000034", { slide: whole, resolved: resolvedAt }),
      comment("comment_00000035", { slide: { ...whole, slide: "s_closing01" }, deleted: true }),
    ]);
    expect([...counts]).toEqual([["s_results01", 2]]);
  });

  it("tells a live slide from a deleted piece and a deleted slide", () => {
    const live = new Map([["s_results01", { index: 0, pieces: new Map([["chart", "chart" as const]]) }]]);
    expect(slidePlaceOf(whole, live)).toBe("live");
    expect(slidePlaceOf(chart, live)).toBe("live");
    expect(slidePlaceOf(chart, new Map([["s_results01", { index: 0, pieces: new Map() }]]))).toBe("pieceGone");
    expect(slidePlaceOf(whole, new Map())).toBe("gone");
    expect(slidePlaceOf(chart, null)).toBe("live");
  });

  it("finds a piece of an HTML slide by its place and selector", () => {
    const element = { path: "0.1", selector: "p.lead", label: "Three things", html: "" };
    const paragraph = { ...whole, piece: { element, label: "Three things" } };
    const pieces = new Map([[htmlPieceKey(element), "element" as const]]);
    expect(slidePlaceOf(paragraph, new Map([["s_results01", { index: 0, pieces }]]))).toBe("live");
    const moved = new Map([[htmlPieceKey({ path: "0.1", selector: "h2" }), "element" as const]]);
    expect(slidePlaceOf(paragraph, new Map([["s_results01", { index: 0, pieces: moved }]]))).toBe("pieceGone");
  });
});
