import { parseDeckText, type Deck, type DeckChart, type DeckImageFit, type DeckTransition } from "@polen/shared";
import {
  alignGroupScales,
  slideBlueprint,
  spanTextStyle,
  textStyles,
  visibleSpans,
  type Frame,
  type SlideBlock,
  type TextAlign,
  type TextAnchor,
  type TextBlock,
} from "./blueprint.ts";
import { chartValueDecimals } from "./chart-math.ts";
import { fitTextScale, type MeasureText } from "./text-fit.ts";
import { deckColor, deckTheme, type DeckTheme } from "./themes.ts";

export const pptxFontFace = "Arial";
const pixelsPerInch = 96;
const pointsPerPixel = 0.75;

export type PptxBox = { x: number; y: number; w: number; h: number };

export type PptxRun = {
  text: string;
  options: {
    fontSize: number;
    bold: boolean;
    italic: boolean;
    color: string;
    charSpacing?: number;
    hyperlink?: { url: string };
    breakLine?: boolean;
    bullet?: { indent: number };
    paraSpaceBefore?: number;
    lineSpacingMultiple: number;
  };
};

export type PptxTableCell = {
  text: string;
  options: { bold: boolean; border: [PptxBorder, PptxBorder, PptxBorder, PptxBorder] };
};

export type PptxBorder = { type: "none" } | { type: "solid"; pt: number; color: string };

export type PptxItem =
  | { type: "text"; box: PptxBox; runs: PptxRun[]; align: TextAlign; valign: TextAnchor }
  | {
      type: "shape";
      shape: "roundRect" | "ellipse" | "rect" | "triangle" | "rightArrow" | "line";
      box: PptxBox;
      fill: string | null;
      line?: { color: string; width: number };
      rectRadius?: number;
      flipV?: boolean;
    }
  | { type: "image"; box: PptxBox; fileId: string; alt: string; fit: DeckImageFit }
  | {
      type: "table";
      box: PptxBox;
      rows: PptxTableCell[][];
      fontSize: number;
      color: string;
      rowHeight: number;
    }
  | { type: "chart"; box: PptxBox; chart: DeckChart; colors: string[]; formatCode: string; theme: PptxChartTheme };

export type PptxChartTheme = { text: string; muted: string; line: string };

export type PptxSlidePlan = { background: string; items: PptxItem[]; notes: string; transition: DeckTransition };

