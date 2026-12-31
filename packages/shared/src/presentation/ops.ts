import { z } from "zod";
import {
  DeckElement,
  DeckElementKind,
  DeckElementPatch,
  DeckError,
  DeckFrame,
  DeckInput,
  DeckSlide,
  DeckSlidePatch,
  DeckThemeName,
  DeckTransition,
  deckFooterSchema,
  deckSchemaVersion,
  deckIssuePath,
  deckLayoutShows,
  deckElementBaseZ,
  deckLimits,
  deckLimitsElements,
  deckPieceIds,
  deckSlidePieces,
  deckSlideZValues,
  deckThemeBackground,
  describeDeckIssues,
  newDeckElementId,
  newDeckSlideId,
  validateDeck,
  type Deck,
  type DeckItem,
  type DeckLayout,
  type DeckPieceId,
  type DeckSlideField,
  type DeckTable,
} from "./deck.ts";
import {
  alignDeckFrames,
  deckAlignEdges,
  deckTargetFrame,
  distributeDeckFrames,
  roundDeckFrame,
  sameSizeDeckFrames,
} from "./geometry.ts";
import { deckTextLines } from "./rich-text.ts";

export const deckOpNames = [
  "insert_slide",
  "update_slide",
  "delete_slide",
  "move_slide",
  "set_text",
  "set_deck",
  "add_element",
  "update_element",
  "delete_element",
  "place",
  "arrange",
  "reset_layout",
  "duplicate_slide",
  "duplicate_element",
  "align",
  "distribute",
  "same_size",
  "insert_row",
  "delete_row",
  "insert_column",
  "delete_column",
] as const;
export const DeckOpName = z.enum(deckOpNames);
export type DeckOpName = z.infer<typeof DeckOpName>;

export const DeckOp = z.object({
  op: DeckOpName.describe(
    [
      "insert_slide: add a slide. update_slide: change some fields of a slide, its background too. delete_slide: remove a slide. move_slide: move a slide to another position. duplicate_slide: copy a slide, with its elements, right after it.",
      "set_text: change one text of a slide. set_deck: change the theme or the footer, or give every slide the same transition.",
      "add_element: put a text box, shape, image, table or chart anywhere on a slide. update_element: change an element. delete_element: remove an element. duplicate_element: copy an element on the same slide.",
      "place: move or resize a layout piece or an element to a frame. arrange: bring a piece or element to the front or send it back. reset_layout: put every layout piece of a slide back where the layout draws it.",
      "align: line up pieces or elements by an edge or their middle; one alone lines up with the slide. distribute: space three or more evenly between the outer ones. same_size: give them the size of the first one.",
      "insert_row, delete_row, insert_column, delete_column: change a table one row or column at a time.",
    ].join(" "),
  ),
  index: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe(
      "Position of the slide, starting at 1, as in the outline. For insert_slide, the position the new slide takes; leave it out to add at the end.",
    ),
  to: z.number().int().min(1).optional().describe("move_slide: the new position, starting at 1."),
  slide: DeckSlidePatch.optional().describe(
    "insert_slide: the new slide, with its layout. update_slide: only the fields that change; lists such as items replace the old list.",
  ),
  path: z
    .string()
    .max(60)
    .optional()
    .describe(
      "set_text: which text, as the outline names it, such as title, body, notes, items.2.heading or table.rows.1.3.",
    ),
  text: z.string().max(10000).optional().describe("set_text: the new text. insert_column: the column name."),
  theme: DeckThemeName.optional().describe("set_deck: the new theme."),
  footer: deckFooterSchema.optional(),
  target: z
    .string()
    .max(40)
    .optional()
    .describe(
      "update_element, delete_element, duplicate_element, place, arrange: the element id (e_...) or the layout piece (heading, cover, body, quote, image, table, chart, rule, items.1 to items.6), as the outline lists them. insert_row, delete_row, insert_column, delete_column: the id of a table element; leave it out for the table of a table slide.",
    ),
  targets: z
    .array(z.string().max(40))
    .min(1)
    .max(deckLimitsElements + deckPieceIds.length)
    .optional()
    .describe(
      "align, distribute, same_size: the element ids and layout pieces to line up, as the outline lists them. same_size takes the size of the first one.",
    ),
  element: DeckElementPatch.extend({ kind: DeckElementKind.optional() })
    .optional()
    .describe("add_element: the new element, with kind and frame. update_element: only the fields that change."),
  frame: DeckFrame.optional().describe(
    "place: the new frame of the target. duplicate_element: where the copy goes; leave it out to put it 24 px right of and below the original.",
  ),
  order: z
    .enum(["front", "back", "forward", "backward"])
    .optional()
    .describe("arrange: front and back go all the way; forward and backward pass one neighbour."),
  transition: DeckTransition.optional().describe(
    "set_deck: the transition of every slide. To change one slide, use update_slide with slide.transition.",
  ),
  edge: z
    .enum(deckAlignEdges)
    .optional()
    .describe("align: left, center or right line them up across; top, middle or bottom line them up down."),
  axis: z
    .enum(["horizontal", "vertical"])
    .optional()
    .describe("distribute: horizontal spaces them from left to right, vertical from top to bottom."),
  at: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe(
      "insert_row, delete_row, insert_column, delete_column: the position of the row or column, starting at 1; the header row is not counted. For insert_row and insert_column, the position the new one takes; leave it out to add at the end.",
    ),
  cells: z
    .array(z.string().max(300))
    .max(Math.max(deckLimits.tableColumns, deckLimits.tableRows))
    .optional()
    .describe(
      "insert_row: the cells of the new row, from left to right. insert_column: the cells of the new column, from the first row down. Missing cells stay empty.",
    ),
});
export type DeckOp = z.input<typeof DeckOp>;

