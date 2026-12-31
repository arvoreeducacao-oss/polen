import { describe, expect, it } from "vitest";
import type { DriveBoardPieceKind, DriveComment } from "@polen/shared";
import { threadsOf } from "./comment-threads.ts";
import {
  beforeOf,
  designTabCounts,
  designThreadsIn,
  pagePieceLabel,
  placeLabel,
  slideBeforeOf,
  threadOnCanvas,
} from "./design-comments.tsx";
import type { LiveSlide, SlidePieceKind } from "./comment-threads.ts";

const comment = (id: string, extra: Partial<DriveComment> = {}): DriveComment => ({
  id,
  parentId: null,
  author: { id: "person_lia_0001", name: "Lia Moreno", email: "lia@northwind.example.com" },
  body: "The due date field is cut on the phone.",
  version: 24,
  anchor: null,
  createdAt: "2026-12-16T12:00:00.000Z",
  deleted: false,
  mine: false,
  ...extra,
});

const onFrame = (frame: string) => ({ frame, point: { x: 0.5, y: 0.5 } });
const resolved = { by: { id: "person_lia_0001", name: "Lia Moreno" }, at: "2026-12-16T13:00:00.000Z" };

describe("design comments", () => {
  const threads = threadsOf([
    comment("comment_00000001", { frame: onFrame("f_plans") }),
    comment("comment_00000002", { frame: onFrame("f_trail"), resolved }),
    comment("comment_00000003", { parentId: "comment_00000002" }),
    comment("comment_00000004"),
    comment("comment_00000005", { frame: onFrame("f_gone") }),
  ]);

  const frameNames = new Map([
    ["f_plans", "8 Plans"],
    ["f_trail", "4 Trail"],
  ]);

  it("splits the conversations into open and resolved, keeping their pins", () => {
    expect(designThreadsIn(threads, "open", frameNames).map((thread) => [thread.comment.id, thread.pin])).toEqual([
      ["comment_00000001", 1],
      ["comment_00000004", null],
    ]);
    expect(
      designThreadsIn(threads, "resolved", frameNames).map((thread) => [thread.comment.id, thread.replies.length]),
    ).toEqual([
      ["comment_00000002", 1],
      ["comment_00000005", 0],
    ]);
  });

  it("counts every conversation under a filter, and only what a search finds", () => {
    const found = threads.slice(0, 1);
    expect(designTabCounts(threads, found, { query: "", only: "mentions" }, frameNames)).toEqual({
      open: 2,
      resolved: 2,
    });
    expect(designTabCounts(threads, found, { query: "due date", only: null }, frameNames)).toEqual({
      open: 1,
      resolved: 0,
    });
  });

  it("keeps a conversation open while the frames are still loading", () => {
    expect(designThreadsIn(threads, "open", new Map()).map((thread) => thread.comment.id)).toContain(
      "comment_00000005",
    );
  });

  it("puts on the canvas only the conversations whose frame still exists", () => {
    expect(threads.map((thread) => threadOnCanvas(thread, frameNames))).toEqual([true, true, false, false]);
  });
});

describe("place labels", () => {
  const translate = ((key: string, params?: Record<string, unknown>) =>
    params ? `${key} ${JSON.stringify(params)}` : key) as Parameters<typeof placeLabel>[2];
  const row = { block: "block_tasks", row: "row00001", quote: "Export the Northwind report" };
  const threads = threadsOf([
    comment("comment_00000001", { frame: onFrame("f_plans") }),
    comment("comment_00000002", { frame: onFrame("f_gone") }),
    comment("comment_00000003", { row }),
    comment("comment_00000004", { row: { ...row, row: "row00002" } }),
    comment("comment_00000005", { page: { tab: "document", quote: "the second step" } }),
    comment("comment_00000006"),
  ]);
  const document = {
    design: false,
    frameNames: new Map<string, string>(),
    liveRows: new Set(["block_tasks:row00001"]),
    liveBlocks: null,
    liveSlides: null,
    liveBoardPieces: null,
    liveSheets: null,
  };

  it("names the frame, the row, the passage or the whole item", () => {
    expect(threads.map((thread) => placeLabel(thread, document, translate))).toEqual([
      "drive.comments.frameGone",
      "drive.comments.frameGone",
      'drive.comments.onRow {"quote":"Export the Northwind report"}',
      "drive.comments.rowGone",
      'drive.comments.onPassage {"quote":"the second step"}',
      "drive.comments.wholeItem",
    ]);
  });

  it("names the piece of a page by what it says, or as a spot when it says nothing", () => {
    const piece = (label: string) => ({
      tab: "document" as const,
      point: { x: 0.4, y: 0.25 },
      element: { path: "1.0.3", selector: "rect.b", label, html: "<rect></rect>" },
    });
    expect(pagePieceLabel(piece("Intake"), translate)).toBe('drive.comments.onPassage {"quote":"Intake"}');
    expect(pagePieceLabel(piece(""), translate)).toBe("drive.comments.onPageSpot");
  });

  it("names the frame and the whole design on a design", () => {
    const design = {
      design: true,
      frameNames: new Map([["f_plans", "8 Plans"]]),
      liveRows: null,
      liveBlocks: null,
      liveSlides: null,
      liveBoardPieces: null,
      liveSheets: null,
    };
    expect(placeLabel(threads[0]!, design, translate)).toBe("8 Plans");
    expect(placeLabel(threads[5]!, design, translate)).toBe("drive.comments.wholeDesign");
  });
});

