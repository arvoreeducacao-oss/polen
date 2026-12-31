import { DOMParser, type Element } from "@xmldom/xmldom";
import {
  deckLimits,
  deckLimitsElements,
  deckSlideHeight,
  deckSlideWidth,
  type DeckChart,
  type DeckChartType,
  type DeckElementInput,
  type DeckShapeType,
  type DeckTable,
  type DeckTransition,
} from "@polen/shared";
import { unzipSync } from "fflate";
import { zipInflatesWithin } from "../../../../files/zip-limits.ts";

export const maxPptxBytes = 30 * 1024 * 1024;
const maxUnpackedBytes = 300 * 1024 * 1024;
const maxEntries = 4000;
const maxTextLength = 4000;

export type PptxMedia = { key: string; name: string; mime: string; bytes: Uint8Array };

export type PptxKept = { slide: number; name: string; as: "picture" | "placeholder" };

export type ImportedElement = Omit<DeckElementInput, "image"> & {
  mediaKey?: string;
  alt?: string;
  keptAs?: "picture" | "placeholder";
  label?: string;
};

export type ImportedSlide = {
  background: string | null;
  notes: string;
  transition: DeckTransition;
  elements: ImportedElement[];
};

export type PptxImport = {
  title: string;
  dark: boolean;
  slides: ImportedSlide[];
  media: PptxMedia[];
  kept: PptxKept[];
  dropped: { slides: number; elements: number };
};

export type PptxImportFailure = "unreadable" | "encrypted" | "legacy" | "too_large" | "empty";

export class PptxImportError extends Error {
  readonly reason: PptxImportFailure;

  constructor(reason: PptxImportFailure) {
    super(reason);
    this.reason = reason;
  }
}

const imageMimes: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
};

const shapeMap: Record<string, DeckShapeType> = {
  rect: "rect",
  flowChartProcess: "rect",
  snip1Rect: "rect",
  snip2SameRect: "rect",
  roundRect: "rounded",
  round1Rect: "rounded",
  round2SameRect: "rounded",
  flowChartAlternateProcess: "rounded",
  ellipse: "ellipse",
  flowChartConnector: "ellipse",
  triangle: "triangle",
  rtTriangle: "triangle",
  rightArrow: "arrow",
  line: "line",
  straightConnector1: "line",
  bentConnector3: "line",
};

type Frame = { x: number; y: number; w: number; h: number };
type Emu = { x: number; y: number; cx: number; cy: number };
type Rels = Map<string, { target: string; type: string; external: boolean }>;

function children(element: Element | null | undefined, name?: string): Element[] {
  if (!element) return [];
  const found: Element[] = [];
  for (let node = element.firstChild; node; node = node.nextSibling) {
    if (node.nodeType === 1 && (!name || (node as Element).localName === name)) found.push(node as Element);
  }
  return found;
}

function child(element: Element | null | undefined, name: string): Element | null {
  return children(element, name)[0] ?? null;
}

function path(element: Element | null | undefined, ...names: string[]): Element | null {
  let current: Element | null | undefined = element;
  for (const name of names) current = child(current, name);
  return current ?? null;
}

function descendants(element: Element | null | undefined, name: string): Element[] {
  if (!element) return [];
  const found: Element[] = [];
  const walk = (node: Element) => {
    for (const item of children(node)) {
      if (item.localName === name) found.push(item);
      walk(item);
    }
  };
  walk(element);
  return found;
}

function attribute(element: Element | null | undefined, name: string): string | null {
  if (!element) return null;
  for (let index = 0; index < element.attributes.length; index += 1) {
    const item = element.attributes.item(index);
    if (item && (item.localName === name || item.name === name)) return item.value;
  }
  return null;
}

function relationId(element: Element | null | undefined): string | null {
  if (!element) return null;
  for (let index = 0; index < element.attributes.length; index += 1) {
    const item = element.attributes.item(index);
    if (item && item.prefix && item.localName === "id") return item.value;
  }
  return null;
}

