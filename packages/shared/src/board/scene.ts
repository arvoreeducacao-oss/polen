import { z } from "zod";

export const boardSceneType = "excalidraw";
export const boardSceneVersion = 2;
export const boardSceneSource = "polen";
export const boardSchemaVersion = 1;
export const maxBoardElements = 10_000;
export const maxBoardTextLength = 20_000;

export const boardFontFamily = { handwritten: 5, normal: 6, code: 8 } as const;
export const boardRoundness = { proportional: 2, adaptive: 3 } as const;
export const boardLineHeight = 1.25;
export const boardInk = "#1e1e1e";

const droppedElementTypes = new Set(["selection", "embeddable", "iframe", "magicframe"]);
const allowedLinkProtocols = new Set(["http:", "https:", "mailto:"]);
const boardImageMimeTypes = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/svg+xml"] as const;
export const storedBoardImageMimeTypes = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
export type StoredBoardImageMimeType = (typeof storedBoardImageMimeTypes)[number];
export const storedBoardFileIdPattern = /^file_[0-9a-z]{16}$/;

export function isStoredBoardImageMime(value: string): value is StoredBoardImageMimeType {
  return (storedBoardImageMimeTypes as readonly string[]).includes(value);
}

export function safeBoardLink(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  try {
    return allowedLinkProtocols.has(new URL(trimmed).protocol) ? trimmed : null;
  } catch {
    return null;
  }
}