export const DeckOps = z.array(DeckOp).min(1).max(50);

export type DeckIdSource = { newSlideId?: () => string; newElementId?: () => string };

export const deckLayoutsWithItems: readonly DeckLayout[] = ["two_columns", "three_columns", "big_numbers", "timeline"];
const layoutsWithBody: readonly DeckLayout[] = ["bullets", "image_text", "quote"];

function itemsFromBody(body: string): DeckItem[] {
  return deckTextLines(body)
    .slice(0, deckLimits.items)
    .map((line) => {
      const split = line.match(/^(.{1,80}?):\s+(.+)$/);
      return split
        ? { heading: split[1] ?? "", body: split[2] ?? "", value: "" }
        : { heading: line, body: "", value: "" };
    });
}

function bodyFromItems(items: DeckItem[]): string {
  return items
    .map((item) => {
      const head = [item.value, item.heading].filter(Boolean).join(" ");
      const parts = [head, item.body].filter(Boolean);
      return parts.length ? `- ${parts.join(": ")}` : "";
    })
    .filter(Boolean)
    .join("\n");
}

export function adaptSlideToLayout(slide: DeckSlide, layout: DeckLayout): DeckSlide {
  const next: DeckSlide = { ...slide, layout };
  if (deckLayoutsWithItems.includes(layout) && next.items.length === 0 && next.body.trim()) {
    next.items = itemsFromBody(next.body);
  }
  if (layoutsWithBody.includes(layout) && !next.body.trim() && next.items.length > 0) {
    next.body = bodyFromItems(next.items);
  }
  if (layout === "quote" && !next.body.trim() && next.title.trim()) {
    next.body = next.title;
  }
  return next;
}

function parseSlide(value: unknown, where: string): DeckSlide {
  const parsed = DeckSlide.safeParse(value);
  if (!parsed.success) throw new DeckError(describeDeckIssues(parsed.error, `${where}:`));
  return parsed.data;
}

export function deckFromModelInput(input: unknown, ids: DeckIdSource = {}): Deck {
  const parsed = DeckInput.safeParse(input);
  if (!parsed.success) throw new DeckError(describeDeckIssues(parsed.error, "Invalid presentation."));
  const newId = ids.newSlideId ?? newDeckSlideId;
  const newElementId = ids.newElementId ?? newDeckElementId;
  return validateDeck({
    schemaVersion: deckSchemaVersion,
    theme: parsed.data.theme ?? "moss",
    footer: parsed.data.footer ?? "",
    slides: parsed.data.slides.map((slide) => ({
      ...slide,
      id: newId(),
      elements: (slide.elements ?? []).map((element, at) => ({
        ...element,
        id: newElementId(),
        z: deckElementBaseZ + at,
      })),
    })),
  });
}

