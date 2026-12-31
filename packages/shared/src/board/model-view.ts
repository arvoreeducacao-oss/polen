import {
  boardSloppiness,
  boardStrokeWidths,
  colorNameOf,
  isSticky,
  nameOfValue,
  type BoardFontName,
} from "./elements.ts";
import { elementBounds, unionBounds, toAbsolutePoints } from "./geometry.ts";
import {
  boardFontFamily,
  boardInk,
  boundTextOf,
  isLinearElement,
  isShapeElement,
  isStoredBoardFile,
  liveElements,
  type BoardElement,
  type BoardScene,
  type BoardTextElement,
} from "./scene.ts";

const maxTextInView = 300;
const plainCanvas = new Set(["#ffffff", "#fff", "white"]);

export function boardElementKind(element: BoardElement): string {
  if (isSticky(element)) return "sticky";
  if (element.type === "freedraw") return "drawing";
  return element.type;
}

export function boardElementText(element: BoardElement, elements: readonly BoardElement[]): string {
  if (element.type === "text") return element.originalText || element.text;
  if (element.type === "frame") return element.name ?? "";
  const bound = boundTextOf(elements, element.id);
  return bound ? bound.originalText || bound.text : "";
}

function quote(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const cut = flat.length > maxTextInView ? `${flat.slice(0, maxTextInView)}…` : flat;
  return JSON.stringify(cut);
}

function shownColor(value: string): string {
  return colorNameOf(value) ?? value;
}

function colorOf(element: BoardElement): string | null {
  if (element.type === "text") return colorNameOf(element.strokeColor);
  if (isLinearElement(element) || element.type === "freedraw") {
    return element.strokeColor === boardInk ? null : shownColor(element.strokeColor);
  }
  if (element.backgroundColor === "transparent") return null;
  return shownColor(element.backgroundColor);
}

function paintParts(element: BoardElement): string[] {
  const parts: string[] = [];
  const plainBox = isShapeElement(element) && !isSticky(element);
  const painted = isShapeElement(element) || element.type === "line" || element.type === "freedraw";
  if (painted && element.backgroundColor !== "transparent" && element.fillStyle !== "solid") {
    parts.push(`fill ${element.fillStyle}`);
  }
  if (plainBox && element.strokeColor !== boardInk) parts.push(`stroke ${shownColor(element.strokeColor)}`);
  if ((plainBox || isLinearElement(element) || element.type === "freedraw") && element.strokeWidth !== 2) {
    parts.push(`stroke width ${nameOfValue(boardStrokeWidths, element.strokeWidth) ?? element.strokeWidth}`);
  }
  if ((plainBox || isLinearElement(element)) && element.roughness !== 1) {
    parts.push(`sloppiness ${nameOfValue(boardSloppiness, element.roughness) ?? element.roughness}`);
  }
  if (plainBox && element.type !== "ellipse" && element.roundness === null) parts.push("sharp edges");
  if (isLinearElement(element) && element.roundness !== null) parts.push("curved");
  if (element.opacity < 100) parts.push(`opacity ${element.opacity}`);
  if (element.angle !== 0) parts.push(`rotated ${Math.round((element.angle * 180) / Math.PI)}°`);
  return parts;
}

function arrowheadParts(element: BoardElement): string[] {
  if (!isLinearElement(element)) return [];
  const start = element.startArrowhead;
  const end = element.endArrowhead;
  const usual = element.type === "arrow" ? start === null && end === "arrow" : start === null && end === null;
  return usual ? [] : [`heads ${start ?? "none"} to ${end ?? "none"}`];
}

function fontName(family: number): BoardFontName | string {
  return nameOfValue(boardFontFamily, family) ?? `family ${family}`;
}

function fontParts(text: BoardTextElement | null, container: BoardElement | null): string[] {
  if (!text) return [];
  const parts: string[] = [];
  const usualSize = container?.type === "arrow" ? 16 : 20;
  if (text.fontSize !== usualSize) parts.push(`font size ${text.fontSize}`);
  if (text.fontFamily !== boardFontFamily.handwritten) parts.push(`font ${fontName(text.fontFamily)}`);
  if (text.textAlign !== (container ? "center" : "left")) parts.push(`align ${text.textAlign}`);
  if (container && isShapeElement(container) && text.verticalAlign !== "middle") {
    parts.push(`vertical align ${text.verticalAlign}`);
  }
  return parts;
}

