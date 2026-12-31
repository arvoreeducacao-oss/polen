import { describe, expect, it } from "vitest";
import { boardFromModelInput } from "./model-input.ts";
import { boardToModelView, boardToSearchText } from "./model-view.ts";
import { emptyBoardScene, readBoardScene } from "./scene.ts";
import { seededIdentity } from "./test-support.ts";

function scene(input: unknown) {
  const result = boardFromModelInput(input, seededIdentity());
  if (!result.ok) throw new Error(result.error);
  return result.scene;
}

describe("board model view", () => {
  it("lists every element once with its id, text, place and connections", () => {
    const view = boardToModelView(
      scene({
        elements: [
          { id: "kickoff", type: "rectangle", text: "Kickoff call", x: 0, y: 0 },
          { id: "training", type: "rectangle", text: "Training", x: 300, y: 0, color: "blue" },
          { id: "next", type: "arrow", from: "kickoff", to: "training", text: "then" },
          { id: "q", type: "sticky", text: "Who owns the import?", x: 0, y: 200 },
        ],
      }),
    );
    const lines = view.split("\n");
    expect(lines[0]).toBe(
      "4 elements, listed from back to front. Positions are the top-left corner in pixels; y grows downward.",
    );
    expect(view).toContain('- kickoff rectangle, "Kickoff call", at 0,0 size 160x70, color green');
    expect(view).toContain('- training rectangle, "Training", at 300,0 size 160x70, color blue');
    expect(view).toContain('- next arrow, "then", from kickoff to training');
    expect(view).toContain('- q sticky, "Who owns the import?"');
    expect(view).not.toContain("kickoff_text");
  });

  it("describes what the person drew by hand", () => {
    const parsed = readBoardScene({
      schemaVersion: 1,
      type: "excalidraw",
      version: 2,
      elements: [
        {
          id: "pen1",
          type: "freedraw",
          x: 40,
          y: 50,
          points: [
            [0, 0],
            [30, 12],
          ],
          strokeColor: "#1c5fa8",
        },
        {
          id: "free",
          type: "arrow",
          x: 0,
          y: 0,
          points: [
            [0, 0],
            [100, 40],
          ],
          groupIds: ["g1"],
        },
      ],
    });
    if (!parsed.ok) throw new Error(parsed.error);
    const view = boardToModelView(parsed.scene);
    expect(view).toContain("- pen1 drawing, at 40,50 size 30x12, color blue");
    expect(view).toContain("- free arrow, from 0,0 to 100,40, heads none to none, group g1");
  });

  it("says when the board is empty", () => {
    expect(boardToModelView(emptyBoardScene())).toBe("The board is empty.");
  });

  it("describes the style, text format and canvas the editor can change", () => {
    const parsed = readBoardScene({
      schemaVersion: 1,
      type: "excalidraw",
      version: 2,
      appState: { viewBackgroundColor: "#fff6da", gridModeEnabled: true },
      elements: [
        {
          id: "box",
          type: "rectangle",
          x: 0,
          y: 0,
          width: 200,
          height: 100,
          backgroundColor: "#ffd43b",
          fillStyle: "hachure",
          strokeColor: "#1c5fa8",
          strokeWidth: 4,
          roughness: 0,
          opacity: 60,
          angle: Math.PI / 2,
          boundElements: [{ id: "box_text", type: "text" }],
        },
        {
          id: "box_text",
          type: "text",
          x: 10,
          y: 10,
          text: "Plan",
          fontSize: 28,
          fontFamily: 8,
          textAlign: "left",
          verticalAlign: "top",
          containerId: "box",
        },
        {
          id: "link",
          type: "arrow",
          x: 0,
          y: 200,
          points: [
            [0, 0],
            [100, 0],
          ],
          startArrowhead: "dot",
          endArrowhead: "triangle",
          roundness: { type: 2 },
        },
        { id: "note", type: "text", x: 0, y: 300, text: "Hi", fontFamily: 6, textAlign: "center" },
      ],
    });
    if (!parsed.ok) throw new Error(parsed.error);
    const view = boardToModelView(parsed.scene);
    expect(view.split("\n")[2]).toBe("The canvas is yellow. The grid is on.");
    expect(view).toContain(
      '- box rectangle, "Plan", at 0,0 size 200x100, color #ffd43b, fill hachure, stroke blue, stroke width extra-bold, sloppiness architect, sharp edges, opacity 60, rotated 90°, font size 28, font code, align left, vertical align top',
    );
    expect(view).toContain("- link arrow, from 0,200 to 100,200, curved, heads dot to triangle");
    expect(view).toContain('- note text, "Hi", at 0,300 size 0x0, font normal, align center');
    expect(view.indexOf("- box")).toBeLessThan(view.indexOf("- link"));
  });

  it("indexes the words in reading order", () => {
    const text = boardToSearchText(
      scene({
        elements: [
          { id: "area", type: "frame", text: "Northwind launch", x: 0, y: -60, width: 800, height: 400 },
          { type: "sticky", text: "Second", x: 300, y: 0 },
          { type: "sticky", text: "First", x: 0, y: 0 },
          { type: "rectangle", text: "Below", x: 0, y: 300 },
        ],
      }),
    );
    expect(text.split("\n")).toEqual(["Northwind launch", "First", "Second", "Below"]);
  });
});
