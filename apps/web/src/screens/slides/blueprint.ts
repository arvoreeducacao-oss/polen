import {
  deckFramesBounds,
  deckLayoutItemCount,
  deckLayoutShowsFooter,
  deckPieceZ,
  type Deck,
  type DeckChart,
  type DeckElement,
  type DeckImage,
  type DeckPieceId,
  type DeckShapeType,
  type DeckSlide,
  type DeckTable,
} from "@polen/shared";

export const slideWidth = 1280;
export const slideHeight = 720;

export type Frame = { x: number; y: number; w: number; h: number };

export type TextRole =
  | "kicker"
  | "title"
  | "coverTitle"
  | "subtitle"
  | "body"
  | "columnHeading"
  | "columnBody"
  | "cardHeading"
  | "cardBody"
  | "number"
  | "numberLabel"
  | "quoteMark"
  | "quote"
  | "attribution"
  | "stepHeading"
  | "stepBody"
  | "footer"
  | "badge"
  | "free";

export type TextStyle = {
  size: number;
  weight: number;
  lineHeight: number;
  color: string;
  tracking: number;
  uppercase: boolean;
  minScale: number;
  gapAfter: number;
  paragraphGap: number;
  noWrap: boolean;
};

const baseStyle: TextStyle = {
  size: 20,
  weight: 400,
  lineHeight: 1.4,
  color: "text",
  tracking: 0,
  uppercase: false,
  minScale: 0.6,
  gapAfter: 0,
  paragraphGap: 0,
  noWrap: false,
};

function style(overrides: Partial<TextStyle>): TextStyle {
  return { ...baseStyle, ...overrides };
}

export const textStyles: Record<TextRole, TextStyle> = {
  kicker: style({
    size: 18,
    weight: 600,
    lineHeight: 1.3,
    color: "accent",
    tracking: 0.12,
    uppercase: true,
    minScale: 1,
    gapAfter: 14,
  }),
  title: style({ size: 50, weight: 650, lineHeight: 1.12, tracking: -0.02 }),
  coverTitle: style({ size: 72, weight: 680, lineHeight: 1.06, tracking: -0.025, minScale: 0.55, gapAfter: 22 }),
  subtitle: style({ size: 28, lineHeight: 1.35, color: "muted", minScale: 0.7 }),
  body: style({ size: 28, lineHeight: 1.42, paragraphGap: 12 }),
  columnHeading: style({ size: 30, weight: 600, lineHeight: 1.2, gapAfter: 12, minScale: 0.7 }),
  columnBody: style({ size: 22, lineHeight: 1.5, color: "muted", paragraphGap: 8, minScale: 0.55 }),
  cardHeading: style({ size: 26, weight: 600, lineHeight: 1.25, gapAfter: 10, minScale: 0.7 }),
  cardBody: style({ size: 21, lineHeight: 1.5, color: "muted", paragraphGap: 6, minScale: 0.55 }),
  number: style({
    size: 76,
    weight: 700,
    lineHeight: 1,
    color: "accent",
    tracking: -0.03,
    gapAfter: 14,
    minScale: 0.5,
    noWrap: true,
  }),
  numberLabel: style({ size: 21, lineHeight: 1.45, color: "muted" }),
  quoteMark: style({ size: 140, weight: 700, lineHeight: 1, color: "accent", minScale: 1 }),
  quote: style({ size: 46, weight: 500, lineHeight: 1.25, tracking: -0.01, gapAfter: 28, minScale: 0.55 }),
  attribution: style({ size: 24, lineHeight: 1.4, color: "muted", minScale: 0.8 }),
  stepHeading: style({ size: 21, weight: 650, lineHeight: 1.3, color: "accent", gapAfter: 8, minScale: 0.8 }),
  stepBody: style({ size: 20, lineHeight: 1.45, paragraphGap: 6, minScale: 0.55 }),
  footer: style({ size: 17, lineHeight: 1.3, color: "faint", minScale: 1 }),
  badge: style({ size: 20, weight: 600, lineHeight: 1, color: "accent", minScale: 1 }),
  free: style({ size: 24, lineHeight: 1.3, paragraphGap: 8, minScale: 0.5 }),
};