export function hex(color: string): string {
  return color.replace(/^#/, "").toUpperCase();
}

export function box(frame: Frame): PptxBox {
  const inches = (value: number) => Number((value / pixelsPerInch).toFixed(4));
  return { x: inches(frame.x), y: inches(frame.y), w: inches(frame.w), h: inches(frame.h) };
}

function points(pixels: number): number {
  return Number((pixels * pointsPerPixel).toFixed(2));
}

function textScales(blocks: SlideBlock[], measure: MeasureText): Map<string, number> {
  return alignGroupScales(
    blocks.flatMap((block) =>
      block.kind === "text"
        ? [
            {
              key: block.key,
              group: block.group,
              scale: fitTextScale(visibleSpans(block, false), block.frame, measure).scale,
            },
          ]
        : [],
    ),
  );
}

function textRuns(block: TextBlock, theme: DeckTheme, scale: number): PptxRun[] {
  const spans = visibleSpans(block, false);
  const runs: PptxRun[] = [];
  spans.forEach((span, spanIndex) => {
    const style = spanTextStyle(span);
    const size = style.size * scale;
    const paragraphs = parseDeckText(span.text);
    paragraphs.forEach((paragraph, paragraphIndex) => {
      const before =
        paragraphIndex > 0
          ? style.paragraphGap * scale
          : spanIndex > 0
            ? spanTextStyle(spans[spanIndex - 1]!).gapAfter * scale
            : 0;
      paragraph.runs.forEach((run, runIndex) => {
        const first = runIndex === 0;
        const lastRun = runIndex === paragraph.runs.length - 1;
        const lastParagraph = spanIndex === spans.length - 1 && paragraphIndex === paragraphs.length - 1;
        runs.push({
          text: style.uppercase ? run.text.toUpperCase() : run.text,
          options: {
            fontSize: points(size),
            bold: run.bold || style.weight >= 600,
            italic: run.italic,
            color: hex(run.href ? theme.accent : deckColor(theme, style.color)),
            lineSpacingMultiple: Number(Math.max(0.8, style.lineHeight / 1.2).toFixed(2)),
            ...(style.tracking > 0 ? { charSpacing: points(style.tracking * size) } : {}),
            ...(run.href ? { hyperlink: { url: run.href } } : {}),
            ...(first && paragraph.bullet ? { bullet: { indent: points(size * 1.1) } } : {}),
            ...(first && before > 0 ? { paraSpaceBefore: points(before) } : {}),
            ...(lastRun && !lastParagraph ? { breakLine: true } : {}),
          },
        });
      });
    });
  });
  return runs;
}

const noBorder: PptxBorder = { type: "none" };

function tableItem(block: Extract<SlideBlock, { kind: "table" }>, theme: DeckTheme): PptxItem | null {
  const table = block.table;
  if (!table) return null;
  const rowCount = table.rows.length + 1;
  const naturalRow = 20 * 1.35 + 20;
  const scale = Math.max(0.6, Math.min(1, block.frame.h / (rowCount * naturalRow)));
  const header: PptxTableCell[] = table.header.map((cell) => ({
    text: cell,
    options: { bold: true, border: [noBorder, noBorder, { type: "solid", pt: 1.5, color: hex(theme.text) }, noBorder] },
  }));
  const rows: PptxTableCell[][] = table.rows.map((row) =>
    row.map((cell) => ({
      text: cell,
      options: {
        bold: false,
        border: [noBorder, noBorder, { type: "solid", pt: 0.75, color: hex(theme.line) }, noBorder],
      },
    })),
  );
  return {
    type: "table",
    box: box(block.frame),
    rows: [header, ...rows],
    fontSize: points(20 * scale),
    color: hex(theme.text),
    rowHeight: Number(((naturalRow * scale) / pixelsPerInch).toFixed(4)),
  };
}

function quoted(text: string): string {
  return text ? `"${text.replaceAll('"', '""')}"` : "";
}

export function chartFormatCode(chart: DeckChart): string {
  const decimals = chartValueDecimals(chart);
  const number = decimals > 0 ? `#,##0.${"0".repeat(decimals)}` : "#,##0";
  return `${quoted(chart.prefix)}${number}${quoted(chart.suffix)}`;
}

function blockItems(block: SlideBlock, theme: DeckTheme, scales: Map<string, number>): PptxItem[] {
  switch (block.kind) {
    case "text": {
      const runs = textRuns(block, theme, scales.get(block.key) ?? 1);
      if (runs.length === 0) return [];
      return [{ type: "text", box: box(block.frame), runs, align: block.align, valign: block.anchor }];
    }
    case "card":
      return [
        {
          type: "shape",
          shape: "roundRect",
          box: box(block.frame),
          fill: hex(theme.surface),
          line: { color: hex(theme.line), width: 1.1 },
          rectRadius: Number((18 / (Math.min(block.frame.w, block.frame.h) / 2)).toFixed(3)),
        },
      ];
    case "badge":
      return [
        { type: "shape", shape: "ellipse", box: box(block.frame), fill: hex(theme.accentSoft) },
        {
          type: "text",
          box: box(block.frame),
          align: "center",
          valign: "middle",
          runs: [
            {
              text: block.label,
              options: {
                fontSize: points(textStyles.badge.size),
                bold: true,
                italic: false,
                color: hex(theme.accent),
                lineSpacingMultiple: 1,
              },
            },
          ],
        },
      ];
    case "rule":
      return [{ type: "shape", shape: "rect", box: box(block.frame), fill: hex(theme.line) }];
    case "dot":
      return [{ type: "shape", shape: "ellipse", box: box(block.frame), fill: hex(theme.accent) }];
    case "image":
      return block.image
        ? [
            {
              type: "image",
              box: box(block.frame),
              fileId: block.image.fileId,
              alt: block.image.alt,
              fit: block.image.fit,
            },
          ]
        : [];
    case "table": {
      const item = tableItem(block, theme);
      return item ? [item] : [];
    }
    case "shape": {
      const fill = block.fill === "none" ? null : hex(deckColor(theme, block.fill));
      const line =
        block.stroke !== "none" && block.strokeWidth > 0
          ? { color: hex(deckColor(theme, block.stroke)), width: points(block.strokeWidth) }
          : undefined;
      if (block.shape === "line") {
        const vertical = block.frame.h > block.frame.w;
        const frame = vertical
          ? { ...block.frame, x: block.frame.x + block.frame.w / 2, w: 0 }
          : { ...block.frame, y: block.frame.y + block.frame.h / 2, h: 0 };
        const color = line?.color ?? fill ?? hex(theme.text);
        return [
          { type: "shape", shape: "line", box: box(frame), fill: null, line: { color, width: line?.width ?? 1.5 } },
        ];
      }
      const shape = (
        { rect: "rect", rounded: "roundRect", ellipse: "ellipse", triangle: "triangle", arrow: "rightArrow" } as const
      )[block.shape];
      return [
        {
          type: "shape",
          shape,
          box: box(block.frame),
          fill,
          ...(line ? { line } : {}),
          ...(block.shape === "rounded"
            ? { rectRadius: Number(Math.min(0.5, 24 / (Math.min(block.frame.w, block.frame.h) / 2)).toFixed(3)) }
            : {}),
        },
      ];
    }
    case "chart": {
      const chart = block.chart;
      if (!chart) return [];
      const count = chart.type === "pie" ? chart.categories.length : chart.series.length;
      const colors = Array.from({ length: count }, (_, index) =>
        hex(theme.chart[index % theme.chart.length] ?? theme.accent),
      );
      return [
        {
          type: "chart",
          box: box(block.frame),
          chart,
          colors,
          formatCode: chartFormatCode(chart),
          theme: { text: hex(theme.text), muted: hex(theme.muted), line: hex(theme.line) },
        },
      ];
    }
  }
}

export function deckToPptxPlan(deck: Deck, measure: MeasureText): PptxSlidePlan[] {
  const theme = deckTheme(deck.theme);
  return deck.slides.map((slide, index) => {
    const blueprint = slideBlueprint(slide, {
      index,
      total: deck.slides.length,
      footer: deck.footer,
      editing: false,
    });
    const scales = textScales(blueprint.blocks, measure);
    return {
      background: hex(blueprint.fill ? deckColor(theme, blueprint.fill) : theme[blueprint.background]),
      items: blueprint.blocks.flatMap((block) => blockItems(block, theme, scales)),
      notes: slide.notes,
      transition: slide.transition,
    };
  });
}