function parseElement(value: unknown, where: string): DeckElement {
  const parsed = DeckElement.safeParse(value);
  if (!parsed.success) throw new DeckError(describeDeckIssues(parsed.error, `${where}:`));
  return parsed.data;
}

type TextTarget = {
  read: (slide: DeckSlide) => string | undefined;
  write: (slide: DeckSlide, text: string) => DeckSlide;
};

function position(part: string | undefined): number | null {
  if (!part || !/^\d+$/.test(part)) return null;
  const value = Number(part);
  return value >= 1 ? value - 1 : null;
}

function itemTarget(index: number, field: keyof DeckItem): TextTarget {
  return {
    read: (slide) => (index <= slide.items.length ? (slide.items[index]?.[field] ?? "") : undefined),
    write: (slide, text) => {
      if (index >= deckLimits.items) throw new DeckError(`A slide holds at most ${deckLimits.items} items.`);
      const items = slide.items.map((item) => ({ ...item }));
      const item: DeckItem = { ...(items[index] ?? { heading: "", body: "", value: "" }) };
      item[field] = text;
      items[index] = item;
      return { ...slide, items };
    },
  };
}

function tableTarget(row: number | null, column: number): TextTarget {
  return {
    read: (slide) => {
      const table = slide.table;
      if (!table || column >= table.header.length) return undefined;
      if (row === null) return table.header[column];
      return row <= table.rows.length ? (table.rows[row]?.[column] ?? "") : undefined;
    },
    write: (slide, text) => {
      const table = slide.table;
      if (!table) throw new DeckError("This slide has no table.");
      if (row === null) {
        return { ...slide, table: { ...table, header: table.header.map((cell, at) => (at === column ? text : cell)) } };
      }
      if (row >= deckLimits.tableRows) throw new DeckError(`A table holds at most ${deckLimits.tableRows} rows.`);
      const rows = table.rows.map((cells) => [...cells]);
      const cells = rows[row] ?? Array<string>(table.header.length).fill("");
      cells[column] = text;
      rows[row] = cells;
      return { ...slide, table: { ...table, rows } };
    },
  };
}

function chartTarget(kind: "category" | "series", index: number): TextTarget {
  return {
    read: (slide) => {
      const chart = slide.chart;
      if (!chart) return undefined;
      return kind === "category" ? chart.categories[index] : chart.series[index]?.name;
    },
    write: (slide, text) => {
      const chart = slide.chart;
      if (!chart) throw new DeckError("This slide has no chart.");
      if (kind === "category") {
        return {
          ...slide,
          chart: { ...chart, categories: chart.categories.map((c, at) => (at === index ? text : c)) },
        };
      }
      return {
        ...slide,
        chart: { ...chart, series: chart.series.map((s, at) => (at === index ? { ...s, name: text } : s)) },
      };
    },
  };
}

const plainFields = ["kicker", "title", "subtitle", "body", "notes"] as const;
type PlainField = (typeof plainFields)[number];

function isPlainField(value: string): value is PlainField {
  return (plainFields as readonly string[]).includes(value);
}

function elementTarget(id: string, rest: string): TextTarget | null {
  const find = (slide: DeckSlide) => slide.elements.find((element) => element.id === id);
  const replace = (slide: DeckSlide, element: DeckElement): DeckSlide => ({
    ...slide,
    elements: slide.elements.map((current) => (current.id === id ? element : current)),
  });
  if (rest === "text") {
    return {
      read: (slide) => {
        const element = find(slide);
        return element && (element.kind === "text" || element.kind === "shape") ? element.text : undefined;
      },
      write: (slide, text) => replace(slide, { ...(find(slide) as DeckElement), text }),
    };
  }
  const inner =
    rest.startsWith("table.") || rest.startsWith("chart.") || rest === "image.alt" ? resolveTextPath(rest) : null;
  if (!inner) return null;
  const asSlide = (slide: DeckSlide, element: DeckElement): DeckSlide => ({
    ...slide,
    table: element.table,
    chart: element.chart,
    image: element.image,
  });
  return {
    read: (slide) => {
      const element = find(slide);
      return element ? inner.read(asSlide(slide, element)) : undefined;
    },
    write: (slide, text) => {
      const element = find(slide) as DeckElement;
      const written = inner.write(asSlide(slide, element), text);
      return replace(slide, { ...element, table: written.table, chart: written.chart, image: written.image });
    },
  };
}