export type TextOverride = { size: number; weight: number; color: string };

export const slidePlaceholders = [
  "kicker",
  "title",
  "subtitle",
  "body",
  "heading",
  "text",
  "value",
  "label",
  "quote",
  "attribution",
  "step",
  "footer",
] as const;
export type SlidePlaceholder = (typeof slidePlaceholders)[number];

export type TextSpan = {
  path: string | null;
  role: TextRole;
  text: string;
  multiline: boolean;
  placeholder: SlidePlaceholder | null;
  optional: boolean;
  override?: TextOverride | null;
};

export function spanTextStyle(span: TextSpan): TextStyle {
  const base = textStyles[span.role];
  return span.override ? { ...base, ...span.override } : base;
}

export type TextAlign = "left" | "center" | "right";
export type TextAnchor = "top" | "middle" | "bottom";

export type SlideBlock = (
  | {
      kind: "text";
      key: string;
      frame: Frame;
      spans: TextSpan[];
      align: TextAlign;
      anchor: TextAnchor;
      group: string | null;
    }
  | { kind: "card"; key: string; frame: Frame }
  | { kind: "badge"; key: string; frame: Frame; label: string }
  | { kind: "rule"; key: string; frame: Frame }
  | { kind: "dot"; key: string; frame: Frame }
  | { kind: "image"; key: string; frame: Frame; image: DeckImage | null }
  | { kind: "table"; key: string; frame: Frame; table: DeckTable | null; pathPrefix?: string }
  | { kind: "chart"; key: string; frame: Frame; chart: DeckChart | null }
  | {
      kind: "shape";
      key: string;
      frame: Frame;
      shape: DeckShapeType;
      fill: string;
      stroke: string;
      strokeWidth: number;
    }
) & { owner?: string };

export type TextBlock = Extract<SlideBlock, { kind: "text" }>;

export type SlideBlueprint = {
  background: "background" | "sectionBackground";
  fill: string | null;
  blocks: SlideBlock[];
};

export type BlueprintOptions = {
  index: number;
  total: number;
  footer: string;
  editing: boolean;
};

export const deckFooterPath = "deck.footer";

const margin = 96;
const contentWidth = slideWidth - margin * 2;
const contentTop = 276;
const contentHeight = 340;
const headingFrame: Frame = { x: margin, y: 48, w: contentWidth, h: 204 };

function span(
  role: TextRole,
  path: string | null,
  text: string,
  placeholder: SlidePlaceholder | null,
  extra: Partial<Pick<TextSpan, "multiline" | "optional">> = {},
): TextSpan {
  return {
    role,
    path,
    text,
    placeholder,
    multiline: extra.multiline ?? false,
    optional: extra.optional ?? false,
    override: null,
  };
}

function text(
  key: string,
  frame: Frame,
  spans: TextSpan[],
  align: TextAlign = "left",
  anchor: TextAnchor = "top",
  group: string | null = null,
): TextBlock {
  return { kind: "text", key, frame, spans, align, anchor, group };
}

export const itemGroup = "items";

function rowItem(key: string, frame: Frame, spans: TextSpan[]): TextBlock {
  return text(key, frame, spans, "left", "top", itemGroup);
}

function heading(slide: DeckSlide, width = contentWidth): TextBlock {
  return text(
    "heading",
    { ...headingFrame, w: width },
    [
      span("kicker", "kicker", slide.kicker, "kicker", { optional: true }),
      span("title", "title", slide.title, "title"),
    ],
    "left",
    "bottom",
  );
}

function cover(slide: DeckSlide, align: TextAlign, withKicker: boolean): TextBlock {
  const spans = [
    span("coverTitle", "title", slide.title, "title"),
    span("subtitle", "subtitle", slide.subtitle, "subtitle", { optional: true }),
  ];
  if (withKicker) spans.unshift(span("kicker", "kicker", slide.kicker, "kicker", { optional: true }));
  return text("cover", { x: margin, y: 96, w: contentWidth, h: 528 }, spans, align, "middle");
}