describe("document block places", () => {
  const translate = ((key: string, params?: Record<string, unknown>) =>
    params ? `${key} ${JSON.stringify(params)}` : key) as Parameters<typeof placeLabel>[2];
  const passage = { block: "para0001", kind: "paragraph" as const, span: "passage" as const, quote: "an owner" };
  const image = { block: "image0001", kind: "image" as const, span: "block" as const, quote: "signup.png" };
  const heading = { block: "head0001", kind: "heading" as const, span: "block" as const, quote: "" };
  const threads = threadsOf([
    comment("comment_00000011", { block: passage }),
    comment("comment_00000012", { block: image }),
    comment("comment_00000013", { block: heading }),
  ]);
  const placesWith = (liveBlocks: ReadonlyMap<string, string> | null) => ({
    design: false,
    frameNames: new Map<string, string>(),
    liveRows: null,
    liveBlocks,
    liveSlides: null,
    liveBoardPieces: null,
    liveSheets: null,
  });

  it("names the passage, and the block by its kind and what it says now", () => {
    const live = placesWith(
      new Map([
        ["para0001", "The point gets an   owner and a line."],
        ["image0001", "signup-v2.png"],
        ["head0001", ""],
      ]),
    );
    expect(threads.map((thread) => placeLabel(thread, live, translate))).toEqual([
      'drive.comments.onPassage {"quote":"an owner"}',
      'drive.comments.onBlock {"kind":"drive.comments.blockKind.image","text":"signup-v2.png"}',
      "drive.comments.blockKind.heading",
    ]);
    expect(threads.map((thread) => beforeOf(thread, live))).toEqual([null, null, null]);
  });

  it("says when the passage changed or the block is gone, and keeps what was there", () => {
    const changed = placesWith(new Map([["para0001", "The point gets a lead."]]));
    expect(threads.map((thread) => placeLabel(thread, changed, translate))).toEqual([
      'drive.comments.passageChanged {"kind":"drive.comments.blockKind.paragraph"}',
      "drive.comments.blockGone",
      "drive.comments.blockGone",
    ]);
    expect(threads.map((thread) => beforeOf(thread, changed))).toEqual(["an owner", "signup.png", null]);
  });

  it("trusts the anchor before the document reports its blocks", () => {
    expect(placeLabel(threads[1]!, placesWith(null), translate)).toBe(
      'drive.comments.onBlock {"kind":"drive.comments.blockKind.image","text":"signup.png"}',
    );
  });
});

describe("presentation slide places", () => {
  const translate = ((key: string, params?: Record<string, unknown>) =>
    params ? `${key} ${JSON.stringify(params)}` : key) as Parameters<typeof placeLabel>[2];
  const whole = { slide: "s_results01", title: "Quarter results" };
  const chart = { ...whole, piece: { id: "chart" as const, label: "" } };
  const badge = { ...whole, piece: { id: "e_badge0001", label: "Draft" } };
  const threads = threadsOf([
    comment("comment_00000021", { slide: whole }),
    comment("comment_00000022", { slide: chart }),
    comment("comment_00000023", { slide: badge }),
  ]);
  const placesWith = (liveSlides: ReadonlyMap<string, LiveSlide> | null) => ({
    design: false,
    frameNames: new Map<string, string>(),
    liveRows: null,
    liveBlocks: null,
    liveSlides,
    liveBoardPieces: null,
    liveSheets: null,
  });
  const slideWith = (index: number, pieces: [string, SlidePieceKind][]) => ({ index, pieces: new Map(pieces) });

  it("names the slide by its number and the piece by its kind", () => {
    const live = placesWith(
      new Map([
        [
          "s_results01",
          slideWith(2, [
            ["chart", "chart"],
            ["e_badge0001", "shape"],
          ]),
        ],
      ]),
    );
    expect(threads.map((thread) => placeLabel(thread, live, translate))).toEqual([
      'drive.comments.onSlide {"number":3}',
      'drive.comments.onSlidePiece {"number":3,"piece":"drive.comments.slidePiece.chart"}',
      'drive.comments.onSlidePiece {"number":3,"piece":"drive.comments.slidePiece.shape"}',
    ]);
    expect(threads.map((thread) => slideBeforeOf(thread, live))).toEqual([null, null, null]);
  });

  it("says when the piece or the slide was deleted, and keeps the slide for Before", () => {
    const pieceGone = placesWith(new Map([["s_results01", slideWith(0, [["chart", "chart"]])]]));
    expect(placeLabel(threads[2]!, pieceGone, translate)).toBe('drive.comments.slidePieceGone {"number":1}');
    const slideGone = placesWith(new Map());
    expect(threads.map((thread) => placeLabel(thread, slideGone, translate))).toEqual([
      "drive.comments.slideGone",
      'drive.comments.slideGoneWithPiece {"piece":"drive.comments.slidePiece.chart"}',
      'drive.comments.slideGoneWithPiece {"piece":"Draft"}',
    ]);
    expect(threads.map((thread) => slideBeforeOf(thread, slideGone))).toEqual([whole, chart, badge]);
    expect(threads.map((thread) => beforeOf(thread, slideGone))).toEqual([null, null, null]);
  });

  it("falls back to the slide title before the presentation reports its slides", () => {
    expect(placeLabel(threads[1]!, placesWith(null), translate)).toBe(
      'drive.comments.onSlideTitledPiece {"title":"Quarter results","piece":"drive.comments.slidePiece.chart"}',
    );
  });
});

