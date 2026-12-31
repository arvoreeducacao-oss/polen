import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { describe, expect, it } from "vitest";
import {
  drawDurationMs,
  drawFrame,
  drawPlan,
  drawnElement,
  newElementIds,
  outOfView,
  partialPath,
  cornerRadius,
} from "./draw-in.ts";

const element = (fields: Record<string, unknown>): ExcalidrawElement =>
  ({
    x: 0,
    y: 0,
    width: 200,
    height: 100,
    opacity: 100,
    isDeleted: false,
    backgroundColor: "#ffec99",
    ...fields,
  }) as unknown as ExcalidrawElement;

const signup = element({ id: "signup", type: "rectangle" });
const verify = element({ id: "verify", type: "ellipse" });
const label = element({ id: "label", type: "text", containerId: "signup", text: "Sign up" });
const link = element({
  id: "link",
  type: "arrow",
  points: [
    [0, 0],
    [100, 0],
    [100, 50],
  ],
  endArrowhead: "arrow",
  startBinding: { elementId: "signup" },
  endBinding: { elementId: "verify" },
});

describe("newElementIds", () => {
  it("finds what the new version added", () => {
    const old = element({ id: "old", type: "rectangle" });
    const gone = element({ id: "gone", type: "rectangle", isDeleted: true });
    expect([...newElementIds([old, gone], [old, signup, { ...gone, isDeleted: false } as ExcalidrawElement])]).toEqual([
      "signup",
      "gone",
    ]);
  });
});

describe("drawPlan", () => {
  it("draws the shapes first, then the connectors, and writes a label as its shape closes", () => {
    const plan = drawPlan([link, signup, label, verify], new Set(["link", "signup", "label", "verify"]));
    expect(plan.get("signup")?.start).toBe(0);
    expect(plan.get("verify")?.start).toBeGreaterThan(0);
    expect(plan.get("link")?.start).toBeGreaterThan(plan.get("verify")?.start ?? 0);
    expect(plan.get("label")?.start).toBeGreaterThan(0);
    expect(plan.get("label")?.start).toBeLessThan(drawDurationMs);
  });

  it("keeps a large drawing short", () => {
    const many = Array.from({ length: 60 }, (_, index) => element({ id: `n${index}`, type: "rectangle" }));
    const plan = drawPlan(many, new Set(many.map((item) => item.id)));
    const last = plan.get("n59");
    expect((last?.start ?? 0) + (last?.duration ?? 0)).toBeLessThanOrEqual(2600);
  });
});

describe("partialPath", () => {
  it("cuts a path at a share of its length", () => {
    const path = [
      [0, 0],
      [100, 0],
      [100, 100],
    ] as const;
    expect(partialPath(path, 0.25)).toEqual([
      [0, 0],
      [50, 0],
    ]);
    expect(partialPath(path, 0.75)).toEqual([
      [0, 0],
      [100, 0],
      [100, 50],
    ]);
    expect(partialPath(path, 1)).toEqual(path);
  });
});

describe("drawnElement", () => {
  it("traces a shape's outline before its fill shows", () => {
    const [trace, ...rest] = drawnElement(signup, 0.2);
    expect(trace).toMatchObject({ id: "signup:trace", type: "line", backgroundColor: "transparent" });
    expect(rest).toEqual([]);
    const closing = drawnElement(signup, 0.6);
    expect(closing.map((item) => item.id)).toEqual(["signup:trace", "signup"]);
    expect(closing[1]?.opacity).toBeLessThan(100);
    expect(drawnElement(signup, 1)).toEqual([signup]);
    expect(drawnElement(signup, 0)).toEqual([]);
  });

  it("grows a connector from its start and adds the arrowhead at the end", () => {
    const [growing] = drawnElement(link, 0.3);
    expect(growing).toMatchObject({ endArrowhead: null, startBinding: null, endBinding: null });
    expect((growing as unknown as { points: unknown[] }).points.length).toBeLessThan(3);
    expect(drawnElement(link, 1)).toEqual([link]);
  });

  it("fades in text", () => {
    expect(drawnElement(label, 0.5)[0]?.opacity).toBeGreaterThan(0);
    expect(drawnElement(label, 0.5)[0]?.opacity).toBeLessThan(100);
  });
});

describe("drawFrame", () => {
  it("leaves the other elements alone and says when every new one is drawn", () => {
    const old = element({ id: "old", type: "rectangle" });
    const plan = drawPlan([old, signup], new Set(["signup"]));
    const middle = drawFrame([old, signup], plan, drawDurationMs / 2);
    expect(middle.done).toBe(false);
    expect(middle.elements[0]).toBe(old);
    const end = drawFrame([old, signup], plan, drawDurationMs);
    expect(end).toEqual({ elements: [old, signup], done: true });
  });
});

describe("outOfView", () => {
  const viewport = { scrollX: 0, scrollY: 0, zoom: 1, width: 800, height: 600 };

  it("says when a new element falls outside what the person sees", () => {
    expect(outOfView(viewport, [signup])).toBe(false);
    expect(outOfView(viewport, [element({ id: "far", type: "rectangle", x: 900 })])).toBe(true);
    expect(outOfView({ ...viewport, zoom: 2 }, [element({ id: "wide", type: "rectangle", x: 300 })])).toBe(true);
    expect(outOfView(viewport, [{ ...link, x: 760 } as ExcalidrawElement])).toBe(true);
  });
});

describe("cornerRadius", () => {
  it("matches the board's rounded corners", () => {
    expect(cornerRadius(element({ id: "a", type: "rectangle", roundness: null }))).toBe(0);
    expect(cornerRadius(element({ id: "b", type: "rectangle", width: 80, height: 60, roundness: { type: 3 } }))).toBe(
      15,
    );
    expect(cornerRadius(element({ id: "c", type: "rectangle", width: 400, height: 200, roundness: { type: 3 } }))).toBe(
      32,
    );
    expect(cornerRadius(element({ id: "d", type: "rectangle", width: 400, height: 200, roundness: { type: 2 } }))).toBe(
      50,
    );
  });
});