function resolveTextPath(path: string): TextTarget | null {
  const parts = path.trim().split(".");
  if (parts[0] === "elements" && parts.length >= 3 && parts[1])
    return elementTarget(parts[1], parts.slice(2).join("."));
  const [head, second, third, fourth] = parts;
  if (parts.length === 1 && head && isPlainField(head)) {
    return {
      read: (slide) => slide[head],
      write: (slide, text) => {
        const next = { ...slide };
        next[head] = text;
        return next;
      },
    };
  }
  if (head === "items" && parts.length === 3) {
    const index = position(second);
    if (index === null || (third !== "heading" && third !== "body" && third !== "value")) return null;
    return itemTarget(index, third);
  }
  if (head === "table" && second === "header" && parts.length === 3) {
    const column = position(third);
    return column === null ? null : tableTarget(null, column);
  }
  if (head === "table" && second === "rows" && parts.length === 4) {
    const row = position(third);
    const column = position(fourth);
    return row === null || column === null ? null : tableTarget(row, column);
  }
  if (head === "chart" && second === "categories" && parts.length === 3) {
    const index = position(third);
    return index === null ? null : chartTarget("category", index);
  }
  if (head === "chart" && second === "series" && fourth === "name" && parts.length === 4) {
    const index = position(third);
    return index === null ? null : chartTarget("series", index);
  }
  if (head === "image" && second === "alt" && parts.length === 2) {
    return {
      read: (slide) => slide.image?.alt,
      write: (slide, text) => {
        if (!slide.image) throw new DeckError("This slide has no image.");
        return { ...slide, image: { ...slide.image, alt: text } };
      },
    };
  }
  return null;
}

const pathFields: Record<string, DeckSlideField> = {
  kicker: "kicker",
  title: "title",
  subtitle: "subtitle",
  body: "body",
  items: "items",
  table: "table",
  chart: "chart",
  image: "image",
};

export function setDeckSlideText(slide: DeckSlide, path: string, text: string): DeckSlide {
  const field = pathFields[path.trim().split(".")[0] ?? ""];
  if (field && !deckLayoutShows(slide.layout, field)) {
    throw new DeckError(
      `A ${slide.layout} slide does not show ${field}. Change the layout with update_slide first, or pick another path.`,
    );
  }
  const target = resolveTextPath(path);
  if (!target || target.read(slide) === undefined) throw new DeckError(`This slide has no text at "${path}".`);
  return parseSlide(target.write(slide, text), `"${path}"`);
}

function replaceSlide(deck: Deck, at: number, slide: DeckSlide): Deck {
  return { ...deck, slides: deck.slides.map((item, index) => (index === at ? slide : item)) };
}

function isPiece(target: string): target is DeckPieceId {
  return (deckPieceIds as readonly string[]).includes(target);
}

function elementIndex(slide: DeckSlide, target: string | undefined, op: string): number {
  if (!target) throw new DeckError(`${op} needs target.`);
  const at = slide.elements.findIndex((element) => element.id === target);
  if (at < 0) throw new DeckError(`This slide has no element ${target}. The outline lists its elements.`);
  return at;
}

function checkPiece(slide: DeckSlide, target: DeckPieceId): void {
  if (!deckSlidePieces(slide).includes(target)) {
    throw new DeckError(`A ${slide.layout} slide has no ${target}. The outline lists its pieces.`);
  }
}

type Layer = { id: string; z: number };

