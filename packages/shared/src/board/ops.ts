import { z } from "zod";
import { buildBoard } from "./build.ts";
import {
  BoardIdAllocator,
  boardColorNames,
  boardFontNames,
  boardHexColor,
  boardIdentity,
  boardPalette,
  boardSloppiness,
  boardSloppinessNames,
  boardStrokeWidthNames,
  boardStrokeWidths,
  isSticky,
  makeText,
  randomBoardId,
  randomInteger,
  touch,
  type BoardColorName,
  type BoardIdentity,
} from "./elements.ts";
import {
  boundTextMaxWidth,
  boundTextPadding,
  centerOf,
  elementBounds,
  labelAnchor,
  routeLinear,
  toAbsolutePoints,
  toRelativePoints,
  unionBounds,
  type Box,
  type BoxShape,
  type Point,
} from "./geometry.ts";
import { boardLayerMoves, layerIndexChanges, reorderLayers } from "./layers.ts";
import { clusterPadding } from "./layout.ts";
import { BoardDirection, BoardElementInput, checkDraftReferences, draftFromModelInput } from "./model-input.ts";
import { boardElementKind } from "./model-view.ts";
import { maxMermaidLength } from "./mermaid.ts";
import {
  BoardScene,
  boardArrowheads,
  boardFontFamily,
  boardRoundness,
  boundTextOf,
  isLinearElement,
  isShapeElement,
  isStoredBoardImageMime,
  safeBoardLink,
  type BoardArrowElement,
  type BoardElement,
  type BoardFrameElement,
  type BoardScene as BoardSceneValue,
  type BoardTextElement,
} from "./scene.ts";
import { measureText, wrapText } from "./text.ts";

const elementId = z.string().trim().min(1).max(100);
const elementIds = z.array(elementId).min(1).max(1000);
const coordinate = z.number().min(-1_000_000).max(1_000_000);
const extent = z.number().min(4).max(20_000);
const duplicateOffset = 10;
const layerVersionLead = 2;

const BoardColorValue = z
  .union([z.enum(boardColorNames), z.string().regex(boardHexColor)])
  .describe("A color name or a hex color such as #1971c2.");
const arrowheadChoices = [...boardArrowheads, "none"] as const;
const Arrowhead = z.enum(arrowheadChoices);

const AddOp = z
  .object({
    op: z.literal("add"),
    elements: z.array(BoardElementInput).min(1).max(500).optional(),
    mermaid: z.string().min(1).max(maxMermaidLength).optional(),
    direction: BoardDirection.optional(),
    at: z
      .object({ x: coordinate, y: coordinate })
      .optional()
      .describe("Top-left corner for elements without a position. Defaults to the free space right of the drawing."),
  })
  .refine((op) => (op.elements === undefined) !== (op.mermaid === undefined), {
    message: "add takes either elements or mermaid.",
  });

const UpdateOp = z.object({
  op: z.literal("update"),
  id: elementId,
  text: z.string().max(5000).optional(),
  color: z
    .enum(boardColorNames)
    .optional()
    .describe("The fill of a box or sticky, or the color of text, a line, an arrow or a drawing."),
  stroke: BoardColorValue.optional().describe(
    "The outline of a box or sticky and the text inside it, or the color of text, a line, an arrow or a drawing.",
  ),
  background: z
    .union([BoardColorValue, z.literal("transparent")])
    .optional()
    .describe("The fill color of a box, sticky, line or drawing."),
  fill: z
    .enum(["solid", "hachure", "cross-hatch", "none"])
    .optional()
    .describe("How the background is painted. none leaves the element empty."),
  strokeWidth: z.enum(boardStrokeWidthNames).optional(),
  style: z.enum(["solid", "dashed", "dotted"]).optional(),
  sloppiness: z
    .enum(boardSloppinessNames)
    .optional()
    .describe("architect draws clean lines, artist slightly rough ones, cartoonist rougher ones."),
  edges: z
    .enum(["sharp", "round"])
    .optional()
    .describe("The corners of a rectangle or diamond. round on an arrow or line curves it through its points."),
  opacity: z.number().int().min(0).max(100).optional(),
  rotation: z.number().min(-360).max(360).optional().describe("Degrees clockwise. 0 sets the element straight."),
  fontSize: z.number().min(4).max(400).optional().describe("In pixels. The editor offers 16, 20, 28 and 36."),
  font: z.enum(boardFontNames).optional(),
  textAlign: z.enum(["left", "center", "right"]).optional(),
  verticalAlign: z.enum(["top", "middle", "bottom"]).optional().describe("For text inside a box."),
  startArrowhead: Arrowhead.optional(),
  endArrowhead: Arrowhead.optional(),
  link: z
    .string()
    .trim()
    .max(4000)
    .nullable()
    .optional()
    .describe("An http, https or mailto address the element opens. null removes it."),
  locked: z.boolean().optional().describe("A locked element cannot be selected or moved on the board."),
  frame: elementId.nullable().optional().describe("The frame the element now sits in. null takes it out of its frame."),
  x: coordinate.optional(),
  y: coordinate.optional(),
  width: extent.optional(),
  height: extent.optional(),
  from: elementId.optional().describe("For arrows: the element the arrow now starts at."),
  to: elementId.optional().describe("For arrows: the element the arrow now ends at."),
});

const MoveOp = z.object({
  op: z.literal("move"),
  ids: elementIds,
  dx: coordinate,
  dy: coordinate,
});

const DeleteOp = z.object({ op: z.literal("delete"), ids: elementIds });
const GroupOp = z.object({ op: z.literal("group"), ids: z.array(elementId).min(2).max(1000) });
const UngroupOp = z.object({ op: z.literal("ungroup"), ids: elementIds });

const OrderOp = z.object({
  op: z.literal("order"),
  ids: elementIds,
  to: z
    .enum(boardLayerMoves)
    .describe(
      "front and back go past everything, forward and backward past the next element. An element in a frame stays among the frame's elements.",
    ),
});

