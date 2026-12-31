import { describe, expect, it } from "vitest";
import { boardPieceAnchor, boardPieces } from "./comment-piece.ts";
import { boardFromModelInput } from "./model-input.ts";
import { seededIdentity } from "./test-support.ts";

function elements() {
  const result = boardFromModelInput(
    {
      elements: [
        { id: "kickoff", type: "rectangle", text: "Kickoff call", x: 0, y: 0 },
        { id: "training", type: "ellipse", x: 300, y: 0 },
        { id: "next", type: "arrow", from: "kickoff", to: "training", text: "then" },
        { id: "q", type: "sticky", text: "Interview five  teachers\nof grade 4", x: 0, y: 200 },
      ],
    },
    seededIdentity(),
  );
  if (!result.ok) throw new Error(result.error);
  return result.scene.elements;
}

describe("board comment pieces", () => {
  it("lists every piece once, leaving out the text inside a shape or an arrow", () => {
    expect(boardPieces(elements())).toEqual(
      new Map([
        ["kickoff", "shape"],
        ["training", "shape"],
        ["next", "arrow"],
        ["q", "note"],
      ]),
    );
  });

  it("anchors one chosen piece with what it says, counting its own text as the piece", () => {
    const all = elements();
    expect(boardPieceAnchor(all, ["q"])).toEqual({
      piece: "q",
      kind: "note",
      label: "Interview five teachers of grade 4",
    });
    expect(boardPieceAnchor(all, ["kickoff", "kickoff_text"])).toEqual({
      piece: "kickoff",
      kind: "shape",
      label: "Kickoff call",
    });
    expect(boardPieceAnchor(all, ["training"])).toEqual({ piece: "training", kind: "shape", label: "" });
    expect(boardPieceAnchor(all, ["kickoff", "training"])).toBeNull();
    expect(boardPieceAnchor(all, ["gone"])).toBeNull();
  });
});