function layers(slide: DeckSlide): Layer[] {
  const pieces = deckSlidePieces(slide).map((piece, at) => ({
    id: piece as string,
    z: slide.placements[piece]?.z ?? at,
  }));
  const elements = slide.elements.map((element) => ({ id: element.id, z: element.z }));
  return [...pieces, ...elements].sort((a, b) => a.z - b.z);
}

export type DeckLayerOrder = "front" | "back" | "forward" | "backward";

export function arrangeDeckLayer(slide: DeckSlide, target: string, order: DeckLayerOrder): DeckSlide {
  const stack = layers(slide).map((layer) => layer.id);
  const from = stack.indexOf(target);
  if (from < 0) throw new DeckError(`This slide has no piece or element ${target}.`);
  const [moved] = stack.splice(from, 1);
  const to =
    order === "front"
      ? stack.length
      : order === "back"
        ? 0
        : order === "forward"
          ? Math.min(from + 1, stack.length)
          : Math.max(from - 1, 0);
  stack.splice(to, 0, moved as string);
  const zOf = new Map(stack.map((id, at) => [id, at]));
  const placements = { ...slide.placements };
  for (const piece of deckSlidePieces(slide)) placements[piece] = { ...placements[piece], z: zOf.get(piece) ?? 0 };
  return {
    ...slide,
    placements,
    elements: slide.elements.map((element) => ({ ...element, z: deckElementBaseZ + (zOf.get(element.id) ?? 0) })),
  };
}

export function placeDeckTarget(slide: DeckSlide, target: string, frame: z.infer<typeof DeckFrame>): DeckSlide {
  if (isPiece(target)) {
    checkPiece(slide, target);
    return { ...slide, placements: { ...slide.placements, [target]: { ...slide.placements[target], frame } } };
  }
  const at = elementIndex(slide, target, "place");
  return {
    ...slide,
    elements: slide.elements.map((element, index) => (index === at ? { ...element, frame } : element)),
  };
}

function slideAt(deck: Deck, index: number | undefined, op: string): number {
  if (index === undefined) throw new DeckError(`${op} needs index.`);
  if (index < 1 || index > deck.slides.length) {
    throw new DeckError(`There is no slide ${index}; the presentation has ${deck.slides.length}.`);
  }
  return index - 1;
}

const copyOffset = 24;

function withBackground(slide: DeckSlide, background: string | undefined): DeckSlide {
  if (background === undefined) return slide;
  if (background !== deckThemeBackground) return { ...slide, background };
  const { background: _themeBackground, ...rest } = slide;
  return rest;
}

function copySlide(source: DeckSlide, id: string, newElementId: () => string): DeckSlide {
  const copy = structuredClone(source);
  return { ...copy, id, elements: copy.elements.map((element) => ({ ...element, id: newElementId() })) };
}

function lineUp(
  deck: Deck,
  op: z.infer<typeof DeckOp>,
  least: number,
  arrange: (frames: z.infer<typeof DeckFrame>[]) => z.infer<typeof DeckFrame>[],
): Deck {
  const at = slideAt(deck, op.index, op.op);
  const targets = op.targets ?? [];
  if (targets.length < least) {
    throw new DeckError(
      `${op.op} needs targets with at least ${least} ${least === 1 ? "piece or element" : "pieces or elements"}.`,
    );
  }
  if (new Set(targets).size !== targets.length) throw new DeckError(`${op.op} lists a target twice.`);
  const slide = deck.slides[at] as DeckSlide;
  const frames = arrange(targets.map((target) => deckTargetFrame(slide, target)));
  const placed = targets.reduce(
    (current, target, position) =>
      placeDeckTarget(current, target, roundDeckFrame(frames[position] as z.infer<typeof DeckFrame>)),
    slide,
  );
  return replaceSlide(deck, at, placed);
}

type TableHolder = { table: DeckTable; write: (table: DeckTable) => DeckSlide };