function slotCount(slide: DeckSlide, editing: boolean): number {
  const capacity = deckLayoutItemCount[slide.layout] ?? 0;
  const filled = Math.min(slide.items.length, capacity);
  if (slide.layout === "two_columns" || slide.layout === "three_columns") return capacity;
  if (filled > 0) return filled;
  return editing ? 1 : 0;
}

function slotItem(slide: DeckSlide, slot: number, editing: boolean): DeckSlide["items"][number] | null {
  const item = slide.items[slot];
  if (item) return item;
  return editing && slot === slide.items.length ? { heading: "", body: "", value: "" } : null;
}

function columns(slide: DeckSlide, editing: boolean): SlideBlock[] {
  const count = slotCount(slide, editing);
  const gap = slide.layout === "three_columns" ? 28 : 64;
  const width = (contentWidth - gap * (count - 1)) / count;
  const blocks: SlideBlock[] = [];
  for (let slot = 0; slot < count; slot += 1) {
    const item = slotItem(slide, slot, editing);
    if (!item) continue;
    const x = margin + slot * (width + gap);
    const path = `items.${slot + 1}`;
    if (slide.layout === "three_columns") {
      const card: Frame = { x, y: contentTop, w: width, h: contentHeight };
      blocks.push({ kind: "card", key: `card-${slot}`, frame: card });
      blocks.push({
        kind: "badge",
        key: `badge-${slot}`,
        frame: { x: x + 28, y: contentTop + 28, w: 44, h: 44 },
        label: String(slot + 1),
      });
      blocks.push(
        rowItem(`item-${slot}`, { x: x + 28, y: contentTop + 92, w: width - 56, h: contentHeight - 92 - 24 }, [
          span("cardHeading", `${path}.heading`, item.heading, "heading"),
          span("cardBody", `${path}.body`, item.body, "text", { multiline: true }),
        ]),
      );
    } else {
      blocks.push(
        rowItem(`item-${slot}`, { x, y: contentTop, w: width, h: contentHeight }, [
          span("columnHeading", `${path}.heading`, item.heading, "heading"),
          span("columnBody", `${path}.body`, item.body, "text", { multiline: true }),
        ]),
      );
    }
  }
  return blocks;
}

function bigNumbers(slide: DeckSlide, editing: boolean): SlideBlock[] {
  const count = slotCount(slide, editing);
  if (count === 0) return [];
  const gap = 40;
  const width = (contentWidth - gap * (count - 1)) / count;
  const blocks: SlideBlock[] = [];
  for (let slot = 0; slot < count; slot += 1) {
    const item = slotItem(slide, slot, editing);
    if (!item) continue;
    blocks.push(
      rowItem(`item-${slot}`, { x: margin + slot * (width + gap), y: contentTop + 24, w: width, h: 300 }, [
        span("number", `items.${slot + 1}.value`, item.value, "value"),
        span("numberLabel", `items.${slot + 1}.body`, item.body, "label", { multiline: true }),
      ]),
    );
  }
  return blocks;
}

function timeline(slide: DeckSlide, editing: boolean): SlideBlock[] {
  const count = slotCount(slide, editing);
  if (count === 0) return [];
  const step = contentWidth / count;
  const blocks: SlideBlock[] = [{ kind: "rule", key: "rule", frame: { x: margin, y: 318, w: contentWidth, h: 3 } }];
  for (let slot = 0; slot < count; slot += 1) {
    const item = slotItem(slide, slot, editing);
    if (!item) continue;
    const x = margin + slot * step;
    blocks.push({ kind: "dot", key: `dot-${slot}`, frame: { x, y: 308, w: 22, h: 22 } });
    blocks.push(
      rowItem(`item-${slot}`, { x, y: 352, w: step - 24, h: 264 }, [
        span("stepHeading", `items.${slot + 1}.heading`, item.heading, "step"),
        span("stepBody", `items.${slot + 1}.body`, item.body, "text", { multiline: true }),
      ]),
    );
  }
  return blocks;
}

