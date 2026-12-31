import type { Design, DesignFrame, HtmlDeckFrameEvent, HtmlDeckFrameLayer } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { toScreen, type CanvasSize, type CanvasView } from "./canvas-math.ts";

export type SelectedElement = Extract<HtmlDeckFrameEvent, { type: "polen:deck:select" }>;

export type ElementKind = "heading" | "text" | "button" | "image" | "drawing" | "field" | "list" | "block";

const headingTags = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);
const textTags = new Set(["p", "span", "label", "small", "strong", "em", "b", "blockquote", "figcaption", "td", "th"]);
const fieldTags = new Set(["input", "textarea", "select"]);
const listTags = new Set(["ul", "ol", "li", "table", "tr"]);

export function elementKind(tag: string): ElementKind {
  if (headingTags.has(tag)) return "heading";
  if (tag === "button" || tag === "a") return "button";
  if (tag === "img" || tag === "picture") return "image";
  if (tag === "svg") return "drawing";
  if (fieldTags.has(tag)) return "field";
  if (listTags.has(tag)) return "list";
  if (textTags.has(tag)) return "text";
  return "block";
}

export const elementKindLabel: Record<ElementKind, MessageKey> = {
  heading: "design.element.heading",
  text: "design.element.text",
  button: "design.element.button",
  image: "design.element.image",
  drawing: "design.element.drawing",
  field: "design.element.field",
  list: "design.element.list",
  block: "design.element.block",
};

export function elementTarget(frameId: string, element: Pick<SelectedElement, "selector" | "label">): string {
  const text = element.label.trim().slice(0, 60);
  return (text ? `${frameId} ${element.selector} "${text}"` : `${frameId} ${element.selector}`).slice(0, 120);
}

export type ScreenRect = { x: number; y: number; width: number; height: number };

export function elementOnScreen(
  view: CanvasView,
  frame: Pick<DesignFrame, "x" | "y">,
  rect: SelectedElement["rect"],
): ScreenRect {
  const at = toScreen(view, { x: frame.x + rect.x, y: frame.y + rect.y });
  return { x: at.x, y: at.y, width: rect.w * view.zoom, height: rect.h * view.zoom };
}

export function frameOnScreen(view: CanvasView, frame: Pick<DesignFrame, "x" | "y" | "width" | "height">): ScreenRect {
  const at = toScreen(view, frame);
  return { x: at.x, y: at.y, width: frame.width * view.zoom, height: frame.height * view.zoom };
}

export const elementToolbarGap = 10;

const elementToolbarHeight = 38;
const sizeLabelHeight = 18;

export function elementSizePlace(rect: ScreenRect, viewport: CanvasSize): { left: number; top: number } {
  const toolbarBelow = rect.y + rect.height + elementToolbarGap + elementToolbarHeight <= viewport.height;
  const above = rect.y - sizeLabelHeight - 4;
  const top = toolbarBelow && above >= 0 ? above : rect.y + rect.height + 4;
  return { left: rect.x + rect.width / 2, top: Math.max(4, top) };
}

export function elementToolbarPlace(
  rect: ScreenRect,
  viewport: CanvasSize,
  toolbar: CanvasSize,
): { left: number; top: number } {
  const gap = elementToolbarGap;
  const below = rect.y + rect.height + gap;
  const above = rect.y - toolbar.height - gap;
  const top =
    below + toolbar.height <= viewport.height
      ? below
      : above >= 0
        ? above
        : Math.max(gap, viewport.height - toolbar.height - gap);
  const left = Math.max(gap, Math.min(rect.x, viewport.width - toolbar.width - gap));
  return { left, top };
}

export function linkPath(from: ScreenRect, to: ScreenRect): string {
  const sideBySide = to.y < from.y + from.height && from.y < to.y + to.height;
  if (!sideBySide) return verticalLinkPath(from, to);
  const forward = to.x >= from.x + from.width;
  const startX = forward ? from.x + from.width : from.x;
  const startY = from.y + from.height / 2;
  const endX = forward ? to.x : to.x + to.width;
  const endY = to.y + Math.min(to.height / 2, 120);
  const bend = Math.max(40, Math.abs(endX - startX) / 2);
  const direction = forward ? 1 : -1;
  return `M ${startX} ${startY} C ${startX + bend * direction} ${startY}, ${endX - bend * direction} ${endY}, ${endX} ${endY}`;
}

function verticalLinkPath(from: ScreenRect, to: ScreenRect): string {
  const down = to.y >= from.y + from.height;
  const startX = from.x + from.width / 2;
  const startY = down ? from.y + from.height : from.y;
  const endX = to.x + to.width / 2;
  const endY = down ? to.y : to.y + to.height;
  const bend = Math.max(40, Math.abs(endY - startY) / 2);
  const direction = down ? 1 : -1;
  return `M ${startX} ${startY} C ${startX} ${startY + bend * direction}, ${endX} ${endY - bend * direction}, ${endX} ${endY}`;
}

export function linkTarget(design: Pick<Design, "frames">, link: string | null): DesignFrame | null {
  if (!link) return null;
  return design.frames.find((frame) => frame.id === link) ?? null;
}

export function layerPadding(layer: Pick<HtmlDeckFrameLayer, "depth">): number {
  return 8 + Math.min(layer.depth, 8) * 12;
}
