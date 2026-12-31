import {
  deckLayoutFields,
  deckLayoutItemCount,
  deckSlidePieces,
  type Deck,
  type DeckChart,
  type DeckElement,
  type DeckFrame,
  type DeckSlide,
} from "./deck.ts";
import { deckTextPlain } from "./rich-text.ts";

export function slideHiddenFields(slide: DeckSlide): string[] {
  const shown = deckLayoutFields[slide.layout];
  const present: Record<(typeof shown)[number], boolean> = {
    kicker: Boolean(slide.kicker.trim()),
    title: Boolean(slide.title.trim()),
    subtitle: Boolean(slide.subtitle.trim()),
    body: Boolean(slide.body.trim()),
    items: slide.items.length > 0,
    table: Boolean(slide.table),
    chart: Boolean(slide.chart),
    image: Boolean(slide.image),
  };
  return (Object.keys(present) as (keyof typeof present)[]).filter((field) => present[field] && !shown.includes(field));
}

export function slideVisibleItems(slide: DeckSlide): DeckSlide["items"] {
  const count = deckLayoutItemCount[slide.layout];
  return count === undefined ? [] : slide.items.slice(0, count);
}

function quoted(text: string): string {
  return JSON.stringify(text);
}

function textLine(label: string, text: string): string {
  const lines = text.split(/\r?\n/);
  const [first = "", ...rest] = lines;
  return [`  ${label}: ${first}`, ...rest.map((line) => `    ${line}`)].join("\n");
}

function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(4)));
}

function chartLines(chart: DeckChart): string[] {
  const unit = [chart.prefix && `prefix ${quoted(chart.prefix)}`, chart.suffix && `suffix ${quoted(chart.suffix)}`]
    .filter(Boolean)
    .join(", ");
  const lines = [`  chart: ${chart.type}${unit ? `, ${unit}` : ""}`];
  lines.push(`    categories: ${chart.categories.join(" | ")}`);
  chart.series.forEach((series, index) => {
    const name = series.name ? ` ${quoted(series.name)}` : "";
    lines.push(`    series ${index + 1}${name}: ${series.values.map(formatNumber).join(" | ")}`);
  });
  return lines;
}

function frameText(frame: DeckFrame): string {
  return `x ${Math.round(frame.x)}, y ${Math.round(frame.y)}, ${Math.round(frame.w)} x ${Math.round(frame.h)}`;
}

function elementLines(element: DeckElement): string[] {
  const where = frameText(element.frame);
  const head = `  ${element.id} · ${element.kind}${element.kind === "shape" ? ` ${element.shape}` : ""} at ${where}, layer ${element.z}`;
  const lines = [head];
  if (element.kind === "text" || element.kind === "shape") {
    if (element.text) lines.push(textLine(`elements.${element.id}.text`, element.text));
    lines.push(
      `    style: size ${element.size}, color ${element.color}${element.bold ? ", bold" : ""}, ${element.align}, ${element.anchor}${
        element.kind === "shape" ? `, fill ${element.fill}, stroke ${element.stroke} ${element.strokeWidth}` : ""
      }`,
    );
  }
  if (element.kind === "image" && element.image) {
    lines.push(`    image: ${element.image.fileId}, alt ${quoted(element.image.alt)}, ${element.image.fit}`);
  }
  if (element.kind === "table" && element.table) {
    lines.push(`    table.header: ${element.table.header.join(" | ")}`);
    element.table.rows.forEach((row, at) => lines.push(`    table.rows.${at + 1}: ${row.join(" | ")}`));
  }
  if (element.kind === "chart" && element.chart) lines.push(...chartLines(element.chart).map((line) => `  ${line}`));
  return lines;
}

function placementLines(slide: DeckSlide): string[] {
  const moved = deckSlidePieces(slide).flatMap((piece) => {
    const placement = slide.placements[piece];
    if (!placement?.frame && placement?.z === undefined) return [];
    const parts = [
      placement.frame ? `at ${frameText(placement.frame)}` : "",
      placement.z !== undefined ? `layer ${placement.z}` : "",
    ];
    return [`${piece} ${parts.filter(Boolean).join(", ")}`];
  });
  return moved.length > 0 ? [`  moved pieces: ${moved.join("; ")}`] : [];
}

