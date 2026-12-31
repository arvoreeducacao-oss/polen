import { describe, expect, it } from "vitest";
import {
  PagePassageFromFrame,
  pagePassageCommentType,
  pagePassageFocusType,
  pagePieceCommentType,
  type DrivePagePiece,
} from "@polen/shared";
import { marksMessage, type PagePassageMark, type PagePieceMark } from "./page-passages.ts";

const marks: PagePassageMark[] = [
  { commentId: "comment_00000001", pin: 1, page: { tab: "document", quote: "North 42 days", prefix: "region:" } },
  { commentId: "comment_00000002", pin: 2, page: { tab: "plan", quote: "Step two" } },
  { commentId: "comment_00000003", pin: 3, page: { tab: "document", quote: "the event", suffix: "Thecost" } },
];

const labels = { pin: (number: number) => `Comment ${number}`, comment: "Comment" };

const box: DrivePagePiece = {
  tab: "document",
  point: { x: 0.4, y: 0.25 },
  element: { path: "1.2.0.9", selector: "rect.b", label: "Intake keeps the request", html: "<rect></rect>" },
};
const spot = {
  point: { x: 0.4, y: 0.25 },
  element: { path: "1.2.0.9", selector: "rect.b", label: "Intake keeps the request" },
};
const pieces: PagePieceMark[] = [
  { commentId: "comment_00000004", pin: 4, piece: box },
  { commentId: "comment_00000005", pin: 5, piece: { ...box, tab: "plan" } },
];
const quiet = { marks, pieces: [], draft: null, pointing: false, focused: null };

describe("page passages", () => {
  it("send the frame only the passages of the tab on screen, with their labels", () => {
    expect(marksMessage({ ...quiet, focused: "comment_00000003" }, "document", labels)).toEqual({
      type: "polen:page-passage-marks",
      marks: [
        {
          commentId: "comment_00000001",
          pin: 1,
          label: "Comment 1",
          quote: "North 42 days",
          prefix: "region:",
        },
        { commentId: "comment_00000003", pin: 3, label: "Comment 3", quote: "the event", suffix: "Thecost" },
      ],
      pieces: [],
      draft: null,
      pointing: false,
      focused: "comment_00000003",
      comment: "Comment",
    });
    expect(marksMessage(quiet, "plan", { ...labels, comment: null })).toMatchObject({
      marks: [{ commentId: "comment_00000002", pin: 2 }],
      comment: null,
    });
  });

  it("send the spots of the tab on screen without the html they remember, and point only for who can comment", () => {
    const shown = { ...quiet, marks: [], pieces, draft: box, pointing: true };
    expect(marksMessage(shown, "document", labels)).toMatchObject({
      pieces: [{ commentId: "comment_00000004", pin: 4, label: "Comment 4", ...spot }],
      draft: spot,
      pointing: true,
    });
    expect(JSON.stringify(marksMessage(shown, "document", labels))).not.toContain("<rect>");
    expect(marksMessage(shown, "plan", { ...labels, comment: null })).toMatchObject({
      pieces: [{ commentId: "comment_00000005" }],
      draft: null,
      pointing: false,
    });
  });

  it("accept a spot of a piece from the frame, and refuse one out of it", () => {
    const { tab: _tab, ...piece } = box;
    const accepts = (value: unknown) =>
      PagePassageFromFrame.safeParse({ type: pagePieceCommentType, piece: value }).success;
    expect(accepts(piece)).toBe(true);
    expect(accepts(box)).toBe(false);
    expect(accepts({ ...piece, point: { x: 1.2, y: 0 } })).toBe(false);
    expect(accepts({ ...piece, element: { ...piece.element, path: "body > rect" } })).toBe(false);
    expect(accepts({ ...piece, element: { ...piece.element, html: "x".repeat(4001) } })).toBe(false);
  });

  it("accept from the frame only a passage to comment on or a pin to focus", () => {
    const passage = { quote: "North 42 days", prefix: "region:", suffix: "beforetheevent" };
    expect(PagePassageFromFrame.safeParse({ type: pagePassageCommentType, passage }).success).toBe(true);
    expect(PagePassageFromFrame.safeParse({ type: pagePassageFocusType, commentId: "comment_00000001" }).success).toBe(
      true,
    );
    const refused = [
      { type: pagePassageCommentType, passage: { ...passage, tab: "plan" } },
      { type: pagePassageCommentType, passage: { quote: "   " } },
      { type: pagePassageCommentType, passage: { quote: "x".repeat(501) } },
      { type: pagePassageCommentType, passage: { quote: "North", prefix: "x".repeat(33) } },
      { type: pagePassageFocusType, commentId: "../items" },
      { type: "polen:app-call", id: "call-1", method: "storage.get", args: {} },
    ];
    for (const message of refused) expect(PagePassageFromFrame.safeParse(message).success).toBe(false);
  });
});
