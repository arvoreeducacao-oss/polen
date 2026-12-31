import {
  boardFontFamily,
  boardInk,
  boardLineHeight,
  boardRoundness,
  type BoardArrowElement,
  type BoardElement,
  type BoardFrameElement,
  type BoardFreedrawElement,
  type BoardImageElement,
  type BoardLineElement,
  type BoardShapeElement,
  type BoardTextElement,
} from "./scene.ts";

export type BoardIdentity = { random: () => number; now: number };

export function boardIdentity(random: () => number = Math.random, now: number = Date.now()): BoardIdentity {
  return { random, now };
}

const idAlphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

export function randomBoardId(identity: BoardIdentity, length = 20): string {
  let id = "";
  for (let index = 0; index < length; index += 1) {
    id += idAlphabet[Math.floor(identity.random() * idAlphabet.length) % idAlphabet.length];
  }
  return id;
}

export function randomInteger(identity: BoardIdentity): number {
  return Math.floor(identity.random() * 2 ** 31);
}

export class BoardIdAllocator {
  private readonly taken: Set<string>;
  private readonly identity: BoardIdentity;

  constructor(existing: Iterable<string>, identity: BoardIdentity) {
    this.taken = new Set(existing);
    this.identity = identity;
  }

  has(id: string): boolean {
    return this.taken.has(id);
  }

  claim(preferred?: string): string {
    if (preferred && !this.taken.has(preferred)) {
      this.taken.add(preferred);
      return preferred;
    }
    let id = randomBoardId(this.identity);
    while (this.taken.has(id)) id = randomBoardId(this.identity);
    this.taken.add(id);
    return id;
  }
}

export const boardPalette = {
  gray: { stroke: "#495057", fill: "#f1f3f5", sticky: "#e9ecef", stickyStroke: "#ced4da" },
  green: { stroke: "#2e6a47", fill: "#e7f2ea", sticky: "#d3f9d8", stickyStroke: "#8ce99a" },
  yellow: { stroke: "#a87b00", fill: "#fff6da", sticky: "#fff1a8", stickyStroke: "#e5d27a" },
  orange: { stroke: "#c2570c", fill: "#ffe8cc", sticky: "#ffd8a8", stickyStroke: "#ffc078" },
  red: { stroke: "#b4483a", fill: "#fbe4df", sticky: "#ffc9c9", stickyStroke: "#ffa8a8" },
  pink: { stroke: "#a61e4d", fill: "#ffdeeb", sticky: "#fcc2d7", stickyStroke: "#faa2c1" },
  violet: { stroke: "#5f3dc4", fill: "#eee8f8", sticky: "#e5dbff", stickyStroke: "#d0bfff" },
  blue: { stroke: "#1c5fa8", fill: "#e3edf9", sticky: "#d0ebff", stickyStroke: "#a5d8ff" },
  teal: { stroke: "#087f5b", fill: "#e6fcf5", sticky: "#c3fae8", stickyStroke: "#96f2d7" },
} as const;
export type BoardColorName = keyof typeof boardPalette;
export const boardColorNames = Object.keys(boardPalette) as [BoardColorName, ...BoardColorName[]];

export function colorNameOf(value: string): BoardColorName | null {
  const lower = value.toLowerCase();
  for (const name of boardColorNames) {
    const entry = boardPalette[name];
    if (entry.fill === lower || entry.sticky === lower || entry.stroke === lower) return name;
  }
  return null;
}

export const boardHexColor = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

export const boardStrokeWidths = { thin: 1, bold: 2, "extra-bold": 4 } as const;
export type BoardStrokeWidthName = keyof typeof boardStrokeWidths;
export const boardStrokeWidthNames = Object.keys(boardStrokeWidths) as [
  BoardStrokeWidthName,
  ...BoardStrokeWidthName[],
];

export const boardSloppiness = { architect: 0, artist: 1, cartoonist: 2 } as const;
export type BoardSloppinessName = keyof typeof boardSloppiness;
export const boardSloppinessNames = Object.keys(boardSloppiness) as [BoardSloppinessName, ...BoardSloppinessName[]];

export const boardFontNames = ["handwritten", "normal", "code"] as const;
export type BoardFontName = (typeof boardFontNames)[number];

export function nameOfValue<Name extends string>(table: Record<Name, number>, value: number): Name | null {
  for (const [name, entry] of Object.entries(table) as [Name, number][]) if (entry === value) return name;
  return null;
}

export const stickyMarker = "sticky";

export function isSticky(element: BoardElement): boolean {
  return (
    element.type === "rectangle" &&
    (element.customData?.polen === stickyMarker || element.customData?.moss === stickyMarker)
  );
}

type CommonProps = {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  strokeColor?: string;
  backgroundColor?: string;
  strokeStyle?: "solid" | "dashed" | "dotted";
  strokeWidth?: number;
  roughness?: number;
  groupIds?: string[];
  frameId?: string | null;
  customData?: Record<string, unknown>;
  link?: string | null;
};

