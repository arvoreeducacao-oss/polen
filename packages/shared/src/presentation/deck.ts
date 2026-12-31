import { z } from "zod";
import { brand } from "../brand.ts";

export const deckSchemaVersion = 1;

export const deckLayouts = [
  "title",
  "section",
  "bullets",
  "two_columns",
  "three_columns",
  "big_numbers",
  "quote",
  "image_text",
  "table",
  "chart",
  "timeline",
  "closing",
  "free",
] as const;
export const DeckLayout = z.enum(deckLayouts);
export type DeckLayout = z.infer<typeof DeckLayout>;

export const deckThemes = ["moss", "paper", "ocean", "graphite"] as const;
export const DeckThemeName = z.enum(deckThemes);
export type DeckThemeName = z.infer<typeof DeckThemeName>;

export const deckTransitions = ["none", "fade", "push", "wipe"] as const;
export const DeckTransition = z
  .enum(deckTransitions)
  .describe(
    "How the slide comes in when presenting: none, fade, push (the slide pushes the previous one out to the left) or wipe (it is revealed from left to right).",
  );
export type DeckTransition = z.infer<typeof DeckTransition>;

export const deckChartTypes = ["column", "bar", "line", "pie"] as const;
export const DeckChartType = z.enum(deckChartTypes);
export type DeckChartType = z.infer<typeof DeckChartType>;

export const deckLimits = {
  slides: 100,
  items: 6,
  tableColumns: 8,
  tableRows: 20,
  chartCategories: 24,
  chartSeries: 6,
} as const;

export const deckSlideFields = ["kicker", "title", "subtitle", "body", "items", "table", "chart", "image"] as const;
export type DeckSlideField = (typeof deckSlideFields)[number];

export const deckLayoutFields: Record<DeckLayout, readonly DeckSlideField[]> = {
  title: ["kicker", "title", "subtitle"],
  section: ["kicker", "title", "subtitle"],
  bullets: ["kicker", "title", "body"],
  two_columns: ["kicker", "title", "items"],
  three_columns: ["kicker", "title", "items"],
  big_numbers: ["kicker", "title", "items"],
  quote: ["body", "subtitle"],
  image_text: ["kicker", "title", "body", "image"],
  table: ["kicker", "title", "table"],
  chart: ["kicker", "title", "chart"],
  timeline: ["kicker", "title", "items"],
  closing: ["title", "subtitle"],
  free: [],
};

export const deckLayoutItemCount: Partial<Record<DeckLayout, number>> = {
  two_columns: 2,
  three_columns: 3,
  big_numbers: 4,
  timeline: 6,
};

export const deckSlideIdPattern = /^s_[0-9a-z]{4,32}$/;
export const DeckSlideId = z.string().regex(deckSlideIdPattern);

export const deckFileIdPattern = /^file_[0-9a-z]{16}$/;

export const deckSlideWidth = 1280;
export const deckSlideHeight = 720;

export const DeckFrame = z.object({
  x: z
    .number()
    .min(-deckSlideWidth)
    .max(deckSlideWidth * 2)
    .describe("Left edge, in pixels of a 1280 x 720 slide."),
  y: z
    .number()
    .min(-deckSlideHeight)
    .max(deckSlideHeight * 2)
    .describe("Top edge, in pixels of a 1280 x 720 slide."),
  w: z
    .number()
    .min(4)
    .max(deckSlideWidth * 2)
    .describe("Width in pixels."),
  h: z
    .number()
    .min(4)
    .max(deckSlideHeight * 2)
    .describe("Height in pixels."),
});
export type DeckFrame = z.infer<typeof DeckFrame>;

export const deckPieceIds = [
  "heading",
  "cover",
  "body",
  "quote",
  "image",
  "table",
  "chart",
  "rule",
  "items.1",
  "items.2",
  "items.3",
  "items.4",
  "items.5",
  "items.6",
] as const;
export const DeckPieceId = z.enum(deckPieceIds);
export type DeckPieceId = z.infer<typeof DeckPieceId>;

export const DeckPlacement = z.object({
  frame: DeckFrame.optional(),
  z: z.number().int().min(-10000).max(10000).optional(),
});
export type DeckPlacement = z.infer<typeof DeckPlacement>;

export const deckColorNames = [
  "text",
  "muted",
  "faint",
  "accent",
  "accentSoft",
  "onAccent",
  "surface",
  "background",
  "line",
] as const;
export const deckColorPattern = new RegExp(`^(none|${deckColorNames.join("|")}|#[0-9a-fA-F]{6})$`);
export const DeckColor = z
  .string()
  .regex(deckColorPattern)
  .describe(`A theme color (${deckColorNames.join(", ")}), none, or a hex color such as #805800.`);