function footerBlocks(slide: DeckSlide, options: BlueprintOptions): SlideBlock[] {
  if (!deckLayoutShowsFooter(slide.layout)) return [];
  const blocks: SlideBlock[] = [];
  if (options.footer || options.editing) {
    blocks.push(
      text("footer", { x: margin, y: 650, w: 760, h: 30 }, [
        span("footer", deckFooterPath, options.footer, "footer", { optional: true }),
      ]),
    );
  }
  blocks.push(
    text(
      "page",
      { x: slideWidth - margin - 200, y: 650, w: 200, h: 30 },
      [span("footer", null, `${options.index + 1} / ${options.total}`, null)],
      "right",
    ),
  );
  return blocks;
}

function layoutBlocks(slide: DeckSlide, options: BlueprintOptions): SlideBlock[] {
  const content: Frame = { x: margin, y: contentTop, w: contentWidth, h: contentHeight };
  switch (slide.layout) {
    case "title":
    case "section":
      return [cover(slide, "left", true)];
    case "closing":
      return [cover(slide, "center", false)];
    case "bullets":
      return [heading(slide), text("body", content, [span("body", "body", slide.body, "body", { multiline: true })])];
    case "two_columns":
    case "three_columns":
      return [heading(slide), ...columns(slide, options.editing)];
    case "big_numbers":
      return [heading(slide), ...bigNumbers(slide, options.editing)];
    case "timeline":
      return [heading(slide), ...timeline(slide, options.editing)];
    case "quote":
      return [
        text("quote-mark", { x: margin - 6, y: 72, w: 200, h: 130 }, [span("quoteMark", null, "“", null)]),
        text(
          "quote",
          { x: margin, y: 190, w: contentWidth, h: 420 },
          [
            span("quote", "body", slide.body, "quote", { multiline: true }),
            span("attribution", "subtitle", slide.subtitle, "attribution", { optional: true }),
          ],
          "left",
          "top",
        ),
      ];
    case "image_text": {
      const half = 520;
      return [
        heading(slide, half),
        text("body", { x: margin, y: contentTop, w: half, h: contentHeight }, [
          span("body", "body", slide.body, "body", { multiline: true }),
        ]),
        {
          kind: "image",
          key: "image",
          frame: { x: slideWidth - margin - half, y: 72, w: half, h: 544 },
          image: slide.image ?? null,
        },
      ];
    }
    case "table":
      return [heading(slide), { kind: "table", key: "table", frame: content, table: slide.table ?? null }];
    case "chart":
      return [heading(slide), { kind: "chart", key: "chart", frame: content, chart: slide.chart ?? null }];
    case "free":
      return [];
  }
}

export function blockPiece(key: string): DeckPieceId | null {
  if (["heading", "cover", "body", "image", "table", "chart", "rule"].includes(key)) return key as DeckPieceId;
  if (key === "quote" || key === "quote-mark") return "quote";
  const slot = key.match(/^(?:card|badge|item|dot)-(\d)$/);
  return slot ? (`items.${Number(slot[1]) + 1}` as DeckPieceId) : null;
}

export const framesBounds: (frames: readonly Frame[]) => Frame = deckFramesBounds;

function mapFrame(frame: Frame, from: Frame, to: Frame): Frame {
  const scaleX = from.w > 0 ? to.w / from.w : 1;
  const scaleY = from.h > 0 ? to.h / from.h : 1;
  return {
    x: to.x + (frame.x - from.x) * scaleX,
    y: to.y + (frame.y - from.y) * scaleY,
    w: frame.w * scaleX,
    h: frame.h * scaleY,
  };
}

function placeLayoutBlocks(slide: DeckSlide, blocks: SlideBlock[]): SlideBlock[] {
  const owned = blocks.map((block) => ({ ...block, owner: blockPiece(block.key) ?? undefined }));
  const natural = new Map<string, Frame>();
  for (const piece of new Set(owned.map((block) => block.owner).filter((owner) => owner !== undefined))) {
    natural.set(piece, framesBounds(owned.filter((block) => block.owner === piece).map((block) => block.frame)));
  }
  return owned.map((block) => {
    const target = block.owner ? slide.placements[block.owner as DeckPieceId]?.frame : undefined;
    const from = block.owner ? natural.get(block.owner) : undefined;
    return target && from ? { ...block, frame: mapFrame(block.frame, from, target) } : block;
  });
}