function describe(
  element: BoardElement,
  elements: readonly BoardElement[],
  frames: ReadonlySet<string>,
  files: BoardScene["files"],
): string {
  const parts = [`${element.id} ${boardElementKind(element)}`];
  const text = boardElementText(element, elements);
  if (text) parts.push(quote(text));
  if (isLinearElement(element)) {
    const points = toAbsolutePoints(element);
    const first = points[0];
    const last = points[points.length - 1];
    const start = element.type === "arrow" ? element.startBinding?.elementId : undefined;
    const end = element.type === "arrow" ? element.endBinding?.elementId : undefined;
    parts.push(
      `from ${start ?? (first ? `${Math.round(first.x)},${Math.round(first.y)}` : "?")} to ${end ?? (last ? `${Math.round(last.x)},${Math.round(last.y)}` : "?")}`,
    );
    if (element.strokeStyle !== "solid") parts.push(element.strokeStyle);
  } else {
    const box = elementBounds(element);
    parts.push(`at ${Math.round(box.x)},${Math.round(box.y)} size ${Math.round(box.width)}x${Math.round(box.height)}`);
    if (element.type !== "text" && element.type !== "frame" && element.strokeStyle !== "solid") {
      parts.push(element.strokeStyle);
    }
  }
  if (element.type === "image") {
    const file = element.fileId && Object.hasOwn(files, element.fileId) ? files[element.fileId] : undefined;
    if (file && isStoredBoardFile(file)) parts.push(`file ${file.fileId}`);
  }
  const color = colorOf(element);
  if (color) parts.push(`color ${color}`);
  parts.push(...paintParts(element), ...arrowheadParts(element));
  parts.push(
    ...(element.type === "text" ? fontParts(element, null) : fontParts(boundTextOf(elements, element.id), element)),
  );
  if (element.frameId && frames.has(element.frameId)) parts.push(`in frame ${element.frameId}`);
  if (element.groupIds.length) parts.push(`group ${element.groupIds.at(-1)}`);
  if (element.locked) parts.push("locked");
  if (element.link) parts.push(`link ${element.link}`);
  return `- ${parts.join(", ")}`;
}

function canvasLine(scene: BoardScene): string {
  const background = scene.appState.viewBackgroundColor;
  const parts = [
    background && !plainCanvas.has(background.toLowerCase()) ? `The canvas is ${shownColor(background)}.` : "",
    scene.appState.gridModeEnabled ? "The grid is on." : "",
  ];
  return parts.filter(Boolean).join(" ");
}

export function boardToModelView(scene: BoardScene): string {
  const elements = liveElements(scene);
  const visible = elements.filter((element) => !(element.type === "text" && element.containerId));
  const canvas = canvasLine(scene);
  if (visible.length === 0) return ["The board is empty.", canvas].filter(Boolean).join(" ");
  const frames = new Set(visible.filter((element) => element.type === "frame").map((element) => element.id));
  const bounds = unionBounds(visible.map(elementBounds));
  const header = [
    `${visible.length} elements, listed from back to front. Positions are the top-left corner in pixels; y grows downward.`,
    bounds
      ? `The drawing spans x ${Math.round(bounds.x)} to ${Math.round(bounds.x + bounds.width)}, y ${Math.round(bounds.y)} to ${Math.round(bounds.y + bounds.height)}.`
      : "",
    canvas,
  ].filter(Boolean);
  return [...header, ...visible.map((element) => describe(element, elements, frames, scene.files))].join("\n");
}

export function boardToSearchText(scene: BoardScene): string {
  const elements = liveElements(scene);
  const pieces = elements
    .filter((element) => element.type === "text" || element.type === "frame")
    .map((element) => ({ box: elementBounds(element), text: boardElementText(element, elements) }))
    .filter((item) => item.text.trim())
    .sort((left, right) => left.box.y - right.box.y || left.box.x - right.box.x)
    .map((item) => item.text.replace(/\s+/g, " ").trim());
  return pieces.join("\n");
}