const DuplicateOp = z.object({
  op: z.literal("duplicate"),
  ids: elementIds,
  dx: coordinate.optional().describe(`Defaults to ${duplicateOffset}.`),
  dy: coordinate.optional().describe(`Defaults to ${duplicateOffset}.`),
});

const AlignOp = z.object({
  op: z.literal("align"),
  ids: z.array(elementId).min(2).max(1000),
  to: z.enum(["left", "center", "right", "top", "middle", "bottom"]),
});

const DistributeOp = z.object({
  op: z.literal("distribute"),
  ids: z.array(elementId).min(3).max(1000),
  axis: z.enum(["horizontal", "vertical"]),
});

const FlipOp = z.object({ op: z.literal("flip"), ids: elementIds, axis: z.enum(["horizontal", "vertical"]) });

const CanvasOp = z
  .object({
    op: z.literal("canvas"),
    background: BoardColorValue.optional().describe("The color behind the whole board."),
    grid: z.boolean().optional(),
  })
  .refine((op) => op.background !== undefined || op.grid !== undefined, {
    message: "canvas takes background or grid.",
  });

export const BoardOp = z.discriminatedUnion("op", [
  AddOp,
  UpdateOp,
  MoveOp,
  DeleteOp,
  GroupOp,
  UngroupOp,
  OrderOp,
  DuplicateOp,
  AlignOp,
  DistributeOp,
  FlipOp,
  CanvasOp,
]);
export type BoardOp = z.infer<typeof BoardOp>;
export const BoardOps = z.array(BoardOp).min(1).max(100);

export type BoardOpsResult =
  | {
      ok: true;
      scene: BoardSceneValue;
      ids: Record<string, string>;
      copies: Record<string, string>;
      changed: string[];
      canvasChanged: boolean;
    }
  | { ok: false; error: string };

export function boardEditSummary(result: Extract<BoardOpsResult, { ok: true }>): string {
  const created = Object.entries(result.ids);
  const renamed = created.filter(([key, id]) => key !== id).map(([key, id]) => `${key} is ${id}`);
  const copies = Object.entries(result.copies).map(([source, copy]) => `${source} to ${copy}`);
  const count = result.changed.length;
  const parts = [`${count} element${count === 1 ? "" : "s"} changed.`];
  if (created.length) parts.push(`New ids: ${created.map(([, id]) => id).join(", ")}.`);
  if (renamed.length) parts.push(`Taken ids were replaced: ${renamed.join(", ")}.`);
  if (copies.length) parts.push(`Copied ${copies.join(", ")}.`);
  if (result.canvasChanged) parts.push("The canvas changed.");
  return parts.join(" ");
}

class OpError extends Error {}

export type BoardOpsOptions = { images?: Readonly<Record<string, string>> };

type Board = {
  images: Readonly<Record<string, string>> | null;
  scene: BoardSceneValue;
  index: Map<string, BoardElement>;
  identity: BoardIdentity;
  changed: Set<string>;
  created: Map<string, string>;
  copies: Map<string, string>;
  layered: Set<string>;
  versions: Map<string, number>;
  canvasChanged: boolean;
};

function live(board: Board): BoardElement[] {
  return board.scene.elements.filter((element) => !element.isDeleted);
}

function mark(board: Board, element: BoardElement): void {
  if (!board.changed.has(element.id)) touch(element, board.identity);
  board.changed.add(element.id);
}

function find(board: Board, id: string, step: number): BoardElement {
  const element = board.index.get(board.created.get(id) ?? id);
  if (!element || element.isDeleted) throw new OpError(`Op ${step}: there is no element ${id} on the board.`);
  return element;
}

function owner(board: Board, element: BoardElement): BoardElement {
  if (element.type === "text" && element.containerId) {
    const container = board.index.get(element.containerId);
    if (container && !container.isDeleted) return container;
  }
  return element;
}

function bindableBox(element: BoardElement | undefined): BoxShape | null {
  if (!element || element.isDeleted || isLinearElement(element) || element.type === "freedraw") return null;
  return { ...elementBounds(element), type: element.type };
}

function placeLabel(board: Board, container: BoardElement): void {
  const label = boundTextOf(board.scene.elements, container.id);
  if (!label) return;
  const fontSize = label.fontSize;
  const original = label.originalText || label.text;
  if (container.type === "arrow") {
    const text = wrapText(original, 220, fontSize);
    const size = measureText(text, fontSize);
    const anchor = labelAnchor(toAbsolutePoints(container));
    Object.assign(label, {
      text,
      ...size,
      x: Math.round(anchor.x - size.width / 2),
      y: Math.round(anchor.y - size.height / 2),
    });
  } else {
    const maxWidth = Math.max(20, boundTextMaxWidth(container, fontSize));
    const text = wrapText(original, maxWidth, fontSize);
    const size = measureText(text, fontSize);
    const needed = heightForText(container.type, size.height);
    if (needed > container.height) {
      container.height = needed;
      mark(board, container);
      rerouteAround(board, new Set([container.id]));
      growFramesOf(board, [container]);
    }
    const box = elementBounds(container);
    const inset = labelInset(container);
    const center = centerOf(box);
    const x =
      label.textAlign === "left"
        ? box.x + inset.x
        : label.textAlign === "right"
          ? box.x + box.width - inset.x - size.width
          : center.x - size.width / 2;
    const y =
      label.verticalAlign === "top"
        ? box.y + inset.y
        : label.verticalAlign === "bottom"
          ? box.y + box.height - inset.y - size.height
          : center.y - size.height / 2;
    Object.assign(label, { text, ...size, x: Math.round(x), y: Math.round(y) });
  }
  mark(board, label);
}