export type DeckColor = z.infer<typeof DeckColor>;

export const deckElementKinds = ["text", "shape", "image", "table", "chart"] as const;
export const DeckElementKind = z.enum(deckElementKinds);
export type DeckElementKind = z.infer<typeof DeckElementKind>;

export const deckShapeTypes = ["rect", "rounded", "ellipse", "triangle", "arrow", "line"] as const;
export const DeckShapeType = z.enum(deckShapeTypes);
export type DeckShapeType = z.infer<typeof DeckShapeType>;

export const deckElementIdPattern = /^e_[0-9a-z]{4,32}$/;
export const DeckElementId = z.string().regex(deckElementIdPattern);

export const deckTextAligns = ["left", "center", "right"] as const;
export const deckTextAnchors = ["top", "middle", "bottom"] as const;

export const DeckItem = z.object({
  heading: z
    .string()
    .max(160)
    .default("")
    .describe("Column heading, or the date or step name on a timeline. Inline Markdown allowed."),
  body: z.string().max(1000).default("").describe("Column text, or the label under a big number."),
  value: z.string().max(32).default("").describe("big_numbers only: the figure, such as $2.4M or 45 days."),
});
export type DeckItem = z.infer<typeof DeckItem>;

export const DeckTable = z
  .object({
    header: z.array(z.string().max(120)).min(1).max(deckLimits.tableColumns).describe("Column names."),
    rows: z
      .array(z.array(z.string().max(300)).max(deckLimits.tableColumns))
      .max(deckLimits.tableRows)
      .default([])
      .describe("Rows of cells, each with at most as many cells as the header."),
  })
  .superRefine((table, context) => {
    table.rows.forEach((row, index) => {
      if (row.length > table.header.length) {
        context.addIssue({
          code: "custom",
          path: ["rows", index],
          message: `has ${row.length} cells but the header has ${table.header.length}`,
        });
      }
    });
  })
  .transform((table) => ({
    header: table.header,
    rows: table.rows.map((row) => [...row, ...Array<string>(Math.max(0, table.header.length - row.length)).fill("")]),
  }));
export type DeckTable = z.infer<typeof DeckTable>;

export const DeckChartSeries = z.object({
  name: z.string().max(60).default(""),
  values: z.array(z.number()).max(deckLimits.chartCategories),
});
export type DeckChartSeries = z.infer<typeof DeckChartSeries>;

export const DeckChart = z
  .object({
    type: DeckChartType.default("column").describe(
      "column: vertical bars. bar: horizontal bars. line: a trend. pie: shares of one total.",
    ),
    categories: z
      .array(z.string().max(60))
      .min(1)
      .max(deckLimits.chartCategories)
      .describe("Labels along the axis, or the slices of a pie."),
    series: z
      .array(DeckChartSeries)
      .min(1)
      .max(deckLimits.chartSeries)
      .describe("Each series has one number per category, in the same order."),
    prefix: z.string().max(8).default("").describe("Shown before each value, such as $."),
    suffix: z.string().max(8).default("").describe("Shown after each value, such as % or M."),
  })
  .superRefine((chart, context) => {
    chart.series.forEach((series, index) => {
      if (series.values.length !== chart.categories.length) {
        context.addIssue({
          code: "custom",
          path: ["series", index, "values"],
          message: `has ${series.values.length} values for ${chart.categories.length} categories`,
        });
      }
    });
    if (chart.type === "pie" && chart.series.length > 1) {
      context.addIssue({ code: "custom", path: ["series"], message: "a pie chart takes one series" });
    }
  });
export type DeckChart = z.infer<typeof DeckChart>;

export const DeckImageFit = z.enum(["cover", "contain"]);
export type DeckImageFit = z.infer<typeof DeckImageFit>;

const imageAlt = z.string().max(300).default("").describe("What the image shows, for people who cannot see it.");

export const DeckImage = z.object({
  fileId: z
    .string()
    .regex(deckFileIdPattern)
    .describe(`The id of a file stored in ${brand.name}, such as file_0123456789abcdef.`),
  alt: imageAlt,
  fit: DeckImageFit.default("cover"),
});
export type DeckImage = z.infer<typeof DeckImage>;

export const deckImageArtifactIdPattern = /^art_[0-9a-z]{4,40}$/;