const shapeTextInset = 14;

function elementBlocks(element: DeckElement, editing: boolean): SlideBlock[] {
  const key = `el-${element.id}`;
  const owner = element.id;
  const freeText = (frame: Frame): SlideBlock => ({
    ...text(
      key + (element.kind === "shape" ? "-text" : ""),
      frame,
      [
        {
          ...span("free", `elements.${element.id}.text`, element.text, "text", {
            multiline: true,
            optional: element.kind === "shape",
          }),
          override: { size: element.size, weight: element.bold ? 700 : 400, color: element.color },
        },
      ],
      element.align,
      element.anchor,
    ),
    owner,
  });
  switch (element.kind) {
    case "text":
      return [freeText(element.frame)];
    case "shape": {
      const blocks: SlideBlock[] = [
        {
          kind: "shape",
          key,
          frame: element.frame,
          shape: element.shape,
          fill: element.fill,
          stroke: element.stroke,
          strokeWidth: element.strokeWidth,
          owner,
        },
      ];
      const room = element.frame.w > shapeTextInset * 3 && element.frame.h > shapeTextInset * 3;
      if (element.shape !== "line" && room && (element.text || editing)) {
        const inset = shapeTextInset;
        blocks.push(
          freeText({
            x: element.frame.x + inset,
            y: element.frame.y + inset,
            w: element.frame.w - inset * 2,
            h: element.frame.h - inset * 2,
          }),
        );
      }
      return blocks;
    }
    case "image":
      return [{ kind: "image", key, frame: element.frame, image: element.image ?? null, owner }];
    case "table":
      return [
        {
          kind: "table",
          key,
          frame: element.frame,
          table: element.table ?? null,
          pathPrefix: `elements.${element.id}.`,
          owner,
        },
      ];
    case "chart":
      return [{ kind: "chart", key, frame: element.frame, chart: element.chart ?? null, owner }];
  }
}

const footerLayer = 1_000_000;

export function slideBlueprint(slide: DeckSlide, options: BlueprintOptions): SlideBlueprint {
  const layers = new Map<string, number>(slide.elements.map((element) => [element.id, element.z]));
  const layerOf = (block: SlideBlock): number => {
    if (!block.owner) return footerLayer;
    return layers.get(block.owner) ?? deckPieceZ(slide, block.owner as DeckPieceId);
  };
  const blocks = [
    ...placeLayoutBlocks(slide, layoutBlocks(slide, options)),
    ...slide.elements.flatMap((element) => elementBlocks(element, options.editing)),
    ...footerBlocks(slide, options),
  ];
  const ordered = blocks
    .map((block, index) => ({ block, index, layer: layerOf(block) }))
    .sort((a, b) => a.layer - b.layer || a.index - b.index)
    .map((entry) => entry.block);
  return {
    background: slide.layout === "section" ? "sectionBackground" : "background",
    fill: slide.background ?? null,
    blocks: ordered,
  };
}

export function deckBlueprints(deck: Deck, editing = false): SlideBlueprint[] {
  return deck.slides.map((slide, index) =>
    slideBlueprint(slide, { index, total: deck.slides.length, footer: deck.footer, editing }),
  );
}

export function visibleSpans(block: TextBlock, editing: boolean): TextSpan[] {
  return editing ? block.spans : block.spans.filter((item) => item.text.trim().length > 0);
}

export function blockMinScale(block: TextBlock): number {
  return Math.min(...block.spans.map((item) => spanTextStyle(item).minScale));
}

export type FitEntry = { key: string; group: string | null; scale: number };

export function alignGroupScales(entries: FitEntry[]): Map<string, number> {
  const smallest = new Map<string, number>();
  for (const entry of entries) {
    if (entry.group === null) continue;
    smallest.set(entry.group, Math.min(smallest.get(entry.group) ?? 1, entry.scale));
  }
  return new Map(
    entries.map((entry) => [
      entry.key,
      entry.group === null ? entry.scale : (smallest.get(entry.group) ?? entry.scale),
    ]),
  );
}