function commonFields(props: CommonProps, identity: BoardIdentity) {
  return {
    id: props.id,
    x: props.x,
    y: props.y,
    width: props.width,
    height: props.height,
    angle: 0,
    strokeColor: props.strokeColor ?? boardInk,
    backgroundColor: props.backgroundColor ?? "transparent",
    fillStyle: "solid" as const,
    strokeWidth: props.strokeWidth ?? 2,
    strokeStyle: props.strokeStyle ?? ("solid" as const),
    roughness: props.roughness ?? 1,
    opacity: 100,
    seed: randomInteger(identity),
    version: 1,
    versionNonce: randomInteger(identity),
    index: null,
    isDeleted: false,
    groupIds: props.groupIds ?? [],
    frameId: props.frameId ?? null,
    boundElements: null,
    updated: identity.now,
    link: props.link ?? null,
    locked: false,
    ...(props.customData ? { customData: props.customData } : {}),
  };
}

export function makeShape(
  type: BoardShapeElement["type"],
  props: CommonProps & { rounded?: boolean },
  identity: BoardIdentity,
): BoardShapeElement {
  const roundness =
    props.rounded === false
      ? null
      : type === "rectangle"
        ? { type: boardRoundness.adaptive }
        : type === "diamond"
          ? { type: boardRoundness.proportional }
          : null;
  return { ...commonFields(props, identity), type, roundness } as BoardShapeElement;
}

export function makeText(
  props: CommonProps & {
    text: string;
    fontSize?: number;
    textAlign?: BoardTextElement["textAlign"];
    verticalAlign?: BoardTextElement["verticalAlign"];
    containerId?: string | null;
    originalText?: string;
  },
  identity: BoardIdentity,
): BoardTextElement {
  return {
    ...commonFields({ ...props, backgroundColor: "transparent" }, identity),
    type: "text",
    roundness: null,
    text: props.text,
    originalText: props.originalText ?? props.text,
    fontSize: props.fontSize ?? 20,
    fontFamily: boardFontFamily.handwritten,
    textAlign: props.textAlign ?? "left",
    verticalAlign: props.verticalAlign ?? "top",
    containerId: props.containerId ?? null,
    autoResize: true,
    lineHeight: boardLineHeight,
  };
}

export type LinearProps = Omit<CommonProps, "width" | "height"> & {
  points: [number, number][];
  startBinding?: { elementId: string; focus: number; gap: number } | null;
  endBinding?: { elementId: string; focus: number; gap: number } | null;
  startArrowhead?: BoardArrowElement["startArrowhead"];
  endArrowhead?: BoardArrowElement["endArrowhead"];
  curved?: boolean;
};

function pointsBox(points: [number, number][]): { width: number; height: number } {
  const xs = points.map((point) => point[0]);
  const ys = points.map((point) => point[1]);
  return { width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
}

export function makeArrow(props: LinearProps, identity: BoardIdentity): BoardArrowElement {
  return {
    ...commonFields({ ...props, ...pointsBox(props.points) }, identity),
    type: "arrow",
    roundness: props.curved && props.points.length > 2 ? { type: boardRoundness.proportional } : null,
    points: props.points,
    lastCommittedPoint: null,
    startBinding: props.startBinding ?? null,
    endBinding: props.endBinding ?? null,
    startArrowhead: props.startArrowhead ?? null,
    endArrowhead: props.endArrowhead === undefined ? "arrow" : props.endArrowhead,
    elbowed: false,
  };
}

export function makeLine(props: LinearProps, identity: BoardIdentity): BoardLineElement {
  return {
    ...commonFields({ ...props, ...pointsBox(props.points) }, identity),
    type: "line",
    roundness: props.curved && props.points.length > 2 ? { type: boardRoundness.proportional } : null,
    points: props.points,
    lastCommittedPoint: null,
    startBinding: null,
    endBinding: null,
    startArrowhead: props.startArrowhead ?? null,
    endArrowhead: props.endArrowhead ?? null,
  };
}

export function makeFreedraw(
  props: Omit<CommonProps, "width" | "height"> & { points: [number, number][] },
  identity: BoardIdentity,
): BoardFreedrawElement {
  return {
    ...commonFields({ ...props, ...pointsBox(props.points) }, identity),
    type: "freedraw",
    roundness: null,
    points: props.points,
    pressures: [],
    simulatePressure: true,
    lastCommittedPoint: null,
  };
}

export function makeImage(props: CommonProps & { fileId: string }, identity: BoardIdentity): BoardImageElement {
  return {
    ...commonFields({ ...props, strokeColor: props.strokeColor ?? "transparent" }, identity),
    type: "image",
    roundness: null,
    fileId: props.fileId,
    status: "saved",
    scale: [1, 1],
    crop: null,
  };
}

export function makeFrame(props: CommonProps & { name: string | null }, identity: BoardIdentity): BoardFrameElement {
  return {
    ...commonFields({ ...props, roughness: 0 }, identity),
    type: "frame",
    roundness: null,
    name: props.name,
  };
}

export function touch(element: BoardElement, identity: BoardIdentity): void {
  Object.assign(element, {
    version: element.version + 1,
    versionNonce: randomInteger(identity),
    updated: identity.now,
  });
}