describe("board piece places", () => {
  const translate = ((key: string, params?: Record<string, unknown>) =>
    params ? `${key} ${JSON.stringify(params)}` : key) as Parameters<typeof placeLabel>[2];
  const note = { piece: "q_sticky", kind: "note" as const, label: "Interview five teachers" };
  const arrow = { piece: "a_next", kind: "arrow" as const, label: "" };
  const threads = threadsOf([
    comment("comment_00000031", { board: note }),
    comment("comment_00000032", { board: arrow }),
  ]);
  const placesWith = (liveBoardPieces: ReadonlyMap<string, DriveBoardPieceKind> | null) => ({
    design: false,
    frameNames: new Map<string, string>(),
    liveRows: null,
    liveBlocks: null,
    liveSlides: null,
    liveBoardPieces,
    liveSheets: null,
  });

  it("names the piece by its kind and what it says", () => {
    const live = placesWith(
      new Map<string, DriveBoardPieceKind>([
        ["q_sticky", "note"],
        ["a_next", "arrow"],
      ]),
    );
    expect(threads.map((thread) => placeLabel(thread, live, translate))).toEqual([
      'drive.comments.onBoardPiece {"kind":"drive.comments.boardPiece.note","text":"Interview five teachers"}',
      "drive.comments.boardPiece.arrow",
    ]);
    expect(threads.map((thread) => beforeOf(thread, live))).toEqual([null, null]);
  });

  it("says when the piece was deleted and keeps what it said for Before", () => {
    const gone = placesWith(new Map());
    expect(threads.map((thread) => placeLabel(thread, gone, translate))).toEqual([
      'drive.comments.boardPieceGone {"kind":"drive.comments.boardPiece.note"}',
      'drive.comments.boardPieceGone {"kind":"drive.comments.boardPiece.arrow"}',
    ]);
    expect(threads.map((thread) => beforeOf(thread, gone))).toEqual(["Interview five teachers", null]);
  });
});

describe("spreadsheet cell places", () => {
  const translate = ((key: string, params?: Record<string, unknown>) =>
    params ? `${key} ${JSON.stringify(params)}` : key) as Parameters<typeof placeLabel>[2];
  const cell = { sheet: "sheet-1", sheetName: "2026", range: "C5", header: "Readers", quote: "1240" };
  const range = { sheet: "sheet-1", sheetName: "2026", range: "A5:C5", header: "", quote: "Apr" };
  const threads = threadsOf([
    comment("comment_00000041", { cells: cell }),
    comment("comment_00000042", { cells: range }),
  ]);
  const placesWith = (liveSheets: ReadonlyMap<string, string> | null) => ({
    design: false,
    frameNames: new Map<string, string>(),
    liveRows: null,
    liveBlocks: null,
    liveSlides: null,
    liveBoardPieces: null,
    liveSheets,
  });

  it("names the cells with their column header, and the sheet when there are several", () => {
    const one = placesWith(new Map([["sheet-1", "2026"]]));
    expect(threads.map((thread) => placeLabel(thread, one, translate))).toEqual([
      'drive.comments.onCellsHeader {"range":"C5","header":"Readers"}',
      "A5:C5",
    ]);
    const two = placesWith(
      new Map([
        ["sheet-1", "Readers 2026"],
        ["sheet-2", "2025"],
      ]),
    );
    expect(placeLabel(threads[1]!, two, translate)).toBe(
      'drive.comments.onCellsInSheet {"sheet":"Readers 2026","cells":"A5:C5"}',
    );
    expect(threads.map((thread) => beforeOf(thread, one))).toEqual([null, null]);
  });

  it("says when the sheet was deleted and keeps the first value for Before", () => {
    const gone = placesWith(new Map([["sheet-2", "2025"]]));
    expect(placeLabel(threads[1]!, gone, translate)).toBe('drive.comments.cellsSheetGone {"cells":"A5:C5"}');
    expect(threads.map((thread) => beforeOf(thread, gone))).toEqual(["1240", "Apr"]);
  });

  it("says when the rows or columns of the cells were deleted and keeps the first value for Before", () => {
    const [removed] = threadsOf([comment("comment_00000043", { cells: { ...cell, removed: true } })]);
    const one = placesWith(new Map([["sheet-1", "2026"]]));
    expect(placeLabel(removed!, one, translate)).toBe('drive.comments.cellsGone {"cells":"C5"}');
    expect(beforeOf(removed!, one)).toBe("1240");
  });
});