function labelInset(container: BoardElement): Point {
  const box = elementBounds(container);
  if (container.type === "ellipse") {
    return {
      x: (box.width / 2) * (1 - Math.SQRT1_2) + boundTextPadding,
      y: (box.height / 2) * (1 - Math.SQRT1_2) + boundTextPadding,
    };
  }
  if (container.type === "diamond")
    return { x: box.width / 4 + boundTextPadding, y: box.height / 4 + boundTextPadding };
  return { x: boundTextPadding + 8, y: boundTextPadding + 4 };
}

function refitText(board: Board, element: BoardTextElement, keepAnchor: boolean): void {
  const source = element.originalText || element.text;
  if (element.autoResize) {
    const size = measureText(source, element.fontSize);
    const spare = element.width - size.width;
    const shift = !keepAnchor
      ? 0
      : element.textAlign === "center"
        ? spare / 2
        : element.textAlign === "right"
          ? spare
          : 0;
    Object.assign(element, { text: source, ...size, x: Math.round(element.x + shift) });
  } else {
    const text = wrapText(source, element.width, element.fontSize);
    Object.assign(element, { text, height: measureText(text, element.fontSize).height });
  }
  mark(board, element);
}

function heightForText(type: BoardElement["type"], textHeight: number): number {
  if (type === "ellipse") return Math.ceil((textHeight + 24) * 1.45);
  if (type === "diamond") return Math.ceil(2 * (textHeight + 12) + 20);
  return Math.ceil(textHeight + 36);
}

function reroute(board: Board, arrow: BoardArrowElement): void {
  const points = toAbsolutePoints(arrow);
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return;
  const start = bindableBox(arrow.startBinding ? board.index.get(arrow.startBinding.elementId) : undefined);
  const end = bindableBox(arrow.endBinding ? board.index.get(arrow.endBinding.elementId) : undefined);
  const routed = routeLinear({ start, end, waypoints: points.slice(1, -1), startPoint: first, endPoint: last });
  const relative = toRelativePoints(routed);
  const xs = relative.points.map((point) => point[0]);
  const ys = relative.points.map((point) => point[1]);
  Object.assign(arrow, {
    ...relative,
    width: Math.max(...xs) - Math.min(...xs),
    height: Math.max(...ys) - Math.min(...ys),
  });
  mark(board, arrow);
  placeLabel(board, arrow);
}

function rerouteAround(board: Board, ids: Set<string>): void {
  for (const element of live(board)) {
    if (element.type !== "arrow") continue;
    const start = element.startBinding?.elementId;
    const end = element.endBinding?.elementId;
    if ((start && ids.has(start)) || (end && ids.has(end))) reroute(board, element);
  }
}

function frameChildren(board: Board, frameId: string): BoardElement[] {
  return live(board).filter((element) => element.frameId === frameId);
}

function growFrame(board: Board, frame: BoardFrameElement): void {
  const children = frameChildren(board, frame.id);
  const bounds = unionBounds([
    elementBounds(frame),
    ...children.map((child) => {
      const box = elementBounds(child);
      return {
        x: box.x - clusterPadding,
        y: box.y - clusterPadding,
        width: box.width + clusterPadding * 2,
        height: box.height + clusterPadding * 2,
      };
    }),
  ]);
  if (!bounds) return;
  if (bounds.x === frame.x && bounds.y === frame.y && bounds.width === frame.width && bounds.height === frame.height)
    return;
  Object.assign(frame, bounds);
  mark(board, frame);
}

function growFramesOf(board: Board, elements: readonly BoardElement[]): void {
  const frames = new Set(elements.map((element) => element.frameId).filter((id): id is string => Boolean(id)));
  for (const id of frames) {
    const frame = board.index.get(id);
    if (frame?.type === "frame") growFrame(board, frame);
  }
}

function shift(board: Board, element: BoardElement, dx: number, dy: number): void {
  element.x += dx;
  element.y += dy;
  mark(board, element);
}

function withAttached(board: Board, roots: readonly BoardElement[]): Set<string> {
  const collected = new Set<string>();
  const collect = (element: BoardElement) => {
    if (collected.has(element.id)) return;
    collected.add(element.id);
    const label = boundTextOf(board.scene.elements, element.id);
    if (label) collected.add(label.id);
    if (element.type === "frame") for (const child of frameChildren(board, element.id)) collect(child);
  };
  for (const root of roots) collect(owner(board, root));
  return collected;
}

function elementsOf(board: Board, ids: Iterable<string>): BoardElement[] {
  return [...ids].map((id) => board.index.get(id)).filter((element): element is BoardElement => Boolean(element));
}

function detachArrows(board: Board, moving: ReadonlySet<string>): void {
  for (const element of elementsOf(board, moving)) {
    if (element.type !== "arrow") continue;
    for (const side of ["startBinding", "endBinding"] as const) {
      const binding = element[side];
      if (binding && !moving.has(binding.elementId)) {
        unbind(board, element, binding.elementId);
        element[side] = null;
      }
    }
  }
}

function moveElements(board: Board, roots: readonly BoardElement[], dx: number, dy: number): void {
  const moving = withAttached(board, roots);
  for (const element of elementsOf(board, moving)) shift(board, element, dx, dy);
  detachArrows(board, moving);
  rerouteAround(board, moving);
  growFramesOf(board, elementsOf(board, moving));
}

function unbind(board: Board, arrow: BoardArrowElement, targetId: string): void {
  const target = board.index.get(targetId);
  if (!target?.boundElements) return;
  const stillBound =
    [arrow.startBinding, arrow.endBinding].filter((binding) => binding?.elementId === targetId).length > 1;
  if (stillBound) return;
  target.boundElements = target.boundElements.filter((item) => item.id !== arrow.id);
  mark(board, target);
}

