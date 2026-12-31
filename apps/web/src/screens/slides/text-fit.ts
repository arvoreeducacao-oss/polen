import { parseDeckText } from "@polen/shared";
import { spanTextStyle, type Frame, type TextSpan } from "./blueprint.ts";

export type MeasureText = (text: string, size: number, weight: number) => number;

export function countLines(text: string, width: number, measure: (text: string) => number): number {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return 1;
  const space = measure(" ");
  let lines = 1;
  let used = 0;
  for (const word of words) {
    const wordWidth = measure(word);
    if (wordWidth > width) {
      const extra = Math.ceil(wordWidth / width);
      lines += used > 0 ? extra : extra - 1;
      used = wordWidth % width;
      continue;
    }
    const next = used === 0 ? wordWidth : used + space + wordWidth;
    if (next > width) {
      lines += 1;
      used = wordWidth;
    } else {
      used = next;
    }
  }
  return lines;
}

function spanHeight(span: TextSpan, width: number, scale: number, measure: MeasureText): number {
  const style = spanTextStyle(span);
  const size = style.size * scale;
  const paragraphs = parseDeckText(span.text);
  let height = 0;
  paragraphs.forEach((paragraph, index) => {
    const raw = paragraph.runs.map((run) => run.text).join("");
    const text = style.uppercase ? raw.toUpperCase() : raw;
    const indent = paragraph.bullet ? size * 1.1 : 0;
    const tracking = style.tracking > 0 ? style.tracking * size : 0;
    const lines = style.noWrap
      ? 1
      : countLines(text, width - indent, (part) => measure(part, size, style.weight) + tracking * part.length);
    height += lines * size * style.lineHeight;
    if (index > 0) height += style.paragraphGap * scale;
  });
  return height;
}

export function blockHeight(spans: TextSpan[], width: number, scale: number, measure: MeasureText): number {
  return spans.reduce((total, span, index) => {
    const gap = index < spans.length - 1 ? spanTextStyle(span).gapAfter * scale : 0;
    return total + spanHeight(span, width, scale, measure) + gap;
  }, 0);
}

function widestLine(spans: TextSpan[], scale: number, measure: MeasureText): number {
  let widest = 0;
  for (const span of spans) {
    const style = spanTextStyle(span);
    if (!style.noWrap) continue;
    const size = style.size * scale;
    for (const paragraph of parseDeckText(span.text)) {
      const text = paragraph.runs.map((run) => run.text).join("");
      widest = Math.max(widest, measure(style.uppercase ? text.toUpperCase() : text, size, style.weight));
    }
  }
  return widest;
}

function fits(spans: TextSpan[], frame: Frame, scale: number, measure: MeasureText): boolean {
  return blockHeight(spans, frame.w, scale, measure) <= frame.h && widestLine(spans, scale, measure) <= frame.w;
}

export function fitTextScale(
  spans: TextSpan[],
  frame: Frame,
  measure: MeasureText,
): { scale: number; overflow: boolean } {
  const min = Math.min(...spans.map((span) => spanTextStyle(span).minScale));
  let scale = 1;
  while (scale > min && !fits(spans, frame, scale, measure)) {
    scale = Math.max(min, Number((scale - 0.05).toFixed(2)));
  }
  return { scale, overflow: !fits(spans, frame, scale, measure) };
}

export function canvasMeasure(fontFamily: string): MeasureText {
  const context = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
  return (text, size, weight) => {
    if (!context) return text.length * size * 0.55;
    context.font = `${weight >= 600 ? "bold" : "normal"} ${size}px ${fontFamily}`;
    return context.measureText(text).width;
  };
}
