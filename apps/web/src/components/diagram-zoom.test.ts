import { describe, expect, it } from "vitest";
import {
  boardCanDraw,
  diagramSize,
  diagramTitle,
  readableWidthScale,
  steppedScale,
  wheelScale,
  wholeDiagramScale,
} from "./diagram-zoom.ts";

describe("diagram size", () => {
  it("reads the size from the view box", () => {
    expect(diagramSize('<svg viewBox="-8 -8 1180.5 96">')).toEqual({ width: 1180.5, height: 96 });
    expect(diagramSize("<svg>")).toBeNull();
  });
});

describe("opening scale", () => {
  const wide = { width: 1800, height: 300 };

  it("fills the width but stops at a readable size, leaving the rest to scroll", () => {
    expect(readableWidthScale(wide, 900)).toBe(0.7);
    expect(readableWidthScale(wide, 1440)).toBeCloseTo(0.8);
  });

  it("never blows a small diagram up", () => {
    expect(readableWidthScale({ width: 240, height: 120 }, 900)).toBe(1);
  });

  it("fits the whole diagram when asked, even below the readable size", () => {
    expect(wholeDiagramScale(wide, { width: 900, height: 600 })).toBeCloseTo(0.5);
    expect(wholeDiagramScale({ width: 200, height: 900 }, { width: 900, height: 300 })).toBeCloseTo(1 / 3);
  });
});

describe("zooming", () => {
  it("steps and stays inside the limits", () => {
    expect(steppedScale(1, 1)).toBe(1.25);
    expect(steppedScale(1, -1)).toBe(0.8);
    expect(steppedScale(3.9, 1)).toBe(4);
    expect(steppedScale(0.11, -1)).toBe(0.1);
  });

  it("zooms in when the wheel goes up and out when it goes down", () => {
    expect(wheelScale(1, -100)).toBeGreaterThan(1);
    expect(wheelScale(1, 100)).toBeLessThan(1);
    expect(wheelScale(1, -5000)).toBeCloseTo(wheelScale(1, -50));
  });
});

describe("what the board can draw", () => {
  it("takes flowcharts, state and sequence diagrams, after a title or comments", () => {
    expect(boardCanDraw("graph LR\nA-->B")).toBe(true);
    expect(boardCanDraw("  flowchart TD\nA-->B")).toBe(true);
    expect(boardCanDraw("stateDiagram-v2\n[*] --> A")).toBe(true);
    expect(boardCanDraw("sequenceDiagram\nA->>B: hi")).toBe(true);
    expect(boardCanDraw("%% path\n\nflowchart LR\nA-->B")).toBe(true);
    expect(boardCanDraw("%%{init: {'theme':'dark'}}%%\nflowchart LR\nA-->B")).toBe(true);
    expect(boardCanDraw("---\ntitle: Request path\n---\nflowchart LR\nA-->B")).toBe(true);
  });

  it("leaves out the kinds it cannot draw", () => {
    expect(boardCanDraw('pie\n"Sales": 40')).toBe(false);
    expect(boardCanDraw("gantt\ntitle Plan")).toBe(false);
    expect(boardCanDraw("classDiagram\nA <|-- B")).toBe(false);
    expect(boardCanDraw("graphical")).toBe(false);
  });

  it("names the board after the diagram's own title", () => {
    expect(diagramTitle('---\ntitle: "Request path"\n---\nflowchart LR\nA-->B')).toBe("Request path");
    expect(diagramTitle("flowchart LR\nA-->B")).toBeNull();
  });
});