function tableHolder(slide: DeckSlide, target: string | undefined, op: string): TableHolder {
  if (target === undefined || target === "table") {
    if (!deckLayoutShows(slide.layout, "table")) {
      throw new DeckError(`A ${slide.layout} slide has no table of its own. Name a table element with target.`);
    }
    if (!slide.table) throw new DeckError("This slide has no table yet. Give it one with update_slide first.");
    return { table: slide.table, write: (table) => ({ ...slide, table }) };
  }
  const index = elementIndex(slide, target, op);
  const element = slide.elements[index] as DeckElement;
  if (element.kind !== "table" || !element.table) throw new DeckError(`${target} is a ${element.kind}, not a table.`);
  return {
    table: element.table,
    write: (table) => ({
      ...slide,
      elements: slide.elements.map((item, position) => (position === index ? { ...item, table } : item)),
    }),
  };
}

function insertAt(at: number | undefined, length: number): number {
  return at === undefined ? length : Math.min(at - 1, length);
}

function existingAt(at: number | undefined, length: number, noun: "row" | "column", op: string): number {
  if (at === undefined) throw new DeckError(`${op} needs at.`);
  if (at > length) throw new DeckError(`There is no ${noun} ${at}; the table has ${length}.`);
  return at - 1;
}

function changeTable(table: DeckTable, op: z.infer<typeof DeckOp>): DeckTable {
  const columns = table.header.length;
  const cells = op.cells ?? [];
  switch (op.op) {
    case "insert_row": {
      if (table.rows.length >= deckLimits.tableRows) {
        throw new DeckError(`A table holds at most ${deckLimits.tableRows} rows.`);
      }
      if (cells.length > columns)
        throw new DeckError(`The row has ${cells.length} cells but the table has ${columns} columns.`);
      const row = Array.from({ length: columns }, (_, column) => cells[column] ?? "");
      const at = insertAt(op.at, table.rows.length);
      return { ...table, rows: [...table.rows.slice(0, at), row, ...table.rows.slice(at)] };
    }
    case "delete_row": {
      const at = existingAt(op.at, table.rows.length, "row", op.op);
      return { ...table, rows: table.rows.filter((_, row) => row !== at) };
    }
    case "insert_column": {
      if (columns >= deckLimits.tableColumns) {
        throw new DeckError(`A table holds at most ${deckLimits.tableColumns} columns.`);
      }
      if (cells.length > table.rows.length) {
        throw new DeckError(`The column has ${cells.length} cells but the table has ${table.rows.length} rows.`);
      }
      const at = insertAt(op.at, columns);
      const spliced = (list: string[], value: string) => [...list.slice(0, at), value, ...list.slice(at)];
      return {
        header: spliced(table.header, op.text ?? ""),
        rows: table.rows.map((row, index) => spliced(row, cells[index] ?? "")),
      };
    }
    default: {
      const at = existingAt(op.at, columns, "column", op.op);
      if (columns === 1) throw new DeckError("A table keeps at least one column.");
      const without = (list: string[]) => list.filter((_, column) => column !== at);
      return { header: without(table.header), rows: table.rows.map(without) };
    }
  }
}

