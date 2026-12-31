import type { DesignFrame, HtmlDeckFrameInspect, HtmlDeckFrameLayer } from "@polen/shared";
import type { SelectedElement } from "./selection.ts";

export type TokenRole = "background" | "text" | "border";
export type InspectToken = { name: string; color: string; role: TokenRole };
export type CssLine = { property: string; value: string };
export type InspectFacts = {
  size: string;
  padding: string;
  radius: string;
  border: string | null;
  toTop: number;
  toEdge: number;
  font: string | null;
  textSize: string | null;
  tokens: InspectToken[];
  css: CssLine[];
};
export type TrailStep = { path: string; label: string };

const transparent = new Set(["transparent", "rgba(0, 0, 0, 0)"]);
const tokenProperties: readonly (readonly [string, TokenRole])[] = [
  ["background-color", "background"],
  ["color", "text"],
  ["border-top-color", "border"],
];

function pixels(value: string | undefined): number {
  const parsed = Number.parseFloat(value ?? "");
  return Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : 0;
}

function number(value: number): string {
  return String(Math.round(value * 100) / 100);
}

export function boxShorthand(values: readonly [number, number, number, number]): string {
  const [top, right, bottom, left] = values.map(number) as [string, string, string, string];
  if (top === right && right === bottom && bottom === left) return top;
  if (top === bottom && right === left) return `${top} ${right}`;
  if (right === left) return `${top} ${right} ${bottom}`;
  return `${top} ${right} ${bottom} ${left}`;
}

export function firstFamily(family: string): string {
  return (family.split(",")[0] ?? "").trim().replace(/^["']|["']$/g, "");
}

function tokenFor(color: string | undefined, tokens: HtmlDeckFrameInspect["tokens"]): string | null {
  if (!color || transparent.has(color)) return null;
  return tokens.find((token) => token.color === color)?.name ?? null;
}

function withPx(values: readonly [number, number, number, number]): string {
  return boxShorthand(values)
    .split(" ")
    .map((part) => (part === "0" ? "0" : `${part}px`))
    .join(" ");
}

export function inspectFacts(
  element: Pick<SelectedElement, "rect" | "text">,
  frame: Pick<DesignFrame, "width" | "height">,
  inspect: HtmlDeckFrameInspect,
): InspectFacts {
  const style = inspect.styles;
  const padding = [
    pixels(style["padding-top"]),
    pixels(style["padding-right"]),
    pixels(style["padding-bottom"]),
    pixels(style["padding-left"]),
  ] as const;
  const corners = [
    pixels(style["border-top-left-radius"]),
    pixels(style["border-top-right-radius"]),
    pixels(style["border-bottom-right-radius"]),
    pixels(style["border-bottom-left-radius"]),
  ] as const;
  const borderWidth = pixels(style["border-top-width"]);
  const borderStyle = style["border-top-style"] ?? "none";
  const hasBorder = borderWidth > 0 && borderStyle !== "none";
  const family = firstFamily(style["font-family"] ?? "");
  const weight = style["font-weight"] ?? "";
  const fontSize = pixels(style["font-size"]);
  const lineHeight = style["line-height"] === "normal" ? "normal" : number(pixels(style["line-height"]));
  const tokens: InspectToken[] = [];
  for (const [property, role] of tokenProperties) {
    if (property === "border-top-color" && !hasBorder) continue;
    if (property === "color" && !element.text) continue;
    const color = style[property];
    const name = tokenFor(color, inspect.tokens);
    if (name && color) tokens.push({ name, color, role });
  }
  const valueOf = (property: string): string | null => {
    const color = style[property];
    if (!color || transparent.has(color)) return null;
    const token = tokenFor(color, inspect.tokens);
    return token ? `var(${token})` : color;
  };
  const css: CssLine[] = [];
  const display = style.display ?? "";
  if (display.includes("flex") || display.includes("grid")) css.push({ property: "display", value: display });
  if ((display.includes("flex") || display.includes("grid")) && style.gap && style.gap !== "normal") {
    css.push({ property: "gap", value: style.gap });
  }
  if (padding.some((value) => value !== 0)) css.push({ property: "padding", value: withPx(padding) });
  if (corners.some((value) => value !== 0)) css.push({ property: "border-radius", value: withPx(corners) });
  if (hasBorder) {
    css.push({
      property: "border",
      value: `${number(borderWidth)}px ${borderStyle} ${valueOf("border-top-color") ?? "currentColor"}`,
    });
  }
  const background = valueOf("background-color");
  if (background) css.push({ property: "background", value: background });
  if (style["background-image"] && style["background-image"] !== "none") {
    css.push({ property: "background-image", value: style["background-image"] });
  }
  if (element.text) {
    const color = valueOf("color");
    if (color) css.push({ property: "color", value: color });
    css.push({
      property: "font",
      value: `${weight} ${number(fontSize)}px/${lineHeight === "normal" ? "normal" : `${lineHeight}px`} ${family}`,
    });
    if (style["letter-spacing"] && style["letter-spacing"] !== "normal") {
      css.push({ property: "letter-spacing", value: style["letter-spacing"] });
    }
  }
  if (style["box-shadow"] && style["box-shadow"] !== "none")
    css.push({ property: "box-shadow", value: style["box-shadow"] });
  if (style.opacity && style.opacity !== "1") css.push({ property: "opacity", value: style.opacity });
  const right = frame.width - element.rect.x - element.rect.w;
  return {
    size: sizeText(element.rect),
    padding: boxShorthand(padding),
    radius: boxShorthand(corners),
    border: hasBorder ? `${number(borderWidth)} ${borderStyle}` : null,
    toTop: Math.round(element.rect.y),
    toEdge: Math.round(Math.min(element.rect.x, right)),
    font: element.text ? `${family} ${weight}`.trim() : null,
    textSize: element.text ? `${number(fontSize)} / ${lineHeight}` : null,
    tokens,
    css,
  };
}

export function sizeText(rect: { w: number; h: number }): string {
  return `${number(rect.w)} × ${number(rect.h)}`;
}

export function cssText(lines: readonly CssLine[]): string {
  return lines.map((line) => `${line.property}: ${line.value};`).join("\n");
}

export function selectionTrail(
  path: string,
  label: string,
  layers: readonly Pick<HtmlDeckFrameLayer, "path" | "label">[],
): TrailStep[] {
  const labels = new Map(layers.map((layer) => [layer.path, layer.label] as const));
  const parts = path.split(".");
  const trail: TrailStep[] = [];
  for (let end = 1; end <= parts.length; end += 1) {
    const step = parts.slice(0, end).join(".");
    const known = labels.get(step);
    if (known !== undefined) trail.push({ path: step, label: known });
  }
  if (trail.at(-1)?.path !== path) trail.push({ path, label });
  return trail;
}