export const DeckImageInput = z
  .object({
    artifactId: z
      .string()
      .regex(deckImageArtifactIdPattern)
      .optional()
      .describe("The id of an image artifact from this conversation, such as art_abc123. Use it for a new image."),
    fileId: z
      .string()
      .regex(deckFileIdPattern)
      .optional()
      .describe("Only to keep an image the slide already has: its file id as the outline shows it."),
    alt: imageAlt,
    fit: DeckImageFit.default("cover"),
  })
  .refine((image) => image.artifactId !== undefined || image.fileId !== undefined, {
    message: "needs artifactId or fileId",
  });
export type DeckImageInput = z.input<typeof DeckImageInput>;

const elementFields = {
  text: z
    .string()
    .max(4000)
    .describe("text: the words. shape: words inside the shape. Inline Markdown and '- ' bullets allowed."),
  size: z.number().min(8).max(200).describe("Font size in pixels of the 1280 x 720 slide. Body text is 24 to 28."),
  color: DeckColor.describe("Text color: a theme color or a hex color."),
  bold: z.boolean().describe("Bold text."),
  align: z.enum(deckTextAligns).describe("Horizontal text alignment."),
  anchor: z.enum(deckTextAnchors).describe("Vertical text alignment inside the frame."),
  shape: DeckShapeType.describe("shape only: rect, rounded, ellipse, triangle, arrow (pointing right) or line."),
  fill: DeckColor.describe("shape only: fill color, or none."),
  stroke: DeckColor.describe("shape only: border color, or none."),
  strokeWidth: z.number().min(0).max(24).describe("shape only: border width in pixels."),
};

export const DeckElement = z
  .object({
    id: DeckElementId,
    kind: DeckElementKind,
    frame: DeckFrame,
    z: z.number().int().min(-10000).max(10000).default(0),
    text: elementFields.text.default(""),
    size: elementFields.size.default(24),
    color: elementFields.color.default("text"),
    bold: elementFields.bold.default(false),
    align: elementFields.align.default("left"),
    anchor: elementFields.anchor.default("top"),
    shape: elementFields.shape.default("rect"),
    fill: elementFields.fill.default("accentSoft"),
    stroke: elementFields.stroke.default("none"),
    strokeWidth: elementFields.strokeWidth.default(0),
    image: DeckImage.optional(),
    table: DeckTable.optional(),
    chart: DeckChart.optional(),
    keptAs: z.enum(["picture", "placeholder"]).optional(),
    label: z.string().max(120).optional(),
  })
  .superRefine((element, context) => {
    if (element.kind === "image" && !element.image)
      context.addIssue({ code: "custom", path: ["image"], message: "is needed for an image" });
    if (element.kind === "table" && !element.table)
      context.addIssue({ code: "custom", path: ["table"], message: "is needed for a table" });
    if (element.kind === "chart" && !element.chart)
      context.addIssue({ code: "custom", path: ["chart"], message: "is needed for a chart" });
  });
export type DeckElement = z.infer<typeof DeckElement>;

export const DeckElementPatch = z
  .object({
    frame: DeckFrame,
    ...elementFields,
    image: DeckImageInput,
    table: DeckTable,
    chart: DeckChart,
  })
  .partial();
export type DeckElementPatch = z.input<typeof DeckElementPatch>;

export const DeckElementInput = DeckElementPatch.extend({
  kind: DeckElementKind.describe(
    "text: a text box. shape: a shape, with optional text inside. image: a picture. table and chart: a table or a chart anywhere on the slide.",
  ),
  frame: DeckFrame,
});
export type DeckElementInput = z.input<typeof DeckElementInput>;

export const deckLimitsElements = 40;

export const deckThemeBackground = "theme";

export const DeckSlideBackground = z
  .string()
  .regex(new RegExp(`^(${deckThemeBackground}|${deckColorNames.join("|")}|#[0-9a-fA-F]{6})$`))
  .describe(
    `The color behind the slide: a theme color (${deckColorNames.join(", ")}) or a hex color such as #1F3A5F. ${deckThemeBackground} gives the slide the theme's own background again.`,
  );

const layoutHelp = [
  "title: opening slide, uses kicker, title and subtitle.",
  "section: divider between parts, uses kicker, title and subtitle.",
  "bullets: title and body, with one '- ' line per point.",
  "two_columns and three_columns: title and one item per column, with heading and body.",
  "big_numbers: title and up to four items, each with value and body as its label.",
  "quote: body is the quote and subtitle says who said it.",
  "image_text: title, body and image.",
  "table: title and table.",
  "chart: title and chart.",
  "timeline: title and up to six items, heading is the date or step and body what happens.",
  "closing: last slide, uses title and subtitle.",
  "free: no layout pieces, only elements placed by position.",
].join(" ");