function bind(
  board: Board,
  arrow: BoardArrowElement,
  side: "startBinding" | "endBinding",
  targetId: string,
  step: number,
): void {
  const target = find(board, targetId, step);
  if (!bindableBox(target))
    throw new OpError(`Op ${step}: an arrow cannot point at ${boardElementKind(target)} ${targetId}.`);
  const previous = arrow[side];
  arrow[side] = { elementId: target.id, focus: 0, gap: 6 };
  if (previous && previous.elementId !== target.id) unbind(board, arrow, previous.elementId);
  const bound = target.boundElements ?? [];
  if (!bound.some((item) => item.id === arrow.id)) {
    target.boundElements = [...bound, { id: arrow.id, type: "arrow" }];
    mark(board, target);
  }
}

function setText(board: Board, element: BoardElement, text: string, step: number): void {
  if (element.type === "text") {
    Object.assign(element, { text, originalText: text });
    refitText(board, element, false);
    if (!text) element.isDeleted = true;
    return;
  }
  if (element.type === "frame") {
    element.name = text || null;
    mark(board, element);
    return;
  }
  if (!isShapeElement(element) && element.type !== "arrow") {
    throw new OpError(`Op ${step}: a ${boardElementKind(element)} cannot hold text.`);
  }
  const existing = boundTextOf(board.scene.elements, element.id);
  if (existing) {
    if (!text) {
      removeElements(board, new Set([existing.id]));
      return;
    }
    existing.originalText = text;
    placeLabel(board, element);
    return;
  }
  if (!text) return;
  const fontSize = element.type === "arrow" ? 16 : 20;
  const label: BoardTextElement = makeText(
    {
      id: new BoardIdAllocator(board.index.keys(), board.identity).claim(`${element.id}_text`),
      x: element.x,
      y: element.y,
      width: 0,
      height: 0,
      text,
      fontSize,
      textAlign: "center",
      verticalAlign: "middle",
      containerId: element.id,
      frameId: element.frameId,
      groupIds: [...element.groupIds],
    },
    board.identity,
  );
  board.scene.elements.splice(board.scene.elements.indexOf(element) + 1, 0, label);
  board.index.set(label.id, label);
  element.boundElements = [...(element.boundElements ?? []), { id: label.id, type: "text" }];
  board.changed.add(label.id);
  mark(board, element);
  placeLabel(board, element);
}

function setColor(board: Board, element: BoardElement, color: keyof typeof boardPalette, step: number): void {
  const palette = boardPalette[color];
  if (isSticky(element)) {
    Object.assign(element, { backgroundColor: palette.sticky, strokeColor: palette.stickyStroke });
  } else if (isShapeElement(element)) {
    element.backgroundColor = palette.fill;
  } else if (element.type === "text" || isLinearElement(element) || element.type === "freedraw") {
    element.strokeColor = palette.stroke;
  } else {
    throw new OpError(`Op ${step}: a ${boardElementKind(element)} has no color to change.`);
  }
  mark(board, element);
}

function removeElements(board: Board, ids: Set<string>): void {
  for (const id of [...ids]) {
    const label = boundTextOf(board.scene.elements, id);
    if (label) ids.add(label.id);
  }
  board.scene.elements = board.scene.elements.filter((element) => !ids.has(element.id));
  for (const id of ids) board.index.delete(id);
  for (const element of board.scene.elements) {
    let changed = false;
    if (element.boundElements?.some((item) => ids.has(item.id))) {
      element.boundElements = element.boundElements.filter((item) => !ids.has(item.id));
      changed = true;
    }
    if (element.frameId && ids.has(element.frameId)) {
      element.frameId = null;
      changed = true;
    }
    if (element.type === "arrow") {
      if (element.startBinding && ids.has(element.startBinding.elementId)) {
        element.startBinding = null;
        changed = true;
      }
      if (element.endBinding && ids.has(element.endBinding.elementId)) {
        element.endBinding = null;
        changed = true;
      }
    }
    if (changed) mark(board, element);
  }
  for (const id of ids) board.changed.delete(id);
}

function applyAdd(board: Board, op: z.infer<typeof AddOp>, step: number): void {
  const drafted = draftFromModelInput({
    ...(op.mermaid !== undefined ? { mermaid: op.mermaid } : {}),
    ...(op.elements !== undefined ? { elements: op.elements } : {}),
    ...(op.direction !== undefined ? { direction: op.direction } : {}),
  });
  if (!drafted.ok) throw new OpError(`Op ${step}: ${drafted.error}`);
  const draft = drafted.draft;
  const pictures = draft.nodes.flatMap((node) => (node.kind === "image" && node.fileId ? [node.fileId] : []));
  for (const fileId of pictures) {
    if (!board.images) throw new OpError(`Op ${step}: images cannot be placed on this board from here.`);
    const mimeType = Object.hasOwn(board.images, fileId) ? board.images[fileId] : undefined;
    if (!mimeType || !isStoredBoardImageMime(mimeType)) {
      throw new OpError(`Op ${step}: this file has no stored image ${fileId}.`);
    }
    if (!Object.hasOwn(board.scene.files, fileId)) {
      board.scene.files[fileId] = { id: fileId, mimeType, fileId, created: board.identity.now };
    }
  }
  const draftFrames = new Set(draft.clusters.map((cluster) => cluster.key));
  const targetFrames = new Map<string, string>();
  for (const node of [...draft.nodes, ...(draft.drawings ?? [])]) {
    if (!node.cluster || draftFrames.has(node.cluster)) continue;
    const frame = board.index.get(board.created.get(node.cluster) ?? node.cluster);
    if (frame?.type !== "frame" || frame.isDeleted) continue;
    targetFrames.set(node.key, frame.id);
    delete node.cluster;
  }
  const problem = checkDraftReferences(draft, (id) => {
    const element = board.index.get(id);
    return Boolean(element && !element.isDeleted);
  });
  if (problem) throw new OpError(`Op ${step}: ${problem}`);
  const content = unionBounds(live(board).map(elementBounds));
  const floating = draft.nodes.filter((node) => node.x === undefined);
  const soleFrame = new Set(floating.map((node) => targetFrames.get(node.key) ?? ""));
  let origin =
    op.at ?? (content ? { x: Math.round(content.x + content.width + 120), y: Math.round(content.y) } : { x: 0, y: 0 });
  if (!op.at && soleFrame.size === 1 && !soleFrame.has("")) {
    const frame = board.index.get([...soleFrame][0] as string) as BoardFrameElement;
    const children = unionBounds(frameChildren(board, frame.id).map(elementBounds));
    origin = {
      x: frame.x + clusterPadding,
      y: children ? children.y + children.height + 40 : frame.y + clusterPadding,
    };
  }
  const allocator = new BoardIdAllocator(board.index.keys(), board.identity);
  const built = buildBoard(draft, { identity: board.identity, allocator, existing: board.index, origin });
  for (const element of built.elements) {
    board.scene.elements.push(element);
    board.index.set(element.id, element);
    board.changed.add(element.id);
  }
  for (const id of built.touched) board.changed.add(id);
  for (const [key, frameId] of targetFrames) {
    const id = built.ids.get(key);
    const element = id ? board.index.get(id) : undefined;
    if (!element) continue;
    element.frameId = frameId;
    const label = boundTextOf(board.scene.elements, element.id);
    if (label) label.frameId = frameId;
  }
  growFramesOf(board, built.elements);
  for (const [key, id] of built.ids) board.created.set(key, id);
}