function slideLines(slide: DeckSlide, index: number): string[] {
  const shown = deckLayoutFields[slide.layout];
  const lines = [`Slide ${index + 1} · ${slide.layout}`];
  if (shown.includes("kicker") && slide.kicker) lines.push(textLine("kicker", slide.kicker));
  if (shown.includes("title")) lines.push(textLine("title", slide.title));
  if (shown.includes("subtitle")) lines.push(textLine("subtitle", slide.subtitle));
  if (shown.includes("body")) lines.push(textLine("body", slide.body));
  if (shown.includes("items")) {
    const limit = deckLayoutItemCount[slide.layout] ?? slide.items.length;
    slide.items.forEach((item, at) => {
      const prefix = `items.${at + 1}`;
      const hidden = at >= limit ? " (not shown by this layout)" : "";
      if (slide.layout === "big_numbers") lines.push(textLine(`${prefix}.value`, item.value + hidden));
      else lines.push(textLine(`${prefix}.heading`, item.heading + hidden));
      lines.push(textLine(`${prefix}.body`, item.body));
    });
    if (slide.items.length === 0) lines.push("  items: none yet");
  }
  if (shown.includes("table")) {
    if (slide.table) {
      lines.push(`  table.header: ${slide.table.header.join(" | ")}`);
      slide.table.rows.forEach((row, at) => lines.push(`  table.rows.${at + 1}: ${row.join(" | ")}`));
    } else {
      lines.push("  table: none yet");
    }
  }
  if (shown.includes("chart")) {
    if (slide.chart) lines.push(...chartLines(slide.chart));
    else lines.push("  chart: none yet");
  }
  if (shown.includes("image")) {
    lines.push(slide.image ? `  image: ${slide.image.fileId}, alt ${quoted(slide.image.alt)}` : "  image: none yet");
  }
  if (slide.notes) lines.push(textLine("notes", slide.notes));
  if (slide.transition !== "none") lines.push(`  transition: ${slide.transition}`);
  if (slide.background) lines.push(`  background: ${slide.background}`);
  const hidden = slideHiddenFields(slide);
  if (hidden.length > 0) lines.push(`  kept but not shown by this layout: ${hidden.join(", ")}`);
  const pieces = deckSlidePieces(slide);
  if (pieces.length > 0) lines.push(`  pieces: ${pieces.join(", ")}`);
  lines.push(...placementLines(slide));
  if (slide.elements.length > 0) {
    lines.push("  elements:");
    for (const element of [...slide.elements].sort((a, b) => a.z - b.z)) lines.push(...elementLines(element));
  }
  return lines;
}

export function deckToModelView(deck: Deck): string {
  const header = [
    `Theme: ${deck.theme}.`,
    deck.footer ? `Footer: ${quoted(deck.footer)}.` : "No footer.",
    `${deck.slides.length} ${deck.slides.length === 1 ? "slide" : "slides"}.`,
  ].join(" ");
  return [header, ...deck.slides.map((slide, index) => slideLines(slide, index).join("\n"))].join("\n\n");
}

function slideSearchText(slide: DeckSlide): string[] {
  const parts = [slide.kicker, slide.title, slide.subtitle, slide.body].map(deckTextPlain);
  for (const item of slide.items) parts.push(item.value, deckTextPlain(item.heading), deckTextPlain(item.body));
  if (slide.table) parts.push(slide.table.header.join(" "), ...slide.table.rows.map((row) => row.join(" ")));
  if (slide.chart) parts.push(slide.chart.categories.join(" "), ...slide.chart.series.map((series) => series.name));
  if (slide.image) parts.push(slide.image.alt);
  for (const element of slide.elements) {
    parts.push(deckTextPlain(element.text));
    if (element.image) parts.push(element.image.alt);
    if (element.table) parts.push(element.table.header.join(" "), ...element.table.rows.map((row) => row.join(" ")));
    if (element.chart)
      parts.push(element.chart.categories.join(" "), ...element.chart.series.map((series) => series.name));
  }
  parts.push(slide.notes);
  return parts.map((part) => part.trim()).filter(Boolean);
}

export function deckToSearchText(deck: Deck): string {
  return [deck.footer.trim(), ...deck.slides.flatMap(slideSearchText)].filter(Boolean).join("\n");
}
