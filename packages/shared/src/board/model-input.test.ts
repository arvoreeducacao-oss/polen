import { describe, expect, it } from "vitest";
import { z } from "zod";
import { elementBounds } from "./geometry.ts";
import { BoardModelInput, boardFromModelInput } from "./model-input.ts";
import { BoardScene, type BoardArrowElement, type BoardElement, type BoardTextElement } from "./scene.ts";
import { contains, overlaps, seededIdentity } from "./test-support.ts";

function build(input: unknown) {
  const result = boardFromModelInput(input, seededIdentity());
  if (!result.ok) throw new Error(result.error);
  expect(BoardScene.safeParse(result.scene).success).toBe(true);
  return result.scene.elements;
}

function byId(elements: BoardElement[], id: string): BoardElement {
  const element = elements.find((item) => item.id === id);
  if (!element) throw new Error(`missing ${id}`);
  return element;
}

function labelOf(elements: BoardElement[], id: string): BoardTextElement | undefined {
  return elements.find((item): item is BoardTextElement => item.type === "text" && item.containerId === id);
}

function arrows(elements: BoardElement[]): BoardArrowElement[] {
  return elements.filter((item): item is BoardArrowElement => item.type === "arrow");
}

describe("board from shapes", () => {
  it("lays out a connected flow without overlaps and binds the arrows", () => {
    const elements = build({
      elements: [
        { id: "signed", type: "rectangle", text: "Contract signed" },
        { id: "kickoff", type: "rectangle", text: "Kickoff call" },
        { id: "clean", type: "diamond", text: "Data clean?" },
        { id: "training", type: "rectangle", text: "Training" },
        { id: "fix", type: "rectangle", text: "Fix with customer", color: "red" },
        { type: "arrow", from: "signed", to: "kickoff" },
        { type: "arrow", from: "kickoff", to: "clean" },
        { type: "arrow", from: "clean", to: "training", text: "yes" },
        { type: "arrow", from: "clean", to: "fix", text: "no" },
      ],
    });
    const shapes = ["signed", "kickoff", "clean", "training", "fix"].map((id) => elementBounds(byId(elements, id)));
    for (const [index, box] of shapes.entries()) {
      for (const other of shapes.slice(index + 1)) expect(overlaps(box, other)).toBe(false);
    }
    expect(shapes[1]!.x).toBeGreaterThan(shapes[0]!.x);
    expect(labelOf(elements, "clean")?.text).toBe("Data clean?");
    expect(byId(elements, "fix").backgroundColor).toBe("#fbe4df");
    const links = arrows(elements);
    expect(links).toHaveLength(4);
    const yes = links.find((arrow) => arrow.endBinding?.elementId === "training");
    expect(yes?.startBinding?.elementId).toBe("clean");
    expect(labelOf(elements, yes!.id)?.text).toBe("yes");
    expect(byId(elements, "training").boundElements).toContainEqual({ id: yes!.id, type: "arrow" });
    const diamond = elementBounds(byId(elements, "clean"));
    const reach =
      Math.abs(yes!.x - (diamond.x + diamond.width / 2)) / (diamond.width / 2) +
      Math.abs(yes!.y - (diamond.y + diamond.height / 2)) / (diamond.height / 2);
    expect(reach).toBeGreaterThan(1);
  });

  it("puts loose sticky notes on a grid", () => {
    const elements = build({
      elements: ["Price", "Onboarding", "Support", "Docs", "Mobile", "Reports"].map((text) => ({
        type: "sticky",
        text,
      })),
    });
    const notes = elements.filter((element) => element.type === "rectangle");
    expect(notes).toHaveLength(6);
    expect(notes.every((note) => note.customData?.moss === "sticky" && note.backgroundColor === "#fff1a8")).toBe(true);
    const boxes = notes.map(elementBounds);
    for (const [index, box] of boxes.entries()) {
      for (const other of boxes.slice(index + 1)) expect(overlaps(box, other)).toBe(false);
    }
    expect(new Set(boxes.map((box) => box.y)).size).toBe(2);
  });

  it("wraps frame members inside the frame", () => {
    const elements = build({
      elements: [
        { id: "ideas", type: "frame", text: "Ideas" },
        { id: "risks", type: "frame", text: "Risks" },
        { type: "sticky", text: "Self-serve import", frame: "ideas" },
        { type: "sticky", text: "Templates", frame: "ideas" },
        { type: "sticky", text: "Late customer data", frame: "risks" },
      ],
    });
    const ideas = elementBounds(byId(elements, "ideas"));
    const risks = elementBounds(byId(elements, "risks"));
    expect(overlaps(ideas, risks)).toBe(false);
    const members = elements.filter((element) => element.type === "rectangle");
    for (const member of members) {
      const frame = member.frameId === "ideas" ? ideas : risks;
      expect(contains(frame, elementBounds(member))).toBe(true);
    }
    expect(members.filter((member) => member.frameId === "ideas")).toHaveLength(2);
  });

  it("keeps the positions the model gives", () => {
    const elements = build({
      elements: [
        { id: "a", type: "ellipse", text: "Start", x: 100, y: 200, width: 140, height: 80 },
        { id: "note", type: "text", text: "Northwind onboarding", x: 100, y: 80 },
        {
          type: "line",
          points: [
            [0, 0],
            [300, 0],
          ],
          style: "dashed",
        },
      ],
    });
    expect(byId(elements, "a")).toMatchObject({ x: 100, y: 200, width: 140, height: 80, type: "ellipse" });
    expect(byId(elements, "note")).toMatchObject({ x: 100, y: 80, type: "text", text: "Northwind onboarding" });
    const line = elements.find((element) => element.type === "line");
    expect(line).toMatchObject({
      x: 0,
      y: 0,
      points: [
        [0, 0],
        [300, 0],
      ],
      strokeStyle: "dashed",
    });
  });

  it("explains what is wrong with the input", () => {
    const fail = (input: unknown) => {
      const result = boardFromModelInput(input, seededIdentity());
      return result.ok ? null : result.error;
    };
    expect(fail({ elements: [{ type: "arrow", from: "a", to: "b" }] })).toContain("not on the board");
    expect(
      fail({
        elements: [
          { id: "a", type: "rectangle" },
          { id: "a", type: "ellipse" },
        ],
      }),
    ).toContain("Two elements use the id a");
    expect(fail({ mermaid: "flowchart LR\n A --> B", elements: [{ type: "text", text: "x" }] })).toContain(
      "either mermaid or elements",
    );
    expect(fail({ elements: [{ type: "rectangle", x: 10 }] })).toContain("both x and y");
    expect(fail({ elements: [{ type: "arrow" }] })).toContain("needs from and to");
    const stroke = [
      [0, 0],
      [5, 5],
    ];
    expect(fail({ elements: [{ type: "rectangle", points: stroke }] })).toContain(
      "Only arrows, lines and drawings take points",
    );
    expect(fail({ elements: [{ type: "drawing", points: stroke, x: 0, y: 0 }] })).toContain(
      "A drawing takes only points",
    );
    expect(fail({ elements: [{ type: "drawing" }] })).toContain("A drawing takes only points");
  });

  it("draws a pen stroke through the points it is given", () => {
    const result = boardFromModelInput(
      {
        elements: [
          {
            id: "pen",
            type: "drawing",
            points: [
              [10, 20],
              [60, 40],
            ],
            color: "blue",
          },
        ],
      },
      seededIdentity(),
    );
    if (!result.ok) throw new Error(result.error);
    expect(result.scene.elements).toEqual([
      expect.objectContaining({
        id: "pen",
        type: "freedraw",
        x: 10,
        y: 20,
        width: 50,
        height: 20,
        strokeColor: "#1c5fa8",
        points: [
          [0, 0],
          [50, 20],
        ],
      }),
    ]);
  });

  it("gives the same board for the same input and seed", () => {
    const input = {
      elements: [
        { id: "a", type: "rectangle", text: "A" },
        { id: "b", type: "rectangle", text: "B" },
        { type: "arrow", from: "a", to: "b" },
      ],
    };
    expect(boardFromModelInput(input, seededIdentity(3))).toEqual(boardFromModelInput(input, seededIdentity(3)));
  });
});