type UpdateValues = z.infer<typeof UpdateOp>;

function refuse(element: BoardElement, step: number, what: string): never {
  throw new OpError(`Op ${step}: a ${boardElementKind(element)} has no ${what}.`);
}

function canPaint(element: BoardElement): boolean {
  return isShapeElement(element) || element.type === "line" || element.type === "freedraw";
}

function canStroke(element: BoardElement): boolean {
  return isShapeElement(element) || isLinearElement(element) || element.type === "freedraw";
}

function paletteColor(value: string, element: BoardElement, role: "stroke" | "fill"): string {
  if (!Object.hasOwn(boardPalette, value)) return value.toLowerCase();
  const palette = boardPalette[value as BoardColorName];
  if (isSticky(element)) return role === "stroke" ? palette.stickyStroke : palette.sticky;
  return role === "stroke" ? palette.stroke : palette.fill;
}

function radians(degrees: number): number {
  const turn = Math.PI * 2;
  return ((((degrees * Math.PI) / 180) % turn) + turn) % turn;
}

function normalizedAngle(angle: number): number {
  const turn = Math.PI * 2;
  return ((angle % turn) + turn) % turn;
}

function applyPaint(board: Board, element: BoardElement, op: UpdateValues, step: number): void {
  const label = boundTextOf(board.scene.elements, element.id);
  if (op.stroke !== undefined) {
    if (element.type === "frame" || element.type === "image") refuse(element, step, "outline color");
    element.strokeColor = paletteColor(op.stroke, element, "stroke");
    mark(board, element);
    if (label && !isSticky(element)) {
      label.strokeColor = element.strokeColor;
      mark(board, label);
    }
  }
  if (op.background !== undefined) {
    if (!canPaint(element)) refuse(element, step, "background");
    element.backgroundColor =
      op.background === "transparent" ? "transparent" : paletteColor(op.background, element, "fill");
    mark(board, element);
  }
  if (op.fill !== undefined) {
    if (!canPaint(element)) refuse(element, step, "fill");
    if (op.fill === "none") element.backgroundColor = "transparent";
    else if (element.backgroundColor === "transparent") {
      throw new OpError(`Op ${step}: give ${element.id} a background color for a ${op.fill} fill.`);
    } else element.fillStyle = op.fill;
    mark(board, element);
  }
  if (op.strokeWidth !== undefined) {
    if (!canStroke(element)) refuse(element, step, "stroke width");
    element.strokeWidth = boardStrokeWidths[op.strokeWidth];
    mark(board, element);
  }
  if (op.style) {
    if (element.type === "text" || element.type === "frame" || element.type === "image")
      refuse(element, step, "line style");
    element.strokeStyle = op.style;
    mark(board, element);
  }
  if (op.sloppiness !== undefined) {
    if (!isShapeElement(element) && !isLinearElement(element)) refuse(element, step, "sloppiness");
    element.roughness = boardSloppiness[op.sloppiness];
    mark(board, element);
  }
  if (op.edges !== undefined) {
    const round = op.edges === "round";
    if (element.type === "rectangle") element.roundness = round ? { type: boardRoundness.adaptive } : null;
    else if (element.type === "diamond" || isLinearElement(element)) {
      element.roundness = round ? { type: boardRoundness.proportional } : null;
    } else refuse(element, step, "edges");
    mark(board, element);
  }
  if (op.opacity !== undefined) {
    if (element.type === "frame") refuse(element, step, "opacity");
    for (const member of [element, label]) {
      if (!member) continue;
      member.opacity = op.opacity;
      mark(board, member);
    }
  }
  if (op.rotation !== undefined) {
    if (element.type === "frame") refuse(element, step, "rotation");
    if (element.type === "arrow" && (element.startBinding || element.endBinding)) {
      throw new OpError(`Op ${step}: the arrow ${element.id} follows the elements it connects and cannot be turned.`);
    }
    element.angle = radians(op.rotation);
    mark(board, element);
    if (label && element.type !== "arrow") {
      label.angle = element.angle;
      mark(board, label);
    }
    rerouteAround(board, new Set([element.id]));
  }
}

function applyFont(board: Board, element: BoardElement, op: UpdateValues, step: number): void {
  if (
    op.fontSize === undefined &&
    op.font === undefined &&
    op.textAlign === undefined &&
    op.verticalAlign === undefined
  ) {
    return;
  }
  const target = element.type === "text" ? element : boundTextOf(board.scene.elements, element.id);
  if (!target) throw new OpError(`Op ${step}: ${element.id} has no text to format.`);
  if (op.verticalAlign !== undefined && !(target.containerId && isShapeElement(element))) {
    throw new OpError(`Op ${step}: only text inside a box takes verticalAlign.`);
  }
  if (op.fontSize !== undefined) target.fontSize = op.fontSize;
  if (op.font !== undefined) target.fontFamily = boardFontFamily[op.font];
  if (op.textAlign !== undefined) target.textAlign = op.textAlign;
  if (op.verticalAlign !== undefined) target.verticalAlign = op.verticalAlign;
  mark(board, target);
  if (target.containerId) placeLabel(board, element);
  else refitText(board, target, true);
}