function applyOne(deck: Deck, op: z.infer<typeof DeckOp>, newId: () => string, newElementId: () => string): Deck {
  switch (op.op) {
    case "insert_slide": {
      if (!op.slide?.layout) throw new DeckError("insert_slide needs slide with a layout.");
      if (deck.slides.length >= deckLimits.slides) {
        throw new DeckError(`A presentation holds at most ${deckLimits.slides} slides.`);
      }
      const at = op.index === undefined ? deck.slides.length : Math.min(op.index - 1, deck.slides.length);
      const { background, ...fields } = op.slide;
      const slide = withBackground(parseSlide({ ...fields, id: newId() }, "insert_slide"), background);
      return { ...deck, slides: [...deck.slides.slice(0, at), slide, ...deck.slides.slice(at)] };
    }
    case "update_slide": {
      const at = slideAt(deck, op.index, "update_slide");
      if (!op.slide || Object.keys(op.slide).length === 0)
        throw new DeckError("update_slide needs the fields to change.");
      const current = deck.slides[at] as DeckSlide;
      const { layout, background, ...fields } = op.slide;
      const merged = withBackground(
        parseSlide({ ...current, ...fields, id: current.id }, `slide ${at + 1}`),
        background,
      );
      const slide = layout && layout !== current.layout ? adaptSlideToLayout(merged, layout) : merged;
      return { ...deck, slides: deck.slides.map((item, index) => (index === at ? slide : item)) };
    }
    case "delete_slide": {
      const at = slideAt(deck, op.index, "delete_slide");
      if (deck.slides.length === 1) throw new DeckError("A presentation keeps at least one slide.");
      return { ...deck, slides: deck.slides.filter((_, index) => index !== at) };
    }
    case "move_slide": {
      const from = slideAt(deck, op.index, "move_slide");
      if (op.to === undefined) throw new DeckError("move_slide needs to.");
      const to = Math.min(op.to, deck.slides.length) - 1;
      const slides = [...deck.slides];
      const [moved] = slides.splice(from, 1);
      if (moved) slides.splice(to, 0, moved);
      return { ...deck, slides };
    }
    case "set_text": {
      const at = slideAt(deck, op.index, "set_text");
      if (!op.path || op.text === undefined) throw new DeckError("set_text needs path and text.");
      const slide = setDeckSlideText(deck.slides[at] as DeckSlide, op.path, op.text);
      return { ...deck, slides: deck.slides.map((item, index) => (index === at ? slide : item)) };
    }
    case "set_deck": {
      if (op.theme === undefined && op.footer === undefined && op.transition === undefined) {
        throw new DeckError("set_deck needs theme, footer or transition.");
      }
      const transition = op.transition;
      return {
        ...deck,
        theme: op.theme ?? deck.theme,
        footer: op.footer ?? deck.footer,
        slides: transition ? deck.slides.map((slide) => ({ ...slide, transition })) : deck.slides,
      };
    }
    case "add_element": {
      const at = slideAt(deck, op.index, "add_element");
      const slide = deck.slides[at] as DeckSlide;
      if (!op.element?.kind || !op.element.frame) throw new DeckError("add_element needs element with kind and frame.");
      if (slide.elements.length >= deckLimitsElements) {
        throw new DeckError(`A slide holds at most ${deckLimitsElements} elements.`);
      }
      const z = Math.max(deckElementBaseZ - 1, ...deckSlideZValues(slide)) + 1;
      const element = parseElement({ ...op.element, id: newElementId(), z }, "New element");
      return replaceSlide(deck, at, { ...slide, elements: [...slide.elements, element] });
    }
    case "update_element": {
      const at = slideAt(deck, op.index, "update_element");
      const slide = deck.slides[at] as DeckSlide;
      const index = elementIndex(slide, op.target, "update_element");
      if (!op.element || Object.keys(op.element).length === 0) {
        throw new DeckError("update_element needs the fields to change.");
      }
      const current = slide.elements[index] as DeckElement;
      const element = parseElement(
        { ...current, ...op.element, id: current.id, z: current.z },
        `element ${current.id}`,
      );
      return replaceSlide(deck, at, {
        ...slide,
        elements: slide.elements.map((item, position) => (position === index ? element : item)),
      });
    }
    case "delete_element": {
      const at = slideAt(deck, op.index, "delete_element");
      const slide = deck.slides[at] as DeckSlide;
      const index = elementIndex(slide, op.target, "delete_element");
      return replaceSlide(deck, at, { ...slide, elements: slide.elements.filter((_, position) => position !== index) });
    }
    case "place": {
      const at = slideAt(deck, op.index, "place");
      if (!op.target || !op.frame) throw new DeckError("place needs target and frame.");
      return replaceSlide(deck, at, placeDeckTarget(deck.slides[at] as DeckSlide, op.target, op.frame));
    }
    case "arrange": {
      const at = slideAt(deck, op.index, "arrange");
      if (!op.target || !op.order) throw new DeckError("arrange needs target and order.");
      return replaceSlide(deck, at, arrangeDeckLayer(deck.slides[at] as DeckSlide, op.target, op.order));
    }
    case "reset_layout": {
      const at = slideAt(deck, op.index, "reset_layout");
      return replaceSlide(deck, at, { ...(deck.slides[at] as DeckSlide), placements: {} });
    }
    case "duplicate_slide": {
      const at = slideAt(deck, op.index, "duplicate_slide");
      if (deck.slides.length >= deckLimits.slides) {
        throw new DeckError(`A presentation holds at most ${deckLimits.slides} slides.`);
      }
      const copy = copySlide(deck.slides[at] as DeckSlide, newId(), newElementId);
      return { ...deck, slides: [...deck.slides.slice(0, at + 1), copy, ...deck.slides.slice(at + 1)] };
    }
    case "duplicate_element": {
      const at = slideAt(deck, op.index, "duplicate_element");
      const slide = deck.slides[at] as DeckSlide;
      if (op.target && isPiece(op.target)) {
        throw new DeckError(`${op.target} is a layout piece and cannot be copied. Copy elements only.`);
      }
      const source = slide.elements[elementIndex(slide, op.target, "duplicate_element")] as DeckElement;
      if (slide.elements.length >= deckLimitsElements) {
        throw new DeckError(`A slide holds at most ${deckLimitsElements} elements.`);
      }
      const copy = parseElement(
        {
          ...structuredClone(source),
          id: newElementId(),
          z: Math.max(deckElementBaseZ - 1, ...deckSlideZValues(slide)) + 1,
          frame: op.frame ?? { ...source.frame, x: source.frame.x + copyOffset, y: source.frame.y + copyOffset },
        },
        "Copy",
      );
      return replaceSlide(deck, at, { ...slide, elements: [...slide.elements, copy] });
    }
    case "align": {
      const edge = op.edge;
      if (!edge) throw new DeckError("align needs edge.");
      return lineUp(deck, op, 1, (frames) => alignDeckFrames(frames, edge));
    }
    case "distribute": {
      const axis = op.axis;
      if (!axis) throw new DeckError("distribute needs axis.");
      return lineUp(deck, op, 3, (frames) => distributeDeckFrames(frames, axis === "horizontal" ? "x" : "y"));
    }
    case "same_size":
      return lineUp(deck, op, 2, sameSizeDeckFrames);
    case "insert_row":
    case "delete_row":
    case "insert_column":
    case "delete_column": {
      const at = slideAt(deck, op.index, op.op);
      const holder = tableHolder(deck.slides[at] as DeckSlide, op.target, op.op);
      return replaceSlide(deck, at, parseSlide(holder.write(changeTable(holder.table, op)), `slide ${at + 1}`));
    }
  }
}