const elementId = z.string().min(1).max(100);
const coordinate = z.number().min(-10_000_000).max(10_000_000);
const color = z.string().regex(/^[#a-zA-Z0-9(),.%\s-]{1,64}$/);
const point = z.tuple([coordinate, coordinate]);

const elementBase = {
  id: elementId,
  x: coordinate,
  y: coordinate,
  width: coordinate.default(0),
  height: coordinate.default(0),
  angle: z.number().min(-1000).max(1000).default(0),
  strokeColor: color.default(boardInk),
  backgroundColor: color.default("transparent"),
  fillStyle: z.enum(["hachure", "cross-hatch", "solid", "zigzag"]).default("solid"),
  strokeWidth: z.number().min(0).max(100).default(2),
  strokeStyle: z.enum(["solid", "dashed", "dotted"]).default("solid"),
  roundness: z
    .object({ type: z.number().int().min(1).max(3), value: z.number().optional() })
    .nullable()
    .default(null),
  roughness: z.number().min(0).max(10).default(1),
  opacity: z.number().min(0).max(100).default(100),
  seed: z.number().int().default(1),
  version: z.number().int().min(1).default(1),
  versionNonce: z.number().int().default(0),
  index: z.string().max(200).nullable().default(null),
  isDeleted: z.boolean().default(false),
  groupIds: z.array(elementId).max(50).default([]),
  frameId: elementId.nullable().default(null),
  boundElements: z
    .array(z.object({ id: elementId, type: z.enum(["arrow", "text"]) }))
    .max(5000)
    .nullable()
    .default(null),
  updated: z.number().default(0),
  link: z.string().max(4000).nullable().default(null).transform(safeBoardLink),
  locked: z.boolean().default(false),
  customData: z.record(z.string(), z.unknown()).optional(),
};

const binding = z
  .looseObject({
    elementId,
    focus: z.number().default(0),
    gap: z.number().default(0),
    fixedPoint: z.tuple([z.number(), z.number()]).nullable().optional(),
  })
  .nullable()
  .default(null);

export const boardArrowheads = [
  "arrow",
  "bar",
  "dot",
  "circle",
  "circle_outline",
  "triangle",
  "triangle_outline",
  "diamond",
  "diamond_outline",
  "crowfoot_one",
  "crowfoot_many",
  "crowfoot_one_or_many",
] as const;

const arrowhead = z.enum(boardArrowheads).nullable().default(null);

const linearFields = {
  points: z.array(point).max(20_000),
  lastCommittedPoint: point.nullable().default(null),
  startBinding: binding,
  endBinding: binding,
  startArrowhead: arrowhead,
  endArrowhead: arrowhead,
};

export const BoardRectangleElement = z.looseObject({ ...elementBase, type: z.literal("rectangle") });
export const BoardDiamondElement = z.looseObject({ ...elementBase, type: z.literal("diamond") });
export const BoardEllipseElement = z.looseObject({ ...elementBase, type: z.literal("ellipse") });

export const BoardTextElement = z.looseObject({
  ...elementBase,
  type: z.literal("text"),
  text: z.string().max(maxBoardTextLength),
  originalText: z.string().max(maxBoardTextLength).default(""),
  fontSize: z.number().min(1).max(1000).default(20),
  fontFamily: z.number().int().min(1).max(50).default(boardFontFamily.handwritten),
  textAlign: z.enum(["left", "center", "right"]).default("left"),
  verticalAlign: z.enum(["top", "middle", "bottom"]).default("top"),
  containerId: elementId.nullable().default(null),
  autoResize: z.boolean().default(true),
  lineHeight: z.number().min(0.5).max(5).default(boardLineHeight),
});

export const BoardLineElement = z.looseObject({ ...elementBase, type: z.literal("line"), ...linearFields });

export const BoardArrowElement = z.looseObject({
  ...elementBase,
  type: z.literal("arrow"),
  ...linearFields,
  endArrowhead: arrowhead,
  elbowed: z.boolean().default(false),
});

export const BoardFreedrawElement = z.looseObject({
  ...elementBase,
  type: z.literal("freedraw"),
  points: z.array(point).max(50_000),
  pressures: z.array(z.number()).max(50_000).default([]),
  simulatePressure: z.boolean().default(true),
  lastCommittedPoint: point.nullable().default(null),
});

export const BoardImageElement = z.looseObject({
  ...elementBase,
  type: z.literal("image"),
  fileId: elementId.nullable().default(null),
  status: z.enum(["pending", "saved", "error"]).default("saved"),
  scale: z.tuple([z.number(), z.number()]).default([1, 1]),
  crop: z
    .object({
      x: z.number(),
      y: z.number(),
      width: z.number(),
      height: z.number(),
      naturalWidth: z.number(),
      naturalHeight: z.number(),
    })
    .nullable()
    .default(null),
});

export const BoardFrameElement = z.looseObject({
  ...elementBase,
  type: z.literal("frame"),
  name: z.string().max(500).nullable().default(null),
});

export const BoardElement = z.discriminatedUnion("type", [
  BoardRectangleElement,
  BoardDiamondElement,
  BoardEllipseElement,
  BoardTextElement,
  BoardLineElement,
  BoardArrowElement,
  BoardFreedrawElement,
  BoardImageElement,
  BoardFrameElement,
]);
export type BoardElement = z.output<typeof BoardElement>;
export type BoardRectangleElement = z.output<typeof BoardRectangleElement>;
export type BoardDiamondElement = z.output<typeof BoardDiamondElement>;
export type BoardEllipseElement = z.output<typeof BoardEllipseElement>;
export type BoardTextElement = z.output<typeof BoardTextElement>;
export type BoardLineElement = z.output<typeof BoardLineElement>;
export type BoardArrowElement = z.output<typeof BoardArrowElement>;
export type BoardFreedrawElement = z.output<typeof BoardFreedrawElement>;
export type BoardImageElement = z.output<typeof BoardImageElement>;
export type BoardFrameElement = z.output<typeof BoardFrameElement>;
export type BoardShapeElement = BoardRectangleElement | BoardDiamondElement | BoardEllipseElement;
export type BoardLinearElement = BoardLineElement | BoardArrowElement;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const BoardElements = z.preprocess(
  (value) =>
    Array.isArray(value)
      ? value.filter((item) => !(isRecord(item) && droppedElementTypes.has(String(item.type))))
      : value,
  z.array(BoardElement).max(maxBoardElements),
);

const EmbeddedBoardFile = z
  .object({
    id: elementId,
    mimeType: z.enum(boardImageMimeTypes),
    dataURL: z.string().max(10_000_000),
    created: z.number(),
    lastRetrieved: z.number().optional(),
  })
  .refine((file) => file.dataURL.startsWith(`data:${file.mimeType};base64,`), {
    message: "files must be embedded images",
    path: ["dataURL"],
  });

export const StoredBoardFile = z.object({
  id: elementId,
  mimeType: z.enum(storedBoardImageMimeTypes),
  fileId: z.string().regex(storedBoardFileIdPattern),
  created: z.number(),
  lastRetrieved: z.number().optional(),
});
export type StoredBoardFile = z.output<typeof StoredBoardFile>;

export const BoardFile = z.union([StoredBoardFile, EmbeddedBoardFile]);
export type BoardFile = z.output<typeof BoardFile>;

export function isStoredBoardFile(file: BoardFile): file is StoredBoardFile {
  return "fileId" in file;
}

export function storedBoardFileIds(scene: Pick<BoardScene, "files">): string[] {
  return Object.values(scene.files).flatMap((file) => (isStoredBoardFile(file) ? [file.fileId] : []));
}

export function renameStoredBoardFiles(scene: BoardScene, renamed: ReadonlyMap<string, string>): BoardScene {
  return {
    ...scene,
    files: Object.fromEntries(
      Object.entries(scene.files).map(([id, file]) => [
        id,
        isStoredBoardFile(file) ? { ...file, fileId: renamed.get(file.fileId) ?? file.fileId } : file,
      ]),
    ),
  };
}

export const BoardAppState = z.object({
  viewBackgroundColor: color.optional(),
  gridSize: z.number().int().min(1).max(500).nullable().optional(),
  gridModeEnabled: z.boolean().optional(),
});

export const BoardScene = z.object({
  schemaVersion: z.literal(boardSchemaVersion),
  type: z.literal(boardSceneType),
  version: z.literal(boardSceneVersion),
  source: z.string().max(500).default(boardSceneSource),
  elements: BoardElements,
  appState: BoardAppState.default({}),
  files: z.record(elementId, BoardFile).default({}),
});
export type BoardScene = z.output<typeof BoardScene>;

export function emptyBoardScene(): BoardScene {
  return {
    schemaVersion: boardSchemaVersion,
    type: boardSceneType,
    version: boardSceneVersion,
    source: boardSceneSource,
    elements: [],
    appState: {},
    files: {},
  };
}

export type BoardParseResult = { ok: true; scene: BoardScene } | { ok: false; error: string };

function describeIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 5)
    .map((issue) => `${issue.path.join(".") || "scene"}: ${issue.message}`)
    .join("; ");
}

export function readBoardScene(value: unknown): BoardParseResult {
  const parsed = BoardScene.safeParse(value);
  return parsed.success ? { ok: true, scene: parsed.data } : { ok: false, error: describeIssues(parsed.error) };
}

export function parseBoardScene(text: string): BoardParseResult {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, error: "The board is not valid JSON." };
  }
  return readBoardScene(value);
}

export function serializeBoardScene(scene: BoardScene): string {
  return JSON.stringify(scene);
}

export function liveElements(scene: BoardScene): BoardElement[] {
  return scene.elements.filter((element) => !element.isDeleted);
}

export function isShapeElement(element: BoardElement): element is BoardShapeElement {
  return element.type === "rectangle" || element.type === "diamond" || element.type === "ellipse";
}

export function isLinearElement(element: BoardElement): element is BoardLinearElement {
  return element.type === "arrow" || element.type === "line";
}

export function boundTextOf(elements: readonly BoardElement[], containerId: string): BoardTextElement | null {
  for (const element of elements) {
    if (element.type === "text" && element.containerId === containerId && !element.isDeleted) return element;
  }
  return null;
}