function applyArrowheads(board: Board, element: BoardElement, op: UpdateValues, step: number): void {
  if (op.startArrowhead === undefined && op.endArrowhead === undefined) return;
  if (element.type !== "arrow") throw new OpError(`Op ${step}: only arrows take arrowheads.`);
  if (op.startArrowhead !== undefined) element.startArrowhead = op.startArrowhead === "none" ? null : op.startArrowhead;
  if (op.endArrowhead !== undefined) element.endArrowhead = op.endArrowhead === "none" ? null : op.endArrowhead;
  mark(board, element);
}

function applyLinkAndLock(board: Board, element: BoardElement, op: UpdateValues, step: number): void {
  if (op.link !== undefined) {
    const link = op.link ? safeBoardLink(op.link) : null;
    if (op.link && !link) throw new OpError(`Op ${step}: a link must be an http, https or mailto address.`);
    element.link = link;
    mark(board, element);
  }
  if (op.locked !== undefined) {
    for (const member of [element, boundTextOf(board.scene.elements, element.id)]) {
      if (!member) continue;
      member.locked = op.locked;
      mark(board, member);
    }
  }
}

function setFrame(board: Board, element: BoardElement, frameId: string | null, step: number, placed: boolean): void {
  if (element.type === "frame") throw new OpError(`Op ${step}: a frame cannot sit in another frame.`);
  const label = boundTextOf(board.scene.elements, element.id);
  const members: BoardElement[] = label ? [element, label] : [element];
  if (frameId === null) {
    for (const member of members) {
      if (!member.frameId) continue;
      member.frameId = null;
      mark(board, member);
    }
    return;
  }
  const frame = find(board, frameId, step);
  if (frame.type !== "frame") throw new OpError(`Op ${step}: ${frame.id} is not a frame.`);
  if (element.frameId === frame.id) return;
  const children = unionBounds(frameChildren(board, frame.id).map(elementBounds));
  for (const member of members) {
    member.frameId = frame.id;
    mark(board, member);
  }
  const box = elementBounds(element);
  const inside =
    box.x >= frame.x &&
    box.y >= frame.y &&
    box.x + box.width <= frame.x + frame.width &&
    box.y + box.height <= frame.y + frame.height;
  if (!inside && !placed) {
    const target = {
      x: frame.x + clusterPadding,
      y: children ? children.y + children.height + 40 : frame.y + clusterPadding,
    };
    moveElements(board, [element], target.x - box.x, target.y - box.y);
  }
  growFrame(board, frame);
}

function applyUpdate(board: Board, op: UpdateValues, step: number): void {
  const element = owner(board, find(board, op.id, step));
  if (op.text !== undefined) setText(board, element, op.text, step);
  if (op.color) setColor(board, element, op.color, step);
  applyPaint(board, element, op, step);
  applyFont(board, element, op, step);
  applyArrowheads(board, element, op, step);
  applyLinkAndLock(board, element, op, step);
  if (op.frame !== undefined) setFrame(board, element, op.frame, step, op.x !== undefined || op.y !== undefined);
  if (op.from || op.to) {
    if (element.type !== "arrow") throw new OpError(`Op ${step}: only arrows take from and to.`);
    if (op.from) bind(board, element, "startBinding", op.from, step);
    if (op.to) bind(board, element, "endBinding", op.to, step);
    reroute(board, element);
  }
  if (op.width !== undefined || op.height !== undefined) {
    if (isLinearElement(element) || element.type === "freedraw") {
      throw new OpError(`Op ${step}: resize a ${boardElementKind(element)} by moving it or the elements it connects.`);
    }
    if (op.width !== undefined) element.width = op.width;
    if (op.height !== undefined) element.height = op.height;
    if (element.type === "text" && op.width !== undefined) {
      element.autoResize = false;
      refitText(board, element, false);
    }
    mark(board, element);
    placeLabel(board, element);
    rerouteAround(board, new Set([element.id]));
    growFramesOf(board, [element]);
  }
  if (op.x !== undefined || op.y !== undefined) {
    const box: Box = elementBounds(element);
    moveElements(board, [element], (op.x ?? box.x) - box.x, (op.y ?? box.y) - box.y);
  }
}

function applyOrder(board: Board, op: z.infer<typeof OrderOp>, step: number): void {
  const moving = withAttached(
    board,
    op.ids.map((id) => find(board, id, step)),
  );
  const before = board.scene.elements;
  const after = reorderLayers(before, moving, op.to);
  if (after.every((element, position) => element === before[position])) return;
  board.scene.elements = after;
  for (const element of elementsOf(board, moving)) {
    board.layered.add(element.id);
    mark(board, element);
  }
}

function settleLayers(board: Board): void {
  for (const change of layerIndexChanges(board.scene.elements, board.layered)) {
    const element = board.index.get(change.id);
    if (!element) continue;
    const before = board.versions.get(element.id) ?? element.version;
    element.index = change.index;
    if (!board.changed.has(element.id)) touch(element, board.identity);
    element.version = Math.max(element.version, before + layerVersionLead);
  }
}

