import { describe, expect, it } from "vitest";
import { z } from "zod";
import { elementBounds, toAbsolutePoints } from "./geometry.ts";
import { boardFromModelInput } from "./model-input.ts";
import { boardToModelView } from "./model-view.ts";
import { BoardOps, applyBoardOps } from "./ops.ts";
import {
  readBoardScene,
  type BoardArrowElement,
  type BoardElement,
  type BoardScene,
  type BoardTextElement,
} from "./scene.ts";
import { contains, overlaps, seededIdentity } from "./test-support.ts";

function flow(): BoardScene {
  const result = boardFromModelInput(
    {
      elements: [
        { id: "kickoff", type: "rectangle", text: "Kickoff call", x: 0, y: 0 },
        { id: "training", type: "rectangle", text: "Training", x: 400, y: 0 },
        { id: "next", type: "arrow", from: "kickoff", to: "training", text: "then" },
      ],
    },
    seededIdentity(),
  );
  if (!result.ok) throw new Error(result.error);
  return result.scene;
}

function apply(scene: BoardScene, ops: unknown) {
  const result = applyBoardOps(scene, ops, seededIdentity(11));
  if (!result.ok) throw new Error(result.error);
  return result;
}

function failure(scene: BoardScene, ops: unknown): string {
  const result = applyBoardOps(scene, ops, seededIdentity(11));
  return result.ok ? "" : result.error;
}

function get(scene: BoardScene, id: string): BoardElement {
  const element = scene.elements.find((item) => item.id === id);
  if (!element) throw new Error(`missing ${id}`);
  return element;
}

function labelOf(scene: BoardScene, id: string): BoardTextElement | undefined {
  return scene.elements.find((item): item is BoardTextElement => item.type === "text" && item.containerId === id);
}

function arrow(scene: BoardScene, id: string): BoardArrowElement {
  const element = get(scene, id);
  if (element.type !== "arrow") throw new Error(`${id} is not an arrow`);
  return element;
}

