import { z } from "zod";
import {
  buildBoard,
  type BoardDraft,
  type DraftCluster,
  type DraftDrawing,
  type DraftEdge,
  type DraftNode,
} from "./build.ts";
import { BoardIdAllocator, boardColorNames, boardIdentity, type BoardIdentity } from "./elements.ts";
import type { Point } from "./geometry.ts";
import { maxMermaidLength, mermaidToDraft } from "./mermaid.ts";
import { emptyBoardScene, storedBoardFileIdPattern, type BoardElement, type BoardScene } from "./scene.ts";

const position = z.number().min(-1_000_000).max(1_000_000);
const extent = z.number().min(4).max(20_000);

export const boardElementKinds = [
  "rectangle",
  "ellipse",
  "diamond",
  "sticky",
  "text",
  "frame",
  "arrow",
  "line",
  "drawing",
  "image",
] as const;

export const BoardElementInput = z
  .object({
    id: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(/^[A-Za-z0-9_-]+$/)
      .optional()
      .describe("Your own short key, such as kickoff, so arrows and later edits can point at this element."),
    type: z
      .enum(boardElementKinds)
      .describe(
        "rectangle, ellipse, diamond: boxes with text inside. sticky: a sticky note. text: free text. frame: a named area that holds other elements. arrow and line: connectors. drawing: a pen stroke through points. image: a picture already stored in the file, by its fileId.",
      ),
    text: z
      .string()
      .max(5000)
      .optional()
      .describe("The text inside the element, the label of an arrow or the name of a frame."),
    x: position.optional().describe("Left edge in pixels. Leave x and y out to let the board place the element."),
    y: position.optional().describe("Top edge in pixels, growing downward."),
    width: extent.optional(),
    height: extent.optional(),
    color: z.enum(boardColorNames).optional(),
    frame: z.string().trim().min(1).max(100).optional().describe("The id of the frame this element sits in."),
    from: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .optional()
      .describe("For arrow and line: the id of the element it starts at."),
    to: z.string().trim().min(1).max(100).optional().describe("For arrow and line: the id of the element it ends at."),
    points: z
      .array(z.array(position).length(2))
      .min(2)
      .max(200)
      .optional()
      .describe("For arrow and line without from and to, and for drawing: absolute [x, y] points."),
    style: z.enum(["solid", "dashed", "dotted"]).optional(),
    arrowheads: z.enum(["end", "both", "none"]).optional().describe("For arrow: where the heads go. Defaults to end."),
    fileId: z
      .string()
      .regex(storedBoardFileIdPattern)
      .optional()
      .describe("For image: the fileId drive_add_image gave. Give its width and height too."),
  })
  .superRefine((element, context) => {
    const connector = element.type === "arrow" || element.type === "line";
    const drawing = element.type === "drawing";
    if (connector && !element.points && !(element.from && element.to)) {
      context.addIssue({ code: "custom", message: "An arrow or line needs from and to, or points." });
    }
    if (drawing && (!element.points || element.from || element.to || element.x !== undefined || element.text)) {
      context.addIssue({ code: "custom", message: "A drawing takes only points, with no from, to, x, y or text." });
    }
    if (!connector && (element.from || element.to)) {
      context.addIssue({ code: "custom", message: "Only arrows and lines take from and to." });
    }
    if (element.type === "image" && (!element.fileId || element.width === undefined || element.height === undefined)) {
      context.addIssue({ code: "custom", message: "An image needs fileId, width and height." });
    }
    if (element.type === "image" && element.text) {
      context.addIssue({ code: "custom", message: "An image has no text." });
    }
    if (element.type !== "image" && element.fileId) {
      context.addIssue({ code: "custom", message: "Only images take fileId." });
    }
    if (!connector && !drawing && element.points) {
      context.addIssue({ code: "custom", message: "Only arrows, lines and drawings take points." });
    }
    if ((element.x === undefined) !== (element.y === undefined)) {
      context.addIssue({ code: "custom", message: "Send both x and y, or neither." });
    }
  });
export type BoardElementInput = z.infer<typeof BoardElementInput>;

export const BoardDirection = z
  .enum(["right", "down"])
  .describe("Which way the board lays out connected elements that have no position. Defaults to right.");

export const BoardModelInput = z
  .object({
    mermaid: z
      .string()
      .min(1)
      .max(maxMermaidLength)
      .optional()
      .describe("A Mermaid flowchart, stateDiagram or sequenceDiagram. The board draws it as editable shapes."),
    elements: z.array(BoardElementInput).min(1).max(500).optional().describe("Elements to draw."),
    direction: BoardDirection.optional(),
  })
  .refine((input) => (input.mermaid === undefined) !== (input.elements === undefined), {
    message: "Send either mermaid or elements, not both.",
  });
export type BoardModelInput = z.infer<typeof BoardModelInput>;