function copyElement(
  board: Board,
  element: BoardElement,
  copyIds: ReadonlyMap<string, string>,
  groupIds: Map<string, string>,
  offset: Point,
): BoardElement {
  const copy = structuredClone(element);
  const remapGroup = (id: string) => {
    const known = groupIds.get(id);
    if (known) return known;
    const fresh = randomBoardId(board.identity);
    groupIds.set(id, fresh);
    return fresh;
  };
  const bound = (element.boundElements ?? []).flatMap((item) => {
    const id = copyIds.get(item.id);
    return id ? [{ ...item, id }] : [];
  });
  Object.assign(copy, {
    id: copyIds.get(element.id) as string,
    x: element.x + offset.x,
    y: element.y + offset.y,
    seed: randomInteger(board.identity),
    version: 1,
    versionNonce: randomInteger(board.identity),
    updated: board.identity.now,
    index: null,
    groupIds: element.groupIds.map(remapGroup),
    frameId: element.frameId ? (copyIds.get(element.frameId) ?? element.frameId) : null,
    boundElements: bound.length ? bound : null,
  });
  if (copy.type === "text" && copy.containerId) copy.containerId = copyIds.get(copy.containerId) ?? null;
  if (copy.type === "arrow") {
    for (const side of ["startBinding", "endBinding"] as const) {
      const binding = copy[side];
      const target = binding ? copyIds.get(binding.elementId) : undefined;
      copy[side] = binding && target ? { ...binding, elementId: target } : null;
    }
  }
  return copy;
}

function applyDuplicate(board: Board, op: z.infer<typeof DuplicateOp>, step: number): void {
  const roots = [...new Set(op.ids.map((id) => owner(board, find(board, id, step))))];
  const sources = withAttached(board, roots);
  const allocator = new BoardIdAllocator(board.index.keys(), board.identity);
  const copyIds = new Map<string, string>();
  for (const element of board.scene.elements) {
    if (sources.has(element.id)) copyIds.set(element.id, allocator.claim(`${element.id}_copy`));
  }
  const offset = { x: op.dx ?? duplicateOffset, y: op.dy ?? duplicateOffset };
  const groupIds = new Map<string, string>();
  const copies: BoardElement[] = [];
  const next: BoardElement[] = [];
  let run: BoardElement[] = [];
  board.scene.elements.forEach((element, position) => {
    next.push(element);
    if (!sources.has(element.id)) return;
    run.push(copyElement(board, element, copyIds, groupIds, offset));
    const following = board.scene.elements[position + 1];
    if (following && sources.has(following.id)) return;
    next.push(...run);
    copies.push(...run);
    run = [];
  });
  board.scene.elements = next;
  for (const copy of copies) {
    board.index.set(copy.id, copy);
    board.changed.add(copy.id);
  }
  for (const copy of copies) {
    if (copy.type === "arrow" && (copy.startBinding || copy.endBinding)) reroute(board, copy);
  }
  growFramesOf(board, copies);
  for (const root of roots) {
    const id = copyIds.get(root.id);
    if (id) board.copies.set(root.id, id);
  }
}

function arrangeUnits(board: Board, ids: readonly string[], step: number, action: string): BoardElement[][] {
  const owners = [...new Set(ids.map((id) => owner(board, find(board, id, step))))];
  if (owners.some((element) => element.type === "frame")) {
    throw new OpError(`Op ${step}: frames cannot be ${action}; name the elements inside them instead.`);
  }
  const units = new Map<string, BoardElement[]>();
  for (const element of owners) {
    const outer = element.groupIds.at(-1);
    const key = outer ? `group:${outer}` : `element:${element.id}`;
    units.set(key, [...(units.get(key) ?? []), element]);
  }
  return [...units.values()];
}

function shiftUnit(board: Board, unit: readonly BoardElement[], dx: number, dy: number): void {
  if (dx !== 0 || dy !== 0) moveElements(board, unit, dx, dy);
}

function applyAlign(board: Board, op: z.infer<typeof AlignOp>, step: number): void {
  const units = arrangeUnits(board, op.ids, step, "aligned");
  const selection = unionBounds(units.flat().map(elementBounds));
  if (!selection) return;
  for (const unit of units) {
    const box = unionBounds(unit.map(elementBounds));
    if (!box) continue;
    const dx =
      op.to === "left"
        ? selection.x - box.x
        : op.to === "right"
          ? selection.x + selection.width - (box.x + box.width)
          : op.to === "center"
            ? centerOf(selection).x - centerOf(box).x
            : 0;
    const dy =
      op.to === "top"
        ? selection.y - box.y
        : op.to === "bottom"
          ? selection.y + selection.height - (box.y + box.height)
          : op.to === "middle"
            ? centerOf(selection).y - centerOf(box).y
            : 0;
    shiftUnit(board, unit, dx, dy);
  }
}

function applyDistribute(board: Board, op: z.infer<typeof DistributeOp>, step: number): void {
  const horizontal = op.axis === "horizontal";
  const units = arrangeUnits(board, op.ids, step, "distributed").flatMap((unit) => {
    const box = unionBounds(unit.map(elementBounds));
    return box ? [{ unit, box }] : [];
  });
  if (units.length < 3) throw new OpError(`Op ${step}: distribute needs three or more elements or groups.`);
  const start = (box: Box) => (horizontal ? box.x : box.y);
  const size = (box: Box) => (horizontal ? box.width : box.height);
  const middle = (box: Box) => start(box) + size(box) / 2;
  const nudge = (unit: readonly BoardElement[], delta: number) =>
    shiftUnit(board, unit, horizontal ? delta : 0, horizontal ? 0 : delta);
  const bounds = unionBounds(units.map((item) => item.box)) as Box;
  units.sort((left, right) => middle(left.box) - middle(right.box));
  const occupied = units.reduce((total, item) => total + size(item.box), 0);
  const gap = (size(bounds) - occupied) / (units.length - 1);
  if (gap >= 0) {
    let position = start(bounds);
    for (const item of units) {
      nudge(item.unit, position - start(item.box));
      position += gap + size(item.box);
    }
    return;
  }
  const first = units.findIndex((item) => start(item.box) === start(bounds));
  const last = units.findIndex((item) => start(item.box) + size(item.box) === start(bounds) + size(bounds));
  const firstBox = units[first]?.box;
  const lastBox = units[last]?.box;
  if (!firstBox || !lastBox) return;
  const stride = (middle(lastBox) - middle(firstBox)) / (units.length - 1);
  let position = middle(firstBox);
  units.forEach((item, rank) => {
    if (rank === first || rank === last) return;
    position += stride;
    nudge(item.unit, position - middle(item.box));
  });
}