describe("board from Mermaid", () => {
  it("draws a flowchart with shapes, labels and subgraphs", () => {
    const elements = build({
      mermaid: `flowchart LR
  A[Contract signed] --> B(Kickoff call) --> C{Data clean?}
  C -->|yes| D[Training] --> E((Go live))
  C -- no --> F[Fix with customer]
  F -.-> B
  style F fill:#fbe4df
  subgraph S1 [Onboarding]
    A
    B
  end`,
    });
    expect(byId(elements, "C").type).toBe("diamond");
    expect(byId(elements, "E").type).toBe("ellipse");
    expect(byId(elements, "F").backgroundColor).toBe("#fbe4df");
    expect(labelOf(elements, "B")?.text).toBe("Kickoff call");
    const links = arrows(elements);
    expect(links).toHaveLength(6);
    expect(links.find((arrow) => arrow.startBinding?.elementId === "F")?.strokeStyle).toBe("dashed");
    const yes = links.find((arrow) => arrow.endBinding?.elementId === "D");
    expect(labelOf(elements, yes!.id)?.text).toBe("yes");
    const group = elementBounds(byId(elements, "S1"));
    expect(byId(elements, "S1").strokeStyle).toBe("dashed");
    expect(labelOf(elements, "S1")?.text).toBe("Onboarding");
    expect(contains(group, elementBounds(byId(elements, "A")))).toBe(true);
    expect(contains(group, elementBounds(byId(elements, "B")))).toBe(true);
    expect(contains(group, elementBounds(byId(elements, "D")))).toBe(false);
  });

  it("draws a state diagram with start and end markers and composite states", () => {
    const elements = build({
      mermaid: `stateDiagram-v2
  [*] --> Draft
  Draft --> Review : submit
  state Review {
    [*] --> Legal
    Legal --> Finance : ok
  }
  Review --> Published
  Published --> [*]`,
    });
    const markers = elements.filter((element) => element.type === "ellipse" && element.backgroundColor === "#1e1e1e");
    expect(markers.length).toBeGreaterThanOrEqual(3);
    expect(labelOf(elements, "Review")?.text).toBe("Review");
    expect(contains(elementBounds(byId(elements, "Review")), elementBounds(byId(elements, "Legal")))).toBe(true);
    const submit = arrows(elements).find((arrow) => arrow.startBinding?.elementId === "Draft");
    expect(submit?.endBinding?.elementId).toBe("Review");
    expect(labelOf(elements, submit!.id)?.text).toBe("submit");
  });

  it("draws a sequence diagram with lifelines and messages in order", () => {
    const elements = build({
      mermaid: `sequenceDiagram
  participant A as Ana
  participant B as Billing API
  A->>B: Create invoice
  B-->>A: Invoice id
  Note over A,B: Retries after 30 s`,
    });
    expect(labelOf(elements, "A")?.text).toBe("Ana");
    const lifelines = elements.filter((element) => element.type === "line");
    expect(lifelines).toHaveLength(2);
    const messages = arrows(elements);
    expect(messages).toHaveLength(2);
    expect(messages[0]!.y).toBeLessThan(messages[1]!.y);
    expect(messages[1]!.strokeStyle).toBe("dashed");
    expect(elements.some((element) => element.customData?.moss === "sticky")).toBe(true);
  });

  it("says which diagram types it can draw", () => {
    const result = boardFromModelInput({ mermaid: 'pie title Pets\n "Dogs": 3' }, seededIdentity());
    expect(result.ok ? null : result.error).toContain("flowchart, stateDiagram and sequenceDiagram");
    const broken = boardFromModelInput({ mermaid: "flowchart LR\n A -->" }, seededIdentity());
    expect(broken.ok ? null : broken.error).toContain("does not parse");
  });
});

describe("board model input schema", () => {
  it("describes points without tuples, which some model providers refuse", () => {
    const schema = JSON.stringify(z.toJSONSchema(BoardModelInput, { io: "input" }));
    expect(schema).not.toContain("prefixItems");
    expect(boardFromModelInput({ elements: [{ type: "line", points: [[0, 0], [10]] }] }, seededIdentity()).ok).toBe(
      false,
    );
  });
});