describe("board operations", () => {
  it("adds new elements in the free space right of the drawing", () => {
    const before = flow();
    const { scene, ids } = apply(before, [
      {
        op: "add",
        elements: [
          { id: "golive", type: "rectangle", text: "Go live" },
          { type: "arrow", from: "training", to: "golive" },
        ],
      },
    ]);
    const added = elementBounds(get(scene, ids.golive!));
    for (const id of ["kickoff", "training"]) expect(overlaps(added, elementBounds(get(scene, id)))).toBe(false);
    expect(added.x).toBeGreaterThan(elementBounds(get(scene, "training")).x);
    const connector = scene.elements.find((item) => item.type === "arrow" && item.endBinding?.elementId === "golive");
    expect(connector?.type === "arrow" && connector.startBinding?.elementId).toBe("training");
    expect(get(scene, "training").boundElements).toContainEqual({ id: connector!.id, type: "arrow" });
  });

  it("draws Mermaid next to what is already there", () => {
    const { scene } = apply(flow(), [{ op: "add", mermaid: "flowchart TD\n  P[Plan] --> Q[Ship]" }]);
    expect(labelOf(scene, "P")?.text).toBe("Plan");
    expect(elementBounds(get(scene, "P")).x).toBeGreaterThan(elementBounds(get(scene, "training")).x);
  });

  it("changes text, color and line style, growing the box when the text needs it", () => {
    const { scene, changed } = apply(flow(), [
      {
        op: "update",
        id: "training",
        text: "Training for the whole Northwind support team in two sessions",
        color: "blue",
      },
      { op: "update", id: "next", style: "dashed", text: "after the call" },
    ]);
    const training = get(scene, "training");
    expect(labelOf(scene, "training")?.originalText).toBe(
      "Training for the whole Northwind support team in two sessions",
    );
    expect(training.backgroundColor).toBe("#e3edf9");
    expect(training.height).toBeGreaterThan(70);
    expect(contains(elementBounds(training), elementBounds(labelOf(scene, "training")!))).toBe(true);
    expect(arrow(scene, "next").strokeStyle).toBe("dashed");
    expect(labelOf(scene, "next")?.text).toBe("after the call");
    expect(changed).toEqual(expect.arrayContaining(["training", "next"]));
    expect(training.version).toBeGreaterThan(1);
  });

  it("moves a shape with its text and keeps its arrows attached", () => {
    const before = flow();
    const { scene } = apply(before, [{ op: "move", ids: ["training"], dx: 0, dy: 300 }]);
    expect(get(scene, "training").y).toBe(300);
    expect(labelOf(scene, "training")!.y - labelOf(before, "training")!.y).toBe(300);
    const points = toAbsolutePoints(arrow(scene, "next"));
    const end = points[points.length - 1]!;
    expect(end.y).toBeGreaterThan(250);
    expect(arrow(scene, "next").endBinding?.elementId).toBe("training");
  });

  it("detaches an arrow moved away from the shapes it joined", () => {
    const { scene } = apply(flow(), [{ op: "move", ids: ["next"], dx: 0, dy: 400 }]);
    expect(arrow(scene, "next").startBinding).toBeNull();
    expect(get(scene, "kickoff").boundElements?.some((item) => item.id === "next")).toBe(false);
  });

  it("moves a frame with everything inside it and grows it to fit", () => {
    const built = boardFromModelInput(
      {
        elements: [
          { id: "ideas", type: "frame", text: "Ideas" },
          { id: "s1", type: "sticky", text: "Templates", frame: "ideas" },
        ],
      },
      seededIdentity(),
    );
    if (!built.ok) throw new Error(built.error);
    const before = built.scene;
    const { scene } = apply(before, [
      { op: "move", ids: ["ideas"], dx: 50, dy: 0 },
      { op: "add", elements: [{ id: "s2", type: "sticky", text: "Import", frame: "ideas" }] },
    ]);
    expect(get(scene, "s1").x - get(before, "s1").x).toBe(50);
    expect(get(scene, "s2").frameId).toBe("ideas");
    expect(contains(elementBounds(get(scene, "ideas")), elementBounds(get(scene, "s2")))).toBe(true);
  });

  it("deletes a shape with its text and leaves its arrows unattached", () => {
    const { scene } = apply(flow(), [{ op: "delete", ids: ["training"] }]);
    expect(
      scene.elements.some(
        (item) => item.id === "training" || (item.type === "text" && item.containerId === "training"),
      ),
    ).toBe(false);
    expect(arrow(scene, "next").endBinding).toBeNull();
  });

  it("groups and ungroups elements, text included", () => {
    const grouped = apply(flow(), [{ op: "group", ids: ["kickoff", "training"] }]).scene;
    const groupId = get(grouped, "kickoff").groupIds.at(-1);
    expect(groupId).toBeTruthy();
    expect(get(grouped, "training").groupIds).toContain(groupId);
    expect(labelOf(grouped, "kickoff")?.groupIds).toContain(groupId);
    const ungrouped = apply(grouped, [{ op: "ungroup", ids: ["training"] }]).scene;
    expect(get(ungrouped, "kickoff").groupIds).toEqual([]);
  });

  it("reconnects an arrow to another element", () => {
    const { scene } = apply(flow(), [
      { op: "add", elements: [{ id: "review", type: "diamond", text: "Ready?", x: 400, y: 300 }] },
      { op: "update", id: "next", to: "review" },
    ]);
    expect(arrow(scene, "next").endBinding?.elementId).toBe("review");
    expect(get(scene, "training").boundElements?.some((item) => item.id === "next")).toBe(false);
    expect(get(scene, "review").boundElements).toContainEqual({ id: "next", type: "arrow" });
  });

  it("changes elements the person drew in the editor", () => {
    const parsed = readBoardScene({
      schemaVersion: 1,
      type: "excalidraw",
      version: 2,
      elements: [{ id: "Hx9a", type: "ellipse", x: 10, y: 10, width: 120, height: 80, strokeColor: "#1e1e1e" }],
    });
    if (!parsed.ok) throw new Error(parsed.error);
    const { scene } = apply(parsed.scene, [{ op: "update", id: "Hx9a", text: "Launch", color: "violet" }]);
    expect(labelOf(scene, "Hx9a")?.text).toBe("Launch");
    expect(get(scene, "Hx9a").backgroundColor).toBe("#eee8f8");
  });

  it("refuses changes that do not make sense and leaves the board as it was", () => {
    const before = flow();
    const snapshot = JSON.stringify(before);
    expect(failure(before, [{ op: "update", id: "ghost", text: "x" }])).toBe(
      "Op 1: there is no element ghost on the board.",
    );
    expect(
      failure(before, [
        { op: "move", ids: ["kickoff"], dx: 1, dy: 1 },
        { op: "update", id: "kickoff", from: "training" },
      ]),
    ).toBe("Op 2: only arrows take from and to.");
    expect(failure(before, [{ op: "group", ids: ["kickoff"] }])).toContain("ids");
    expect(failure(before, [{ op: "add", elements: [{ type: "arrow", from: "kickoff", to: "nowhere" }] }])).toContain(
      "not on the board",
    );
    expect(JSON.stringify(before)).toBe(snapshot);
  });
});