const slideFieldSchemas = {
  layout: DeckLayout.describe(layoutHelp),
  kicker: z.string().max(80).describe("Small label above the title, such as 'Q3 sales kickoff'."),
  title: z.string().max(300).describe("The slide headline. Inline Markdown allowed: **bold**, *italic*, [link](url)."),
  subtitle: z.string().max(600).describe("Line under the title on title, section and closing slides."),
  body: z
    .string()
    .max(4000)
    .describe(
      "Text of the slide. One paragraph per line; start a line with '- ' for a bullet. Inline Markdown allowed.",
    ),
  items: z.array(DeckItem).max(deckLimits.items).describe("Columns, big numbers or timeline steps."),
  table: DeckTable,
  chart: DeckChart,
  image: DeckImageInput,
  notes: z.string().max(10000).describe("Speaker notes: what to say on this slide. The audience does not see them."),
  transition: DeckTransition,
  background: DeckSlideBackground,
};

export const DeckSlide = z.object({
  id: DeckSlideId,
  layout: slideFieldSchemas.layout,
  kicker: slideFieldSchemas.kicker.default(""),
  title: slideFieldSchemas.title.default(""),
  subtitle: slideFieldSchemas.subtitle.default(""),
  body: slideFieldSchemas.body.default(""),
  items: slideFieldSchemas.items.default([]),
  table: slideFieldSchemas.table.optional(),
  chart: slideFieldSchemas.chart.optional(),
  image: DeckImage.optional(),
  notes: slideFieldSchemas.notes.default(""),
  transition: slideFieldSchemas.transition.default("none"),
  background: DeckColor.optional(),
  placements: z.partialRecord(DeckPieceId, DeckPlacement).default({}),
  elements: z.array(DeckElement).max(deckLimitsElements).default([]),
});
export type DeckSlide = z.infer<typeof DeckSlide>;

export const DeckSlideInput = DeckSlide.omit({ id: true, placements: true, elements: true }).extend({
  image: DeckImageInput.optional(),
  elements: z
    .array(DeckElementInput)
    .max(deckLimitsElements)
    .optional()
    .describe(
      "Free elements placed by position, on top of the layout. Use the free layout for a slide made only of them.",
    ),
});
export type DeckSlideInput = z.input<typeof DeckSlideInput>;

export const DeckSlidePatch = z.object(slideFieldSchemas).partial();
export type DeckSlidePatch = z.input<typeof DeckSlidePatch>;

export const deckFooterSchema = z
  .string()
  .max(120)
  .describe("Small text at the bottom of the content slides, such as 'Northwind · July 8'.");

export const Deck = z
  .object({
    schemaVersion: z.literal(deckSchemaVersion),
    theme: DeckThemeName.default("moss"),
    footer: deckFooterSchema.default(""),
    slides: z.array(DeckSlide).min(1).max(deckLimits.slides),
  })
  .superRefine((deck, context) => {
    const seen = new Set<string>();
    deck.slides.forEach((slide, index) => {
      if (seen.has(slide.id)) {
        context.addIssue({ code: "custom", path: ["slides", index, "id"], message: "is used by another slide" });
      }
      seen.add(slide.id);
      const elementIds = new Set<string>();
      slide.elements.forEach((element, at) => {
        if (elementIds.has(element.id)) {
          context.addIssue({
            code: "custom",
            path: ["slides", index, "elements", at, "id"],
            message: "is used by another element",
          });
        }
        elementIds.add(element.id);
      });
    });
  });
export type Deck = z.infer<typeof Deck>;

export const DeckInput = z.object({
  theme: DeckThemeName.optional().describe(
    "moss: the default, light with honey, the app's own look. paper: warm and quiet. ocean: light with blue. graphite: dark, with honey.",
  ),
  footer: deckFooterSchema.optional(),
  slides: z.array(DeckSlideInput).min(1).max(deckLimits.slides),
});
export type DeckInput = z.input<typeof DeckInput>;

export class DeckError extends Error {
  override name = "DeckError";
}

export function deckIssuePath(path: readonly PropertyKey[]): string[] {
  return path.map((part) => (typeof part === "number" ? String(part + 1) : String(part)));
}

function describePath(path: readonly PropertyKey[]): string {
  const parts = deckIssuePath(path);
  if (parts[0] === "slides" && parts.length >= 2) {
    const rest = parts.slice(2).join(".");
    return rest ? `slide ${parts[1]}, ${rest}` : `slide ${parts[1]}`;
  }
  return parts.join(".") || "deck";
}