function numberAttribute(element: Element | null | undefined, name: string): number | null {
  const value = attribute(element, name);
  if (value === null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function textOf(element: Element | null | undefined): string {
  return element?.textContent ?? "";
}

function directory(file: string): string {
  const at = file.lastIndexOf("/");
  return at < 0 ? "" : file.slice(0, at + 1);
}

function resolvePath(base: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const parts = (directory(base) + target).split("/");
  const out: string[] = [];
  for (const part of parts) {
    if (part === "..") out.pop();
    else if (part !== "." && part !== "") out.push(part);
  }
  return out.join("/");
}

function relsPath(file: string): string {
  return `${directory(file)}_rels/${file.slice(directory(file).length)}.rels`;
}

class Package {
  private readonly entries: Record<string, Uint8Array>;
  private readonly parser = new DOMParser({ onError: () => undefined });
  private readonly cache = new Map<string, Element | null>();
  private readonly relCache = new Map<string, Rels>();

  constructor(entries: Record<string, Uint8Array>) {
    this.entries = entries;
  }

  bytes(name: string): Uint8Array | null {
    return this.entries[name] ?? null;
  }

  xml(name: string): Element | null {
    if (this.cache.has(name)) return this.cache.get(name) ?? null;
    const bytes = this.entries[name];
    let root: Element | null = null;
    if (bytes) {
      try {
        const text = new TextDecoder().decode(bytes).replace(/<!DOCTYPE[^>]*>/gi, "");
        root = this.parser.parseFromString(text, "application/xml").documentElement ?? null;
      } catch {
        root = null;
      }
    }
    this.cache.set(name, root);
    return root;
  }

  rels(file: string): Rels {
    const cached = this.relCache.get(file);
    if (cached) return cached;
    const rels: Rels = new Map();
    for (const rel of children(this.xml(relsPath(file)), "Relationship")) {
      const id = attribute(rel, "Id");
      const target = attribute(rel, "Target");
      if (!id || !target) continue;
      const external = attribute(rel, "TargetMode") === "External";
      rels.set(id, {
        target: external ? target : resolvePath(file, target),
        type: attribute(rel, "Type") ?? "",
        external,
      });
    }
    this.relCache.set(file, rels);
    return rels;
  }

  relOfType(file: string, suffix: string): string | null {
    for (const rel of this.rels(file).values()) if (rel.type.endsWith(suffix) && !rel.external) return rel.target;
    return null;
  }
}

function unpack(bytes: Uint8Array): Record<string, Uint8Array> {
  if (bytes.byteLength > maxPptxBytes) throw new PptxImportError("too_large");
  const head = Array.from(bytes.subarray(0, 8));
  const ole = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
  if (ole.every((value, index) => head[index] === value)) throw new PptxImportError("encrypted");
  if (head[0] !== 0x50 || head[1] !== 0x4b) throw new PptxImportError("unreadable");
  if (!zipInflatesWithin(bytes, maxUnpackedBytes)) throw new PptxImportError("too_large");
  let total = 0;
  let count = 0;
  try {
    return unzipSync(bytes, {
      filter: (file) => {
        count += 1;
        total += file.originalSize;
        if (count > maxEntries || total > maxUnpackedBytes) throw new PptxImportError("too_large");
        return !file.name.endsWith("/");
      },
    });
  } catch (error) {
    if (error instanceof PptxImportError) throw error;
    throw new PptxImportError("unreadable");
  }
}

type Theme = Map<string, string>;

const defaultColorMap: Record<string, string> = { tx1: "dk1", bg1: "lt1", tx2: "dk2", bg2: "lt2" };

function readTheme(pkg: Package, masterFile: string | null): Theme {
  const themeFile = masterFile ? pkg.relOfType(masterFile, "/theme") : null;
  const root = pkg.xml(themeFile ?? "ppt/theme/theme1.xml");
  const scheme = path(root, "themeElements", "clrScheme");
  const colors = new Map<string, string>();
  for (const entry of children(scheme)) {
    const srgb = child(entry, "srgbClr");
    const system = child(entry, "sysClr");
    const value = attribute(srgb, "val") ?? attribute(system, "lastClr");
    if (value && entry.localName) colors.set(entry.localName, value.toUpperCase());
  }
  const colorMap = child(pkg.xml(masterFile ?? ""), "clrMap");
  const theme: Theme = new Map(colors);
  for (const [alias, fallback] of Object.entries(defaultColorMap)) {
    const target = attribute(colorMap, alias) ?? fallback;
    const value = colors.get(target);
    if (value) theme.set(alias, value);
  }
  return theme;
}

function hexToHsl(hex: string): [number, number, number] {
  const r = parseInt(hex.slice(0, 2), 16) / 255;
  const g = parseInt(hex.slice(2, 4), 16) / 255;
  const b = parseInt(hex.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}

function hslToHex([h, s, l]: [number, number, number]): string {
  const hue = (p: number, q: number, t: number) => {
    const u = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    if (u < 1 / 6) return p + (q - p) * 6 * u;
    if (u < 1 / 2) return q;
    if (u < 2 / 3) return p + (q - p) * (2 / 3 - u) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channels = s === 0 ? [l, l, l] : [hue(p, q, h + 1 / 3), hue(p, q, h), hue(p, q, h - 1 / 3)];
  return channels
    .map((value) =>
      Math.round(Math.min(1, Math.max(0, value)) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")
    .toUpperCase();
}

function adjust(hex: string, node: Element): string {
  const [h, s, start] = hexToHsl(hex);
  let l = start;
  for (const item of children(node)) {
    const value = (numberAttribute(item, "val") ?? 100000) / 100000;
    if (item.localName === "lumMod") l *= value;
    else if (item.localName === "lumOff") l += value;
    else if (item.localName === "tint") l = l + (1 - l) * (1 - value);
    else if (item.localName === "shade") l *= value;
  }
  return hslToHex([h, s, Math.min(1, Math.max(0, l))]);
}

function colorOf(fill: Element | null, theme: Theme): string | null {
  if (!fill) return null;
  const srgb = child(fill, "srgbClr");
  if (srgb) {
    const value = attribute(srgb, "val");
    return value && /^[0-9a-fA-F]{6}$/.test(value) ? `#${adjust(value.toUpperCase(), srgb)}` : null;
  }
  const scheme = child(fill, "schemeClr");
  if (scheme) {
    const name = attribute(scheme, "val") ?? "";
    const base = theme.get(name);
    return base ? `#${adjust(base, scheme)}` : null;
  }
  const system = child(fill, "sysClr");
  const last = attribute(system, "lastClr");
  return last ? `#${last.toUpperCase()}` : null;
}

function fillColor(properties: Element | null, theme: Theme): string | null | "none" {
  if (!properties) return null;
  if (child(properties, "noFill")) return "none";
  const solid = child(properties, "solidFill");
  if (solid) return colorOf(solid, theme);
  const gradient = child(properties, "gradFill");
  const stop = path(gradient, "gsLst", "gs");
  if (stop) return colorOf(stop, theme);
  return null;
}

type Geometry = { toFrame: (emu: Emu) => Frame; scale: number };

function slideGeometry(pkg: Package): Geometry {
  const size = path(pkg.xml("ppt/presentation.xml"), "sldSz");
  const cx = numberAttribute(size, "cx") ?? 12192000;
  const cy = numberAttribute(size, "cy") ?? 6858000;
  const scale = Math.min(deckSlideWidth / cx, deckSlideHeight / cy);
  const offsetX = (deckSlideWidth - cx * scale) / 2;
  const offsetY = (deckSlideHeight - cy * scale) / 2;
  return {
    scale,
    toFrame: (emu) => ({
      x: Math.round(offsetX + emu.x * scale),
      y: Math.round(offsetY + emu.y * scale),
      w: Math.max(4, Math.round(emu.cx * scale)),
      h: Math.max(4, Math.round(emu.cy * scale)),
    }),
  };
}

function readXfrm(xfrm: Element | null): Emu | null {
  const off = child(xfrm, "off");
  const ext = child(xfrm, "ext");
  if (!off || !ext) return null;
  return {
    x: numberAttribute(off, "x") ?? 0,
    y: numberAttribute(off, "y") ?? 0,
    cx: numberAttribute(ext, "cx") ?? 0,
    cy: numberAttribute(ext, "cy") ?? 0,
  };
}

type Transform = (emu: Emu) => Emu;
const identity: Transform = (emu) => emu;

function groupTransform(group: Element, outer: Transform): Transform {
  const xfrm = path(group, "grpSpPr", "xfrm");
  const own = readXfrm(xfrm);
  const chOff = child(xfrm, "chOff");
  const chExt = child(xfrm, "chExt");
  if (!own || !chOff || !chExt) return outer;
  const cx0 = numberAttribute(chOff, "x") ?? 0;
  const cy0 = numberAttribute(chOff, "y") ?? 0;
  const cw = numberAttribute(chExt, "cx") || 1;
  const ch = numberAttribute(chExt, "cy") || 1;
  const sx = own.cx / cw;
  const sy = own.cy / ch;
  return (emu) =>
    outer({ x: own.x + (emu.x - cx0) * sx, y: own.y + (emu.y - cy0) * sy, cx: emu.cx * sx, cy: emu.cy * sy });
}

type Placeholder = { type: string; idx: string | null };

function placeholderOf(shape: Element): Placeholder | null {
  const ph = descendants(
    child(shape, "nvSpPr") ?? child(shape, "nvPicPr") ?? child(shape, "nvGraphicFramePr"),
    "ph",
  )[0];
  if (!ph) return null;
  return { type: attribute(ph, "type") ?? "body", idx: attribute(ph, "idx") };
}

function sameKind(a: string, b: string): boolean {
  const normal = (type: string) =>
    type === "ctrTitle" ? "title" : type === "subTitle" || type === "obj" ? "body" : type;
  return normal(a) === normal(b);
}

function findPlaceholder(root: Element | null, wanted: Placeholder): Element | null {
  const shapes = descendants(path(root, "cSld", "spTree"), "sp");
  const withPh = shapes.flatMap((shape) => {
    const ph = placeholderOf(shape);
    return ph ? [{ shape, ph }] : [];
  });
  if (wanted.idx !== null) {
    const byIdx = withPh.find((entry) => entry.ph.idx === wanted.idx);
    if (byIdx) return byIdx.shape;
  }
  return withPh.find((entry) => sameKind(entry.ph.type, wanted.type))?.shape ?? null;
}

type SlideContext = {
  pkg: Package;
  file: string;
  layout: string | null;
  master: string | null;
  theme: Theme;
  geometry: Geometry;
  number: number;
  elements: ImportedElement[];
  media: PptxMedia[];
  kept: PptxKept[];
};

function inheritedXfrm(context: SlideContext, ph: Placeholder | null): Emu | null {
  if (!ph) return null;
  for (const file of [context.layout, context.master]) {
    if (!file) continue;
    const shape = findPlaceholder(context.pkg.xml(file), ph);
    const xfrm = readXfrm(path(shape, "spPr", "xfrm"));
    if (xfrm) return xfrm;
  }
  return null;
}

function defaultSize(context: SlideContext, ph: Placeholder | null): number {
  const styles = path(context.pkg.xml(context.master ?? ""), "txStyles");
  const style = !ph
    ? child(styles, "otherStyle")
    : sameKind(ph.type, "title")
      ? child(styles, "titleStyle")
      : sameKind(ph.type, "body")
        ? child(styles, "bodyStyle")
        : child(styles, "otherStyle");
  const sz = numberAttribute(path(style, "lvl1pPr", "defRPr"), "sz");
  if (sz) return sz / 100;
  return ph && sameKind(ph.type, "title") ? 44 : 18;
}

function defaultColor(context: SlideContext, ph: Placeholder | null): string {
  const styles = path(context.pkg.xml(context.master ?? ""), "txStyles");
  const style = !ph
    ? child(styles, "otherStyle")
    : sameKind(ph.type, "title")
      ? child(styles, "titleStyle")
      : child(styles, "bodyStyle");
  const fill = path(style, "lvl1pPr", "defRPr", "solidFill");
  return colorOf(fill, context.theme) ?? `#${context.theme.get("tx1") ?? "000000"}`;
}

function pointsToPixels(points: number, geometry: Geometry): number {
  return Math.round(points * 12700 * geometry.scale * 10) / 10;
}

function escapeText(text: string): string {
  return text.replace(/[\\*[_]/g, (character) => `\\${character}`);
}

function safeLink(url: string): string | null {
  return /^(https?:|mailto:)/i.test(url) ? url : null;
}

type TextResult = {
  text: string;
  size: number | null;
  color: string | null;
  bold: boolean;
  align: "left" | "center" | "right";
};

function readText(body: Element | null, context: SlideContext, bulletsByDefault: boolean): TextResult {
  const lines: string[] = [];
  let size: number | null = null;
  let color: string | null = null;
  let align: TextResult["align"] = "left";
  let runs = 0;
  let boldRuns = 0;
  children(body, "p").forEach((paragraph, index) => {
    const pPr = child(paragraph, "pPr");
    if (index === 0) {
      const algn = attribute(pPr, "algn");
      align = algn === "ctr" ? "center" : algn === "r" ? "right" : "left";
    }
    const bullet = child(pPr, "buNone")
      ? false
      : child(pPr, "buChar") || child(pPr, "buAutoNum")
        ? true
        : bulletsByDefault;
    let line = "";
    for (const item of children(paragraph)) {
      if (item.localName === "br") {
        line += "\n";
        continue;
      }
      if (item.localName !== "r" && item.localName !== "fld") continue;
      const raw = textOf(child(item, "t"));
      if (!raw) continue;
      const rPr = child(item, "rPr");
      const sz = numberAttribute(rPr, "sz");
      if (size === null && sz) size = sz / 100;
      const runColor = colorOf(child(rPr, "solidFill"), context.theme);
      if (color === null && runColor) color = runColor;
      const bold = attribute(rPr, "b") === "1" || attribute(rPr, "b") === "true";
      const italic = attribute(rPr, "i") === "1" || attribute(rPr, "i") === "true";
      runs += 1;
      if (bold) boldRuns += 1;
      let piece = escapeText(raw);
      if (italic && piece.trim()) piece = `*${piece}*`;
      if (bold && piece.trim()) piece = `**${piece}**`;
      const linkId = relationId(child(rPr, "hlinkClick"));
      const link = linkId ? context.pkg.rels(context.file).get(linkId) : undefined;
      const href = link?.external ? safeLink(link.target) : null;
      if (href && raw.trim()) piece = `[${piece}](${href})`;
      line += piece;
    }
    const text = line.trim() ? line : "";
    if (!text && lines.length === 0) return;
    lines.push(bullet && text ? `- ${text.replace(/\n/g, "\n- ")}` : text);
  });
  const allBold = runs > 0 && boldRuns === runs;
  let text = lines.join("\n").replace(/\n+$/, "");
  if (allBold) text = text.replace(/\*\*([^*]+)\*\*/g, "$1");
  return { text: text.slice(0, maxTextLength), size, color, bold: allBold, align };
}

function anchorOf(body: Element | null): "top" | "middle" | "bottom" {
  const anchor = attribute(child(body, "bodyPr"), "anchor");
  return anchor === "ctr" ? "middle" : anchor === "b" ? "bottom" : "top";
}

function nameOf(shape: Element): string {
  const props = descendants(shape, "cNvPr")[0];
  return attribute(props, "descr") || attribute(props, "name") || "Element";
}

function addPicture(
  context: SlideContext,
  relFile: string,
  embed: string | null,
  frame: Frame,
  name: string,
  keptAs: "picture" | null,
): void {
  const rel = embed ? context.pkg.rels(relFile).get(embed) : undefined;
  const extension = rel?.target.split(".").pop()?.toLowerCase() ?? "";
  const mime = imageMimes[extension];
  const bytes = rel && !rel.external ? context.pkg.bytes(rel.target) : null;
  if (!mime || !bytes) {
    addPlaceholder(context, frame, name);
    return;
  }
  const key = rel?.target ?? `${context.number}-${context.elements.length}`;
  if (!context.media.some((item) => item.key === key)) {
    context.media.push({ key, name: rel?.target.split("/").pop() ?? "image", mime, bytes });
  }
  context.elements.push({
    kind: "image",
    frame,
    mediaKey: key,
    alt: name === "Element" ? "" : name.slice(0, 300),
    ...(keptAs ? { keptAs, label: name.slice(0, 120) } : {}),
  });
  if (keptAs) context.kept.push({ slide: context.number, name, as: "picture" });
}

function addPlaceholder(context: SlideContext, frame: Frame, name: string): void {
  context.elements.push({
    kind: "shape",
    shape: "rect",
    frame,
    fill: "#E9ECEF",
    stroke: "#ADB5BD",
    strokeWidth: 1,
    text: escapeText(name).slice(0, 200),
    size: 18,
    color: "#495057",
    align: "center",
    anchor: "middle",
    keptAs: "placeholder",
    label: name.slice(0, 120),
  });
  context.kept.push({ slide: context.number, name, as: "placeholder" });
}

function readShape(
  shape: Element,
  context: SlideContext,
  transform: Transform,
  origin: { x: number; y: number },
): void {
  const ph = placeholderOf(shape);
  const own = readXfrm(path(shape, "spPr", "xfrm"));
  const emu = own ? { ...own, x: own.x + origin.x, y: own.y + origin.y } : inheritedXfrm(context, ph);
  if (!emu) return;
  const frame = context.geometry.toFrame(transform(emu));
  const spPr = child(shape, "spPr");
  const body = child(shape, "txBody");
  const bulletsByDefault = Boolean(ph && sameKind(ph.type, "body") && ph.type !== "subTitle");
  const text = body ? readText(body, context, bulletsByDefault) : null;
  const style = child(shape, "style");
  const prst = attribute(child(spPr, "prstGeom"), "prst");
  const blip = path(spPr, "blipFill", "blip");
  if (blip) {
    addPicture(context, context.file, attribute(blip, "embed"), frame, nameOf(shape), null);
    return;
  }
  const declaredFill = fillColor(spPr, context.theme);
  const styleFill =
    attribute(child(style, "fillRef"), "idx") !== "0" ? colorOf(child(style, "fillRef"), context.theme) : null;
  const fill = declaredFill ?? styleFill ?? "none";
  const line = child(spPr, "ln");
  const styleLine = child(style, "lnRef");
  const styleLineColor = styleLine && attribute(styleLine, "idx") !== "0" ? colorOf(styleLine, context.theme) : null;
  const lineColor =
    line && child(line, "noFill") ? null : (colorOf(child(line, "solidFill"), context.theme) ?? styleLineColor);
  const lineWidth = lineColor
    ? Math.max(1, Math.round((numberAttribute(line, "w") ?? 12700) * context.geometry.scale * 10) / 10)
    : 0;
  const isTextBox = attribute(path(shape, "nvSpPr", "cNvSpPr"), "txBox") === "1" || Boolean(ph);
  const shapeType = shapeMap[prst ?? "rect"] ?? "rect";
  const sized = text?.size ?? defaultSize(context, ph);
  const textFields = text
    ? {
        text: text.text,
        size: Math.max(8, Math.min(200, pointsToPixels(sized, context.geometry))),
        color: text.color ?? defaultColor(context, ph),
        bold: text.bold,
        align: text.align,
        anchor: anchorOf(body),
      }
    : {};
  if ((isTextBox || (fill === "none" && !lineColor)) && shapeType !== "line") {
    if (!text?.text) return;
    if (fill !== "none" || lineColor) {
      context.elements.push({
        kind: "shape",
        shape: shapeType,
        frame,
        fill,
        stroke: lineColor ?? "none",
        strokeWidth: lineWidth,
        ...textFields,
      });
      return;
    }
    context.elements.push({ kind: "text", frame, ...textFields });
    return;
  }
  context.elements.push({
    kind: "shape",
    shape: shapeType,
    frame,
    fill: shapeType === "line" ? "none" : fill,
    stroke: lineColor ?? (shapeType === "line" ? `#${context.theme.get("tx1") ?? "000000"}` : "none"),
    strokeWidth: shapeType === "line" ? Math.max(lineWidth, 1) : lineWidth,
    ...textFields,
  });
}

function readTable(table: Element, frame: Frame): DeckTable | null {
  const rows = children(table, "tr").map((row) =>
    children(row, "tc").map((cell) =>
      children(child(cell, "txBody"), "p")
        .map((paragraph) => descendants(paragraph, "t").map(textOf).join(""))
        .join(" ")
        .trim()
        .slice(0, 300),
    ),
  );
  const [header, ...body] = rows;
  if (!header || header.length === 0 || frame.w <= 0) return null;
  const columns = Math.min(header.length, deckLimits.tableColumns);
  return {
    header: header.slice(0, columns).map((cell) => cell.slice(0, 120)),
    rows: body.slice(0, deckLimits.tableRows).map((row) => row.slice(0, columns)),
  };
}

function chartPoints(container: Element | null): string[] {
  const cache = descendants(container, "strCache")[0] ?? descendants(container, "numCache")[0];
  const count = numberAttribute(child(cache, "ptCount"), "val") ?? 0;
  const values = Array<string>(Math.min(count, 1000)).fill("");
  for (const point of children(cache, "pt")) {
    const index = numberAttribute(point, "idx") ?? -1;
    if (index >= 0 && index < values.length) values[index] = textOf(child(point, "v"));
  }
  return values;
}

function readChart(pkg: Package, file: string): DeckChart | null {
  const plot = path(pkg.xml(file), "chart", "plotArea");
  const kinds: Record<string, DeckChartType> = {
    barChart: "column",
    bar3DChart: "column",
    lineChart: "line",
    line3DChart: "line",
    areaChart: "line",
    area3DChart: "line",
    pieChart: "pie",
    pie3DChart: "pie",
    doughnutChart: "pie",
  };
  const chartElement = children(plot).find((item) => item.localName && item.localName in kinds);
  if (!chartElement?.localName) return null;
  let type = kinds[chartElement.localName] as DeckChartType;
  if (type === "column" && attribute(child(chartElement, "barDir"), "val") === "bar") type = "bar";
  const series = children(chartElement, "ser").slice(0, type === "pie" ? 1 : deckLimits.chartSeries);
  const first = series[0];
  if (!first) return null;
  const categories = chartPoints(child(first, "cat")).slice(0, deckLimits.chartCategories);
  if (categories.length === 0) return null;
  return {
    type,
    categories: categories.map((category, index) => (category || String(index + 1)).slice(0, 60)),
    series: series.map((item) => ({
      name: chartPoints(child(item, "tx"))[0]?.slice(0, 60) ?? "",
      values: categories.map((_, index) => {
        const value = Number(chartPoints(child(item, "val"))[index]);
        return Number.isFinite(value) ? value : 0;
      }),
    })),
    prefix: "",
    suffix: "",
  };
}

function readGraphicFrame(frameElement: Element, context: SlideContext, transform: Transform): void {
  const emu = readXfrm(child(frameElement, "xfrm"));
  if (!emu) return;
  const frame = context.geometry.toFrame(transform(emu));
  const data = path(frameElement, "graphic", "graphicData");
  const uri = attribute(data, "uri") ?? "";
  const name = nameOf(frameElement);
  if (uri.endsWith("/table")) {
    const table = readTable(child(data, "tbl") ?? descendants(data, "tbl")[0] ?? (data as Element), frame);
    if (table) context.elements.push({ kind: "table", frame, table });
    else addPlaceholder(context, frame, name);
    return;
  }
  if (uri.endsWith("/chart")) {
    const id = relationId(descendants(data, "chart")[0]);
    const rel = id ? context.pkg.rels(context.file).get(id) : undefined;
    const chart = rel ? readChart(context.pkg, rel.target) : null;
    if (chart) context.elements.push({ kind: "chart", frame, chart });
    else addPlaceholder(context, frame, name);
    return;
  }
  if (uri.endsWith("/diagram")) {
    const drawing = context.pkg.relOfType(context.file, "/diagramDrawing");
    const shapes = descendants(path(context.pkg.xml(drawing ?? ""), "spTree"), "sp");
    if (drawing && shapes.length > 0) {
      for (const shape of shapes) readShape(shape, context, transform, { x: emu.x, y: emu.y });
      return;
    }
    addPlaceholder(context, frame, name);
    return;
  }
  const fallbackPicture = descendants(data, "pic")[0];
  if (fallbackPicture) {
    addPicture(
      context,
      context.file,
      attribute(descendants(fallbackPicture, "blip")[0], "embed"),
      frame,
      name,
      "picture",
    );
    return;
  }
  addPlaceholder(context, frame, name);
}

function readTree(tree: Element | null, context: SlideContext, transform: Transform, onlyDecoration: boolean): void {
  for (const item of children(tree)) {
    if (context.elements.length >= deckLimitsElements * 2) return;
    switch (item.localName) {
      case "sp":
        if (onlyDecoration && placeholderOf(item)) break;
        readShape(item, context, transform, { x: 0, y: 0 });
        break;
      case "cxnSp":
        readShape(item, context, transform, { x: 0, y: 0 });
        break;
      case "pic": {
        if (onlyDecoration && placeholderOf(item)) break;
        const emu = readXfrm(path(item, "spPr", "xfrm"));
        if (!emu) break;
        const frame = context.geometry.toFrame(transform(emu));
        const video =
          descendants(child(item, "nvPicPr"), "videoFile")[0] ?? descendants(child(item, "nvPicPr"), "audioFile")[0];
        addPicture(
          context,
          context.file,
          attribute(descendants(item, "blip")[0], "embed"),
          frame,
          nameOf(item),
          video ? "picture" : null,
        );
        break;
      }
      case "graphicFrame":
        if (onlyDecoration) break;
        readGraphicFrame(item, context, transform);
        break;
      case "grpSp":
        readTree(item, context, groupTransform(item, transform), onlyDecoration);
        break;
      case "AlternateContent": {
        const fallback = child(item, "Fallback");
        const before = context.elements.length;
        readTree(fallback, context, transform, onlyDecoration);
        const added = context.elements.slice(before);
        for (const element of added) {
          if (element.kind === "image" && !element.keptAs) {
            element.keptAs = "picture";
            element.label = element.alt || "Element";
            context.kept.push({ slide: context.number, name: element.label, as: "picture" });
          }
        }
        break;
      }
      default:
        break;
    }
  }
}

function background(context: SlideContext): string | null {
  for (const file of [context.file, context.layout, context.master]) {
    if (!file) continue;
    const bg = path(context.pkg.xml(file), "cSld", "bg");
    if (!bg) continue;
    const properties = child(bg, "bgPr");
    if (properties) {
      const blip = path(properties, "blipFill", "blip");
      if (blip) {
        addPicture(
          { ...context, file },
          file,
          attribute(blip, "embed"),
          { x: 0, y: 0, w: deckSlideWidth, h: deckSlideHeight },
          "Background",
          null,
        );
        return null;
      }
      const color = fillColor(properties, context.theme);
      return color && color !== "none" ? color : null;
    }
    const reference = child(bg, "bgRef");
    if (reference) return colorOf(reference, context.theme);
  }
  return null;
}

function notesOf(pkg: Package, file: string): string {
  const notes = pkg.relOfType(file, "/notesSlide");
  if (!notes) return "";
  const body = descendants(path(pkg.xml(notes), "cSld", "spTree"), "sp").find(
    (shape) => placeholderOf(shape)?.type === "body",
  );
  return children(child(body ?? null, "txBody"), "p")
    .map((paragraph) => descendants(paragraph, "t").map(textOf).join(""))
    .join("\n")
    .trim()
    .slice(0, 10000);
}

const transitionExtras = new Set(["sndAc", "extLst"]);

function slideTransition(slide: Element | null): DeckTransition {
  const wrapped = children(slide, "AlternateContent").flatMap((item) => {
    const fallback = child(child(item, "Fallback"), "transition");
    return fallback ? [fallback] : [];
  });
  const transition = child(slide, "transition") ?? wrapped[0] ?? null;
  const effect = children(transition).find((item) => !transitionExtras.has(item.localName ?? ""))?.localName;
  if (!effect || effect === "cut") return "none";
  return effect === "push" || effect === "wipe" ? effect : "fade";
}

function isDark(color: string): boolean {
  const hex = color.replace("#", "");
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) return false;
  const [r, g, b] = [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.45;
}

function deckTitle(pkg: Package, fallback: string): string {
  const title = descendants(pkg.xml("docProps/core.xml"), "title")[0];
  const text = textOf(title).trim();
  return (text || fallback).slice(0, 200);
}

export function importPptx(bytes: Uint8Array, fileName: string): PptxImport {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".ppt") || lower.endsWith(".pps")) throw new PptxImportError("legacy");
  const pkg = new Package(unpack(bytes));
  const presentation = pkg.xml("ppt/presentation.xml");
  if (!presentation) throw new PptxImportError("unreadable");
  const geometry = slideGeometry(pkg);
  const rels = pkg.rels("ppt/presentation.xml");
  const files = children(child(presentation, "sldIdLst"), "sldId").flatMap((item) => {
    const target = rels.get(relationId(item) ?? "")?.target;
    return target ? [target] : [];
  });
  const slideFiles =
    files.length > 0 ? files : [...rels.values()].filter((rel) => rel.type.endsWith("/slide")).map((rel) => rel.target);
  if (slideFiles.length === 0) throw new PptxImportError("empty");
  const media: PptxMedia[] = [];
  const kept: PptxKept[] = [];
  const dropped = { slides: Math.max(0, slideFiles.length - deckLimits.slides), elements: 0 };
  const slides: ImportedSlide[] = slideFiles.slice(0, deckLimits.slides).map((file, index) => {
    const layout = pkg.relOfType(file, "/slideLayout");
    const master = layout ? pkg.relOfType(layout, "/slideMaster") : null;
    const context: SlideContext = {
      pkg,
      file,
      layout,
      master,
      theme: readTheme(pkg, master),
      geometry,
      number: index + 1,
      elements: [],
      media,
      kept,
    };
    const showMaster = attribute(pkg.xml(file), "showMasterSp") !== "0";
    const color = background(context);
    if (showMaster) {
      if (master) readTree(path(pkg.xml(master), "cSld", "spTree"), { ...context, file: master }, identity, true);
      if (layout) readTree(path(pkg.xml(layout), "cSld", "spTree"), { ...context, file: layout }, identity, true);
    }
    readTree(path(pkg.xml(file), "cSld", "spTree"), context, identity, false);
    if (context.elements.length > deckLimitsElements) {
      dropped.elements += context.elements.length - deckLimitsElements;
      context.elements = context.elements.slice(context.elements.length - deckLimitsElements);
    }
    return {
      background: color,
      notes: notesOf(pkg, file),
      transition: slideTransition(pkg.xml(file)),
      elements: context.elements,
    };
  });
  const dark = slides.filter((slide) => slide.background && isDark(slide.background)).length > slides.length / 2;
  return { title: deckTitle(pkg, fileName.replace(/\.[^.]+$/, "")), dark, slides, media, kept, dropped };
}