function sticky(id: string, x: number, y: number, extra: Record<string, unknown> = {}) {
  return { id, type: "sticky", text: id, x, y, ...extra };
}

function board(elements: unknown[]): BoardScene {
  const result = boardFromModelInput({ elements }, seededIdentity());
  if (!result.ok) throw new Error(result.error);
  return result.scene;
}

function order(scene: BoardScene): string[] {
  return scene.elements.filter((item) => !(item.type === "text" && item.containerId)).map((item) => item.id);
}

function indicesAscend(scene: BoardScene): boolean {
  const indices = scene.elements.map((item) => item.index);
  return indices.every((index, position) => {
    const previous = indices[position - 1];
    return index === null || previous === undefined || previous === null || previous < index;
  });
}

describe("board operations that match the editor", () => {
  it("paints a shape the way the editor's style panel does", () => {
    const { scene } = apply(flow(), [
      { op: "update", id: "kickoff", fill: "hachure", stroke: "#c2255c", strokeWidth: "extra-bold" },
      { op: "update", id: "kickoff", sloppiness: "cartoonist", edges: "sharp", opacity: 40, rotation: 90 },
      { op: "update", id: "training", fill: "none", style: "dotted" },
      { op: "update", id: "next", edges: "round", stroke: "violet", strokeWidth: "thin" },
    ]);
    const kickoff = get(scene, "kickoff");
    expect(kickoff).toMatchObject({
      fillStyle: "hachure",
      strokeColor: "#c2255c",
      strokeWidth: 4,
      roughness: 2,
      roundness: null,
      opacity: 40,
    });
    expect(kickoff.angle).toBeCloseTo(Math.PI / 2);
    expect(labelOf(scene, "kickoff")).toMatchObject({ strokeColor: "#c2255c", opacity: 40 });
    expect(labelOf(scene, "kickoff")!.angle).toBeCloseTo(Math.PI / 2);
    expect(get(scene, "training")).toMatchObject({ backgroundColor: "transparent", strokeStyle: "dotted" });
    expect(arrow(scene, "next")).toMatchObject({ roundness: { type: 2 }, strokeColor: "#5f3dc4", strokeWidth: 1 });
  });

  it("keeps the fill pattern when only the color changes, and needs a color to hatch", () => {
    const hatched = apply(flow(), [{ op: "update", id: "kickoff", fill: "cross-hatch" }]).scene;
    const recolored = apply(hatched, [{ op: "update", id: "kickoff", color: "red" }]).scene;
    expect(get(recolored, "kickoff")).toMatchObject({ fillStyle: "cross-hatch", backgroundColor: "#fbe4df" });
    const emptied = apply(flow(), [{ op: "update", id: "kickoff", background: "transparent" }]).scene;
    expect(failure(emptied, [{ op: "update", id: "kickoff", fill: "hachure" }])).toBe(
      "Op 1: give kickoff a background color for a hachure fill.",
    );
    const painted = apply(emptied, [{ op: "update", id: "kickoff", background: "#ffec99", fill: "hachure" }]).scene;
    expect(get(painted, "kickoff")).toMatchObject({ backgroundColor: "#ffec99", fillStyle: "hachure" });
  });

  it("formats text in a box and on its own", () => {
    const scene = board([
      { id: "plan", type: "rectangle", text: "Plan", x: 0, y: 0, width: 300, height: 200 },
      { id: "title", type: "text", text: "Roadmap", x: 0, y: 300 },
    ]);
    const before = get(scene, "title");
    const { scene: after } = apply(scene, [
      { op: "update", id: "plan", fontSize: 36, font: "code", textAlign: "left", verticalAlign: "top" },
      { op: "update", id: "title", textAlign: "center" },
      { op: "update", id: "title", fontSize: 40, font: "normal" },
    ]);
    const label = labelOf(after, "plan")!;
    expect(label).toMatchObject({ fontSize: 36, fontFamily: 8, textAlign: "left", verticalAlign: "top" });
    expect(label.x).toBe(13);
    expect(label.y).toBe(9);
    const title = get(after, "title") as BoardTextElement;
    expect(title).toMatchObject({ fontSize: 40, fontFamily: 6 });
    expect(title.width).toBeGreaterThan(before.width);
    expect(Math.abs(title.x + title.width / 2 - (before.x + before.width / 2))).toBeLessThanOrEqual(1);
    const bottom = apply(scene, [{ op: "update", id: "plan", textAlign: "right", verticalAlign: "bottom" }]).scene;
    const corner = labelOf(bottom, "plan")!;
    expect(corner.x + corner.width).toBe(300 - 13);
    expect(corner.y + corner.height).toBe(200 - 9);
    expect(failure(scene, [{ op: "update", id: "title", verticalAlign: "top" }])).toBe(
      "Op 1: only text inside a box takes verticalAlign.",
    );
    const empty = board([{ id: "empty", type: "rectangle", x: 0, y: 0 }]);
    expect(failure(empty, [{ op: "update", id: "empty", fontSize: 28 }])).toBe("Op 1: empty has no text to format.");
  });

  it("wraps free text to the width it is given", () => {
    const scene = board([
      { id: "note", type: "text", text: "A long sentence about the Northwind launch plan", x: 0, y: 0 },
    ]);
    const { scene: after } = apply(scene, [{ op: "update", id: "note", width: 120 }]);
    const note = get(after, "note") as BoardTextElement;
    expect(note.autoResize).toBe(false);
    expect(note.width).toBe(120);
    expect(note.text.split("\n").length).toBeGreaterThan(1);
    expect(note.height).toBeGreaterThan(get(scene, "note").height);
  });

  it("sets and removes links, and locks an element with its text", () => {
    const { scene } = apply(flow(), [
      { op: "update", id: "kickoff", link: "https://example.com/kickoff", locked: true },
    ]);
    expect(get(scene, "kickoff")).toMatchObject({ link: "https://example.com/kickoff", locked: true });
    expect(labelOf(scene, "kickoff")?.locked).toBe(true);
    const cleared = apply(scene, [{ op: "update", id: "kickoff", link: null, locked: false }]).scene;
    expect(get(cleared, "kickoff")).toMatchObject({ link: null, locked: false });
    expect(failure(flow(), [{ op: "update", id: "kickoff", link: "javascript:alert(1)" }])).toBe(
      "Op 1: a link must be an http, https or mailto address.",
    );
  });

  it("moves an element into a frame and takes it out again", () => {
    const scene = board([
      { id: "ideas", type: "frame", text: "Ideas", x: 0, y: 0, width: 400, height: 300 },
      sticky("s1", 40, 40, { frame: "ideas" }),
      sticky("loose", 900, 900),
    ]);
    const { scene: inside } = apply(scene, [{ op: "update", id: "loose", frame: "ideas" }]);
    const loose = get(inside, "loose");
    expect(loose.frameId).toBe("ideas");
    expect(labelOf(inside, "loose")?.frameId).toBe("ideas");
    expect(contains(elementBounds(get(inside, "ideas")), elementBounds(loose))).toBe(true);
    expect(loose.y).toBeGreaterThan(get(inside, "s1").y);
    const { scene: placed } = apply(scene, [{ op: "update", id: "loose", frame: "ideas", x: 500, y: 40 }]);
    expect(get(placed, "loose").x).toBe(500);
    expect(contains(elementBounds(get(placed, "ideas")), elementBounds(get(placed, "loose")))).toBe(true);
    const { scene: outside } = apply(inside, [{ op: "update", id: "loose", frame: null }]);
    expect(get(outside, "loose").frameId).toBeNull();
    expect(labelOf(outside, "loose")?.frameId).toBeNull();
    expect(failure(scene, [{ op: "update", id: "loose", frame: "s1" }])).toBe("Op 1: s1 is not a frame.");
    expect(failure(scene, [{ op: "update", id: "ideas", frame: "ideas" }])).toBe(
      "Op 1: a frame cannot sit in another frame.",
    );
  });

  it("changes the arrowheads of an arrow", () => {
    const { scene } = apply(flow(), [{ op: "update", id: "next", startArrowhead: "dot", endArrowhead: "none" }]);
    expect(arrow(scene, "next")).toMatchObject({ startArrowhead: "dot", endArrowhead: null });
    expect(failure(flow(), [{ op: "update", id: "kickoff", endArrowhead: "triangle" }])).toBe(
      "Op 1: only arrows take arrowheads.",
    );
  });

  it("refuses a style the element does not have", () => {
    const scene = board([{ id: "area", type: "frame", text: "Area", x: 0, y: 0, width: 300, height: 200 }]);
    expect(failure(scene, [{ op: "update", id: "area", rotation: 45 }])).toBe("Op 1: a frame has no rotation.");
    expect(failure(flow(), [{ op: "update", id: "next", fill: "solid" }])).toBe("Op 1: a arrow has no fill.");
    expect(failure(flow(), [{ op: "update", id: "next", rotation: 10 }])).toContain("cannot be turned");
    const ellipse = board([{ id: "o", type: "ellipse", x: 0, y: 0 }]);
    expect(failure(ellipse, [{ op: "update", id: "o", edges: "sharp" }])).toBe("Op 1: a ellipse has no edges.");
  });

  it("brings elements to the front and sends them back with valid layer keys", () => {
    const scene = board([sticky("a", 0, 0), sticky("b", 300, 0), sticky("c", 600, 0)]);
    const front = apply(scene, [{ op: "order", ids: ["a"], to: "front" }]);
    expect(order(front.scene)).toEqual(["b", "c", "a"]);
    const labelPosition = front.scene.elements.findIndex((item) => item.type === "text" && item.containerId === "a");
    expect(front.scene.elements[labelPosition - 1]?.id).toBe("a");
    expect(front.scene.elements.every((item) => item.index !== null)).toBe(true);
    expect(indicesAscend(front.scene)).toBe(true);
    expect(get(front.scene, "b").version).toBeGreaterThanOrEqual(get(scene, "b").version + 2);
    expect(front.changed).toEqual(expect.arrayContaining(["a"]));
    expect(front.changed).not.toContain("b");
    expect(order(apply(front.scene, [{ op: "order", ids: ["a"], to: "back" }]).scene)).toEqual(["a", "b", "c"]);
    expect(order(apply(scene, [{ op: "order", ids: ["a"], to: "forward" }]).scene)).toEqual(["b", "a", "c"]);
    expect(order(apply(scene, [{ op: "order", ids: ["c"], to: "backward" }]).scene)).toEqual(["a", "c", "b"]);
    expect(apply(scene, [{ op: "order", ids: ["c"], to: "front" }]).changed).toEqual([]);
  });

  it("keeps the layer keys people's editors already gave", () => {
    const keyed = structuredClone(board([sticky("a", 0, 0), sticky("b", 300, 0), sticky("c", 600, 0)]));
    ["a0", "a1", "a2", "a3", "a4", "a5"].forEach((index, position) => {
      const element = keyed.elements[position];
      if (element) element.index = index;
    });
    const { scene: after } = apply(keyed, [{ op: "order", ids: ["a"], to: "front" }]);
    expect(get(after, "b").index).toBe("a2");
    expect(get(after, "b").version).toBe(get(keyed, "b").version);
    expect(get(after, "a").index! > "a5").toBe(true);
    expect(indicesAscend(after)).toBe(true);
  });

  it("orders an element among the elements of its frame", () => {
    const scene = board([
      sticky("outside", 900, 0),
      { id: "ideas", type: "frame", text: "Ideas", x: 0, y: 0, width: 600, height: 300 },
      sticky("s1", 20, 40, { frame: "ideas" }),
      sticky("s2", 300, 40, { frame: "ideas" }),
      sticky("later", 900, 400),
    ]);
    const { scene: after } = apply(scene, [{ op: "order", ids: ["s1"], to: "front" }]);
    const ids = order(after);
    expect(ids.indexOf("s1")).toBeGreaterThan(ids.indexOf("s2"));
    expect(ids.indexOf("s1")).toBeLessThan(ids.indexOf("later"));
    const framed = order(apply(scene, [{ op: "order", ids: ["ideas"], to: "back" }]).scene);
    expect(framed.slice(0, 3).sort()).toEqual(["ideas", "s1", "s2"]);
  });

  it("duplicates elements with their text and the arrows between them", () => {
    const { scene, copies, ids } = apply(flow(), [
      { op: "duplicate", ids: ["kickoff", "training", "next"] },
      { op: "update", id: "kickoff_copy", text: "Second kickoff" },
    ]);
    expect(ids).toEqual({});
    expect(copies).toEqual({ kickoff: "kickoff_copy", training: "training_copy", next: "next_copy" });
    const copy = get(scene, "kickoff_copy");
    expect(copy.x - get(scene, "kickoff").x).toBe(10);
    expect(copy.y - get(scene, "kickoff").y).toBe(10);
    expect(labelOf(scene, "kickoff_copy")?.text).toBe("Second kickoff");
    expect(labelOf(scene, "kickoff")?.text).toBe("Kickoff call");
    expect(arrow(scene, "next_copy").startBinding?.elementId).toBe("kickoff_copy");
    expect(arrow(scene, "next_copy").endBinding?.elementId).toBe("training_copy");
    expect(get(scene, "kickoff_copy").boundElements).toContainEqual({ id: "next_copy", type: "arrow" });
    expect(get(scene, "kickoff").boundElements).not.toContainEqual({ id: "next_copy", type: "arrow" });
    expect(labelOf(scene, "next_copy")?.text).toBe("then");
  });

  it("duplicates one element right above it and leaves the copy's arrows behind", () => {
    const { scene } = apply(flow(), [{ op: "duplicate", ids: ["next"], dx: 0, dy: 200 }]);
    const copy = arrow(scene, "next_copy");
    expect(copy.startBinding).toBeNull();
    expect(copy.endBinding).toBeNull();
    expect(copy.y - arrow(scene, "next").y).toBe(200);
    const kept = apply(flow(), [{ op: "duplicate", ids: ["kickoff"] }]).scene;
    expect(get(kept, "kickoff_copy").boundElements).toEqual([{ id: labelOf(kept, "kickoff_copy")!.id, type: "text" }]);
    const ids = order(kept);
    expect(ids.indexOf("kickoff_copy")).toBe(ids.indexOf("kickoff") + 1);
  });

  it("gives copied groups their own group", () => {
    const grouped = apply(board([sticky("a", 0, 0), sticky("b", 300, 0)]), [{ op: "group", ids: ["a", "b"] }]).scene;
    const { scene } = apply(grouped, [{ op: "duplicate", ids: ["a", "b"] }]);
    const original = get(scene, "a").groupIds.at(-1);
    const copied = get(scene, "a_copy").groupIds.at(-1);
    expect(copied).toBeTruthy();
    expect(copied).not.toBe(original);
    expect(get(scene, "b_copy").groupIds.at(-1)).toBe(copied);
  });

  it("aligns elements to the edges and centers of what is named", () => {
    const scene = board([
      { id: "a", type: "rectangle", text: "A", x: 0, y: 0, width: 100, height: 60 },
      { id: "b", type: "rectangle", text: "B", x: 200, y: 100, width: 200, height: 60 },
      { id: "c", type: "rectangle", text: "C", x: 50, y: 300, width: 160, height: 60 },
    ]);
    const left = apply(scene, [{ op: "align", ids: ["a", "b", "c"], to: "left" }]).scene;
    expect(["a", "b", "c"].map((id) => get(left, id).x)).toEqual([0, 0, 0]);
    expect(labelOf(left, "b")!.x).toBeLessThan(200);
    const center = apply(scene, [{ op: "align", ids: ["a", "b", "c"], to: "center" }]).scene;
    expect(["a", "b", "c"].map((id) => get(center, id).x + get(center, id).width / 2)).toEqual([200, 200, 200]);
    const bottom = apply(scene, [{ op: "align", ids: ["a", "c"], to: "bottom" }]).scene;
    expect(get(bottom, "a").y + get(bottom, "a").height).toBe(360);
  });

  it("aligns a group as one piece", () => {
    const scene = board([
      { id: "a", type: "rectangle", x: 0, y: 0, width: 100, height: 60 },
      { id: "b", type: "rectangle", x: 150, y: 0, width: 100, height: 60 },
      { id: "c", type: "rectangle", x: 500, y: 200, width: 100, height: 60 },
    ]);
    const grouped = apply(scene, [{ op: "group", ids: ["a", "b"] }]).scene;
    const { scene: after } = apply(grouped, [{ op: "align", ids: ["a", "b", "c"], to: "right" }]);
    expect(get(after, "b").x + 100).toBe(600);
    expect(get(after, "b").x - get(after, "a").x).toBe(150);
  });

  it("spaces elements evenly and keeps frames out of it", () => {
    const scene = board([
      { id: "a", type: "rectangle", x: 0, y: 0, width: 100, height: 60 },
      { id: "b", type: "rectangle", x: 130, y: 0, width: 100, height: 60 },
      { id: "c", type: "rectangle", x: 500, y: 0, width: 100, height: 60 },
    ]);
    const { scene: after } = apply(scene, [{ op: "distribute", ids: ["c", "a", "b"], axis: "horizontal" }]);
    expect(["a", "b", "c"].map((id) => get(after, id).x)).toEqual([0, 250, 500]);
    expect(failure(scene, [{ op: "distribute", ids: ["a", "b"], axis: "vertical" }])).toContain("ids");
    const framed = board([
      { id: "f", type: "frame", text: "F", x: 0, y: 0, width: 100, height: 100 },
      { id: "x", type: "rectangle", x: 300, y: 0 },
    ]);
    expect(failure(framed, [{ op: "align", ids: ["f", "x"], to: "top" }])).toBe(
      "Op 1: frames cannot be aligned; name the elements inside them instead.",
    );
  });

  it("flips elements across the middle of what is named", () => {
    const scene = board([
      { id: "a", type: "rectangle", text: "A", x: 0, y: 0, width: 100, height: 60 },
      { id: "b", type: "rectangle", text: "B", x: 300, y: 0, width: 100, height: 60 },
      {
        id: "pen",
        type: "drawing",
        points: [
          [0, 100],
          [50, 150],
          [400, 100],
        ],
      },
    ]);
    const turned = apply(scene, [{ op: "update", id: "a", rotation: 30 }]).scene;
    const { scene: after } = apply(turned, [{ op: "flip", ids: ["a", "b", "pen"], axis: "horizontal" }]);
    expect(get(after, "a").x).toBe(300);
    expect(get(after, "b").x).toBe(0);
    expect(get(after, "a").angle).toBeCloseTo(2 * Math.PI - Math.PI / 6);
    const pen = get(after, "pen");
    if (pen.type !== "freedraw") throw new Error("pen is not a drawing");
    expect(toAbsolutePoints(pen).map((point) => [point.x, point.y])).toEqual([
      [400, 100],
      [350, 150],
      [0, 100],
    ]);
    expect(contains(elementBounds(get(after, "a")), elementBounds(labelOf(after, "a")!))).toBe(true);
  });

  it("changes the canvas color and the grid", () => {
    const { scene, canvasChanged, changed } = apply(flow(), [{ op: "canvas", background: "#f8f9fa", grid: true }]);
    expect(scene.appState).toMatchObject({ viewBackgroundColor: "#f8f9fa", gridModeEnabled: true });
    expect(canvasChanged).toBe(true);
    expect(changed).toEqual([]);
    expect(apply(flow(), [{ op: "canvas", background: "yellow" }]).scene.appState.viewBackgroundColor).toBe("#fff6da");
    expect(failure(flow(), [{ op: "canvas" }])).toContain("canvas takes background or grid");
  });

  it("draws a pen stroke where the points say, inside a frame if asked", () => {
    const scene = board([{ id: "area", type: "frame", text: "Area", x: 0, y: 0, width: 500, height: 400 }]);
    const { scene: after, ids } = apply(scene, [
      {
        op: "add",
        elements: [
          {
            id: "squiggle",
            type: "drawing",
            points: [
              [40, 60],
              [80, 90],
              [140, 70],
            ],
            color: "red",
            frame: "area",
          },
        ],
      },
      { op: "update", id: "squiggle", strokeWidth: "bold", opacity: 70 },
    ]);
    const pen = get(after, ids.squiggle!);
    if (pen.type !== "freedraw") throw new Error("not a drawing");
    expect(pen).toMatchObject({ x: 40, y: 60, strokeColor: "#b4483a", frameId: "area", opacity: 70 });
    expect(pen.points).toEqual([
      [0, 0],
      [40, 30],
      [100, 10],
    ]);
    expect(failure(scene, [{ op: "add", elements: [{ type: "drawing", from: "area", to: "area" }] }])).toContain(
      "A drawing takes only points",
    );
  });

  it("lets later operations name what an earlier one added under a taken id", () => {
    const { scene, ids } = apply(flow(), [
      { op: "add", elements: [{ id: "kickoff", type: "rectangle", text: "Another kickoff", x: 0, y: 400 }] },
      { op: "update", id: "kickoff", color: "red" },
    ]);
    expect(ids.kickoff).not.toBe("kickoff");
    expect(get(scene, ids.kickoff!).backgroundColor).toBe("#fbe4df");
    expect(get(scene, "kickoff").backgroundColor).toBe("#e7f2ea");
  });

  it("describes every operation without tuples", () => {
    expect(JSON.stringify(z.toJSONSchema(BoardOps, { io: "input" }))).not.toContain("prefixItems");
  });
});