export function applyDeckOps(deck: Deck, ops: unknown, ids: DeckIdSource = {}): Deck {
  const parsed = DeckOps.safeParse(ops);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .slice(0, 5)
      .map((issue) => {
        const [index, ...rest] = issue.path;
        const where = typeof index === "number" ? `op ${index + 1}` : "ops";
        const field = deckIssuePath(rest).join(".");
        return `${field ? `${where}, ${field}` : where}: ${issue.message}`;
      })
      .join("; ");
    throw new DeckError(`Invalid operations. ${issues}`);
  }
  const newId = ids.newSlideId ?? newDeckSlideId;
  const newElementId = ids.newElementId ?? newDeckElementId;
  let next = deck;
  parsed.data.forEach((op, index) => {
    try {
      next = applyOne(next, op, newId, newElementId);
    } catch (error) {
      if (error instanceof DeckError) throw new DeckError(`Op ${index + 1} (${op.op}): ${error.message}`);
      throw error;
    }
  });
  return validateDeck(next);
}

export function describeDeckEdit(before: Deck, after: Deck, count: number): string {
  const known = new Set(before.slides.flatMap((slide) => slide.elements.map((element) => element.id)));
  const added = after.slides.flatMap((slide, index) => {
    const ids = slide.elements.filter((element) => !known.has(element.id)).map((element) => element.id);
    return ids.length > 0 ? [`slide ${index + 1}: ${ids.join(", ")}`] : [];
  });
  const changes = count === 1 ? "1 change applied." : `${count} changes applied.`;
  return added.length > 0 ? `${changes} New elements on ${added.join("; ")}.` : changes;
}