export type DeckIssueList = { issues: readonly { path: readonly PropertyKey[]; message: string }[] };

export function describeDeckIssues(error: DeckIssueList, prefix?: string): string {
  const issues = error.issues
    .slice(0, 5)
    .map((issue) => `${describePath(issue.path)}: ${issue.message}`)
    .join("; ");
  return prefix ? `${prefix} ${issues}` : issues;
}

export function validateDeck(value: unknown): Deck {
  const parsed = Deck.safeParse(value);
  if (!parsed.success) throw new DeckError(describeDeckIssues(parsed.error, "Invalid presentation."));
  return parsed.data;
}

export function parseDeck(content: string): Deck {
  let raw: unknown;
  try {
    raw = JSON.parse(content);
  } catch {
    throw new DeckError("The presentation is not valid JSON.");
  }
  return validateDeck(raw);
}

export function serializeDeck(deck: Deck): string {
  return JSON.stringify(deck);
}

const slideIdAlphabet = "0123456789abcdefghijkmnpqrstuvwxyz";

export function newDeckSlideId(): string {
  const bytes = new Uint8Array(10);
  globalThis.crypto.getRandomValues(bytes);
  let body = "";
  for (const byte of bytes) body += slideIdAlphabet[byte % slideIdAlphabet.length];
  return `s_${body}`;
}

export function newDeckElementId(): string {
  const bytes = new Uint8Array(10);
  globalThis.crypto.getRandomValues(bytes);
  let body = "";
  for (const byte of bytes) body += slideIdAlphabet[byte % slideIdAlphabet.length];
  return `e_${body}`;
}

export function deckSlidePieces(slide: DeckSlide): DeckPieceId[] {
  const items = (count: number): DeckPieceId[] => deckPieceIds.filter((id) => id.startsWith("items.")).slice(0, count);
  const capacity = deckLayoutItemCount[slide.layout] ?? 0;
  const filled = Math.min(slide.items.length, capacity);
  switch (slide.layout) {
    case "title":
    case "section":
    case "closing":
      return ["cover"];
    case "bullets":
      return ["heading", "body"];
    case "two_columns":
    case "three_columns":
      return ["heading", ...items(capacity)];
    case "big_numbers":
      return ["heading", ...items(filled)];
    case "timeline":
      return ["heading", "rule", ...items(filled)];
    case "quote":
      return ["quote"];
    case "image_text":
      return ["heading", "body", "image"];
    case "table":
      return ["heading", "table"];
    case "chart":
      return ["heading", "chart"];
    case "free":
      return [];
  }
}

function plainSlideText(text: string): string {
  return text
    .replace(/[*_`#>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function deckSlideTitle(slide: DeckSlide): string {
  return plainSlideText(slide.title || slide.kicker || slide.subtitle);
}

export function deckPieceText(slide: DeckSlide, piece: string): string | null {
  const element = slide.elements.find((candidate) => candidate.id === piece);
  if (element) return plainSlideText(element.text || element.label || "");
  const id = DeckPieceId.safeParse(piece);
  if (!id.success || !deckSlidePieces(slide).includes(id.data)) return null;
  if (id.data === "heading" || id.data === "cover") return deckSlideTitle(slide);
  if (id.data === "body") return plainSlideText(slide.body);
  if (id.data.startsWith("items.")) {
    const item = slide.items[Number(id.data.slice("items.".length)) - 1];
    return plainSlideText(item ? item.value || item.heading || item.body : "");
  }
  return "";
}

export const deckElementBaseZ = 100;

export function deckPieceZ(slide: DeckSlide, piece: DeckPieceId): number {
  return slide.placements[piece]?.z ?? deckSlidePieces(slide).indexOf(piece);
}

export function deckSlideZValues(slide: DeckSlide): number[] {
  return [
    ...deckSlidePieces(slide).map((piece) => deckPieceZ(slide, piece)),
    ...slide.elements.map((element) => element.z),
  ];
}

export function blankDeckSlide(layout: DeckLayout, id: string = newDeckSlideId()): DeckSlide {
  return DeckSlide.parse({ id, layout });
}

export function blankDeck(id: string = newDeckSlideId()): Deck {
  return { schemaVersion: deckSchemaVersion, theme: "moss", footer: "", slides: [blankDeckSlide("title", id)] };
}

export function deckLayoutShows(layout: DeckLayout, field: DeckSlideField): boolean {
  return deckLayoutFields[layout].includes(field);
}

export function deckLayoutShowsFooter(layout: DeckLayout): boolean {
  return layout !== "title" && layout !== "closing" && layout !== "section" && layout !== "free";
}