describe("board images", () => {
  const fileId = "file_0123456789abcdef";

  it("places an image stored in the file and records it the way the editor does", () => {
    const result = applyBoardOps(
      flow(),
      [
        {
          op: "add",
          elements: [{ id: "photo", type: "image", fileId, x: 0, y: 300, width: 320, height: 200 }],
        },
        { op: "update", id: "photo", opacity: 80 },
      ],
      seededIdentity(11),
      { images: { [fileId]: "image/png" } },
    );
    if (!result.ok) throw new Error(result.error);
    expect(get(result.scene, "photo")).toMatchObject({
      type: "image",
      fileId,
      x: 0,
      y: 300,
      width: 320,
      height: 200,
      status: "saved",
      opacity: 80,
    });
    expect(result.scene.files[fileId]).toEqual({
      id: fileId,
      mimeType: "image/png",
      fileId,
      created: 1_790_000_000_000,
    });
    expect(boardToModelView(result.scene)).toContain(`- photo image, at 0,300 size 320x200, file ${fileId}`);
  });

  it("refuses an image the file does not hold, or any image where none can be stored", () => {
    const add = [{ op: "add", elements: [{ type: "image", fileId, x: 0, y: 0, width: 100, height: 100 }] }];
    expect(failure(flow(), add)).toBe("Op 1: images cannot be placed on this board from here.");
    const elsewhere = applyBoardOps(flow(), add, seededIdentity(11), { images: {} });
    expect(elsewhere.ok ? "" : elsewhere.error).toBe(`Op 1: this file has no stored image ${fileId}.`);
    const vector = applyBoardOps(flow(), add, seededIdentity(11), { images: { [fileId]: "image/svg+xml" } });
    expect(vector.ok).toBe(false);
    expect(failure(flow(), [{ op: "add", elements: [{ type: "image", fileId, x: 0, y: 0 }] }])).toContain(
      "An image needs fileId, width and height",
    );
    expect(boardFromModelInput({ elements: [{ type: "image", fileId, width: 10, height: 10 }] }).ok).toBe(false);
  });
});