function applyFlip(board: Board, op: z.infer<typeof FlipOp>, step: number): void {
  const roots = [...new Set(op.ids.map((id) => owner(board, find(board, id, step))))];
  if (roots.some((element) => element.type === "frame")) throw new OpError(`Op ${step}: a frame cannot be flipped.`);
  const selection = unionBounds(roots.map(elementBounds));
  if (!selection) return;
  const center = centerOf(selection);
  const horizontal = op.axis === "horizontal";
  const mirror = (point: Point): Point =>
    horizontal ? { x: 2 * center.x - point.x, y: point.y } : { x: point.x, y: 2 * center.y - point.y };
  const moving = withAttached(board, roots);
  for (const element of elementsOf(board, moving)) {
    if (element.type === "text" && element.containerId) continue;
    if (isLinearElement(element) || element.type === "freedraw") {
      Object.assign(element, toRelativePoints(toAbsolutePoints(element).map(mirror)));
    } else {
      const box = elementBounds(element);
      if (horizontal) element.x = 2 * center.x - (box.x + box.width);
      else element.y = 2 * center.y - (box.y + box.height);
      element.angle = normalizedAngle(-element.angle);
    }
    mark(board, element);
  }
  detachArrows(board, moving);
  rerouteAround(board, moving);
  for (const element of elementsOf(board, moving)) {
    if (!(element.type === "text" && element.containerId)) placeLabel(board, element);
  }
  growFramesOf(board, elementsOf(board, moving));
}

function applyCanvas(board: Board, op: z.infer<typeof CanvasOp>): void {
  if (op.background !== undefined) {
    board.scene.appState.viewBackgroundColor = Object.hasOwn(boardPalette, op.background)
      ? boardPalette[op.background as BoardColorName].fill
      : op.background.toLowerCase();
  }
  if (op.grid !== undefined) board.scene.appState.gridModeEnabled = op.grid;
  board.canvasChanged = true;
}

function applyGroup(board: Board, op: z.infer<typeof GroupOp>, step: number): void {
  const elements = [...new Set(op.ids.map((id) => owner(board, find(board, id, step))))];
  if (elements.length < 2) throw new OpError(`Op ${step}: a group needs at least two elements.`);
  const groupId = randomBoardId(board.identity);
  for (const element of elements) {
    for (const member of [element, boundTextOf(board.scene.elements, element.id)]) {
      if (!member) continue;
      member.groupIds = [...member.groupIds, groupId];
      mark(board, member);
    }
  }
}

function applyUngroup(board: Board, op: z.infer<typeof UngroupOp>, step: number): void {
  const groups = new Set<string>();
  for (const id of op.ids) {
    const element = owner(board, find(board, id, step));
    const outer = element.groupIds.at(-1);
    if (outer) groups.add(outer);
  }
  if (groups.size === 0) throw new OpError(`Op ${step}: none of these elements is in a group.`);
  for (const element of live(board)) {
    if (!element.groupIds.some((id) => groups.has(id))) continue;
    element.groupIds = element.groupIds.filter((id) => !groups.has(id));
    mark(board, element);
  }
}

export function applyBoardOps(
  scene: BoardSceneValue,
  ops: unknown,
  identity: BoardIdentity = boardIdentity(),
  options: BoardOpsOptions = {},
): BoardOpsResult {
  const parsed = BoardOps.safeParse(ops);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues
        .slice(0, 5)
        .map((issue) => (issue.path.length ? `${issue.path.join(".")}: ${issue.message}` : issue.message))
        .join("; "),
    };
  }
  const copy = structuredClone(scene);
  const board: Board = {
    images: options.images ?? null,
    scene: copy,
    index: new Map(copy.elements.map((element) => [element.id, element])),
    identity,
    changed: new Set(),
    created: new Map(),
    copies: new Map(),
    layered: new Set(),
    versions: new Map(copy.elements.map((element) => [element.id, element.version])),
    canvasChanged: false,
  };
  try {
    parsed.data.forEach((op, position) => {
      const step = position + 1;
      switch (op.op) {
        case "add":
          applyAdd(board, op, step);
          break;
        case "update":
          applyUpdate(board, op, step);
          break;
        case "move":
          moveElements(
            board,
            op.ids.map((id) => find(board, id, step)),
            op.dx,
            op.dy,
          );
          break;
        case "delete":
          removeElements(board, new Set(op.ids.map((id) => find(board, id, step).id)));
          break;
        case "group":
          applyGroup(board, op, step);
          break;
        case "ungroup":
          applyUngroup(board, op, step);
          break;
        case "order":
          applyOrder(board, op, step);
          break;
        case "duplicate":
          applyDuplicate(board, op, step);
          break;
        case "align":
          applyAlign(board, op, step);
          break;
        case "distribute":
          applyDistribute(board, op, step);
          break;
        case "flip":
          applyFlip(board, op, step);
          break;
        case "canvas":
          applyCanvas(board, op);
          break;
      }
    });
    settleLayers(board);
  } catch (error) {
    if (error instanceof OpError) return { ok: false, error: error.message };
    throw error;
  }
  const checked = BoardScene.safeParse(board.scene);
  if (!checked.success) return { ok: false, error: "The change would leave the board invalid." };
  const live = (id: string) => board.index.has(id);
  return {
    ok: true,
    scene: checked.data,
    ids: Object.fromEntries([...board.created].filter(([, id]) => live(id))),
    copies: Object.fromEntries([...board.copies].filter(([, id]) => live(id))),
    changed: [...board.changed].filter(live),
    canvasChanged: board.canvasChanged,
  };
}