export function elementsToDraft(
  elements: readonly BoardElementInput[],
  direction: BoardModelInput["direction"],
): BoardDraft {
  const nodes: DraftNode[] = [];
  const edges: DraftEdge[] = [];
  const clusters: DraftCluster[] = [];
  const drawings: DraftDrawing[] = [];
  const keys = new Map<BoardElementInput, string>();
  elements.forEach((element, index) => keys.set(element, element.id ?? `${element.type}${index + 1}`));
  for (const element of elements) {
    const key = keys.get(element) as string;
    if (element.type === "frame") {
      clusters.push({
        key,
        title: element.text ?? "",
        render: "frame",
        ...(element.x !== undefined ? { x: element.x } : {}),
        ...(element.y !== undefined ? { y: element.y } : {}),
        ...(element.width !== undefined ? { width: element.width } : {}),
        ...(element.height !== undefined ? { height: element.height } : {}),
      });
      continue;
    }
    if (element.type === "drawing") {
      drawings.push({
        key,
        points: (element.points ?? []).map(([x = 0, y = 0]): Point => ({ x, y })),
        ...(element.color ? { color: element.color } : {}),
        ...(element.frame ? { cluster: element.frame } : {}),
      });
      continue;
    }
    if (element.type === "arrow" || element.type === "line") {
      const heads = element.arrowheads ?? (element.type === "arrow" ? "end" : "none");
      edges.push({
        key,
        kind: element.type,
        ...(element.from ? { from: element.from } : {}),
        ...(element.to ? { to: element.to } : {}),
        ...(element.points ? { points: element.points.map(([x = 0, y = 0]): Point => ({ x, y })) } : {}),
        ...(element.text ? { text: element.text } : {}),
        ...(element.style ? { style: element.style } : {}),
        ...(element.color ? { color: element.color } : {}),
        startArrowhead: heads === "both" ? "arrow" : null,
        endArrowhead: heads === "none" ? null : "arrow",
      });
      continue;
    }
    nodes.push({
      key,
      kind: element.type,
      text: element.text ?? "",
      ...(element.color ? { color: element.color } : {}),
      ...(element.style && element.style !== "solid" ? { dashed: true } : {}),
      ...(element.x !== undefined ? { x: element.x } : {}),
      ...(element.y !== undefined ? { y: element.y } : {}),
      ...(element.width !== undefined ? { width: element.width } : {}),
      ...(element.height !== undefined ? { height: element.height } : {}),
      ...(element.frame ? { cluster: element.frame } : {}),
      ...(element.fileId ? { fileId: element.fileId } : {}),
    });
  }
  return { direction: direction === "down" ? "TB" : "LR", nodes, edges, clusters, drawings };
}

export type BoardDraftResult = { ok: true; draft: BoardDraft } | { ok: false; error: string };

export function draftFromModelInput(input: BoardModelInput): BoardDraftResult {
  if (input.mermaid !== undefined) return mermaidToDraft(input.mermaid);
  return { ok: true, draft: elementsToDraft(input.elements ?? [], input.direction) };
}

export function checkDraftReferences(draft: BoardDraft, known: (id: string) => boolean): string | null {
  const keys = new Set([...draft.nodes.map((node) => node.key), ...draft.clusters.map((cluster) => cluster.key)]);
  const seen = new Set<string>();
  for (const key of [
    ...draft.nodes.map((node) => node.key),
    ...draft.clusters.map((cluster) => cluster.key),
    ...draft.edges.map((edge) => edge.key),
    ...(draft.drawings ?? []).map((drawing) => drawing.key),
  ]) {
    if (seen.has(key)) return `Two elements use the id ${key}. Give each one its own id.`;
    seen.add(key);
  }
  for (const edge of draft.edges) {
    for (const end of [edge.from, edge.to]) {
      if (end && !keys.has(end) && !known(end))
        return `The ${edge.kind} ${edge.key} points at ${end}, which is not on the board.`;
    }
  }
  for (const node of [...draft.nodes, ...(draft.drawings ?? [])]) {
    if (node.cluster && !draft.clusters.some((cluster) => cluster.key === node.cluster)) {
      return `The element ${node.key} sits in the frame ${node.cluster}, which is not in this request.`;
    }
  }
  return null;
}

export type BoardBuildResult =
  { ok: true; scene: BoardScene; ids: Record<string, string> } | { ok: false; error: string };

function describeInputIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 5)
    .map((issue) => (issue.path.length ? `${issue.path.join(".")}: ${issue.message}` : issue.message))
    .join("; ");
}

export function boardFromModelInput(input: unknown, identity: BoardIdentity = boardIdentity()): BoardBuildResult {
  const parsed = BoardModelInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: describeInputIssues(parsed.error) };
  if (parsed.data.elements?.some((element) => element.type === "image")) {
    return { ok: false, error: "A new board cannot hold images. Create it, then place stored images with an edit." };
  }
  const drafted = draftFromModelInput(parsed.data);
  if (!drafted.ok) return drafted;
  const problem = checkDraftReferences(drafted.draft, () => false);
  if (problem) return { ok: false, error: problem };
  const built = buildBoard(drafted.draft, {
    identity,
    allocator: new BoardIdAllocator([], identity),
    existing: new Map<string, BoardElement>(),
  });
  return { ok: true, scene: { ...emptyBoardScene(), elements: built.elements }, ids: Object.fromEntries(built.ids) };
}
