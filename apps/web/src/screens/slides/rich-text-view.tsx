import { parseDeckText, type DeckTextRun } from "@polen/shared";
import type { CSSProperties, ReactNode } from "react";
import { spanTextStyle, type TextSpan } from "./blueprint.ts";
import { deckColorVar } from "./themes.ts";

function Run({ run }: { run: DeckTextRun }): ReactNode {
  let node: ReactNode = run.text;
  if (run.italic) node = <em>{node}</em>;
  if (run.bold) node = <strong>{node}</strong>;
  if (run.href) {
    node = (
      <a href={run.href} target="_blank" rel="noopener noreferrer">
        {node}
      </a>
    );
  }
  return node;
}

export function spanStyle(span: TextSpan): CSSProperties {
  const style = spanTextStyle(span);
  return {
    fontSize: `calc(${style.size}px * var(--fit, 1))`,
    fontWeight: style.weight,
    lineHeight: style.lineHeight,
    letterSpacing: `${style.tracking}em`,
    textTransform: style.uppercase ? "uppercase" : undefined,
    whiteSpace: style.noWrap ? "nowrap" : undefined,
    color: deckColorVar(style.color),
    marginBottom: `calc(${style.gapAfter}px * var(--fit, 1))`,
    ["--deck-paragraph-gap" as string]: `calc(${style.paragraphGap}px * var(--fit, 1))`,
  };
}

export function RichTextView({ text }: { text: string }) {
  return (
    <>
      {parseDeckText(text).map((paragraph, index) => (
        <div key={index} className={paragraph.bullet ? "deck-p bullet" : "deck-p"}>
          {paragraph.runs.map((run, at) => (
            <Run key={at} run={run} />
          ))}
        </div>
      ))}
    </>
  );
}

export function SpanView({ span }: { span: TextSpan }) {
  return (
    <div className={`deck-span role-${span.role}`} style={spanStyle(span)}>
      <RichTextView text={span.text} />
    </div>
  );
}
