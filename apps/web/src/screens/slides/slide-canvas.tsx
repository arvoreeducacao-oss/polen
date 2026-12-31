import type { Deck, DeckTable } from "@polen/shared";
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useI18n } from "../../lib/i18n.tsx";
import {
  blockMinScale,
  slideBlueprint,
  slideHeight,
  slideWidth,
  visibleSpans,
  type Frame,
  type SlideBlock,
  type TextBlock,
  type TextSpan,
} from "./blueprint.ts";
import { ChartView } from "./chart-view.tsx";
import { useEditableImageSource } from "../work/editable/images.tsx";
import { fitSlide } from "./fit.ts";
import { SpanView } from "./rich-text-view.tsx";
import { deckColor, deckTheme, type DeckTheme } from "./themes.ts";
import "./slides.css";

export type RenderSpan = (span: TextSpan, block: TextBlock) => ReactNode;
export type RenderEmptyBlock = (block: Exclude<SlideBlock, TextBlock>) => ReactNode;

function place(frame: Frame): CSSProperties {
  return { left: frame.x, top: frame.y, width: frame.w, height: frame.h };
}

function themeVariables(theme: DeckTheme): CSSProperties {
  return {
    ["--deck-bg" as string]: theme.background,
    ["--deck-surface" as string]: theme.surface,
    ["--deck-line" as string]: theme.line,
    ["--deck-text" as string]: theme.text,
    ["--deck-muted" as string]: theme.muted,
    ["--deck-faint" as string]: theme.faint,
    ["--deck-accent" as string]: theme.accent,
    ["--deck-accent-soft" as string]: theme.accentSoft,
    ["--deck-onAccent" as string]: theme.onAccent,
  };
}

const anchors = { top: "flex-start", middle: "center", bottom: "flex-end" } as const;

export type EditCell = (path: string, text: string) => void;

function Cell({
  as: Tag,
  text,
  path,
  onEdit,
}: {
  as: "th" | "td";
  text: string;
  path: string;
  onEdit: EditCell | undefined;
}) {
  if (!onEdit) return <Tag>{text}</Tag>;
  return (
    <Tag
      contentEditable="plaintext-only"
      suppressContentEditableWarning
      data-path={path}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          event.currentTarget.blur();
        }
      }}
      onBlur={(event) => {
        const next = (event.currentTarget.textContent ?? "").replace(/\s+/g, " ").trim();
        if (next !== text) onEdit(path, next);
      }}
    >
      {text}
    </Tag>
  );
}

function TableView({
  table,
  onEditCell,
  pathPrefix = "",
}: {
  table: DeckTable;
  onEditCell: EditCell | undefined;
  pathPrefix?: string;
}) {
  return (
    <table className="deck-table">
      <thead>
        <tr>
          {table.header.map((cell, index) => (
            <Cell key={index} as="th" text={cell} path={`${pathPrefix}table.header.${index + 1}`} onEdit={onEditCell} />
          ))}
        </tr>
      </thead>
      <tbody>
        {table.rows.map((row, index) => (
          <tr key={index}>
            {row.map((cell, at) => (
              <Cell
                key={at}
                as="td"
                text={cell}
                path={`${pathPrefix}table.rows.${index + 1}.${at + 1}`}
                onEdit={onEditCell}
              />
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function ShapeView({ block, theme }: { block: Extract<SlideBlock, { kind: "shape" }>; theme: DeckTheme }) {
  const { w, h } = block.frame;
  const fill = deckColor(theme, block.fill);
  const stroke = block.stroke === "none" ? "none" : deckColor(theme, block.stroke);
  const width = block.stroke === "none" ? 0 : block.strokeWidth;
  const inset = width / 2;
  const common = { fill, stroke, strokeWidth: width, vectorEffect: "non-scaling-stroke" as const };
  let shape: ReactNode;
  switch (block.shape) {
    case "rect":
      shape = <rect x={inset} y={inset} width={Math.max(0, w - width)} height={Math.max(0, h - width)} {...common} />;
      break;
    case "rounded": {
      const radius = Math.min(24, Math.min(w, h) / 2);
      shape = (
        <rect
          x={inset}
          y={inset}
          width={Math.max(0, w - width)}
          height={Math.max(0, h - width)}
          rx={radius}
          ry={radius}
          {...common}
        />
      );
      break;
    }
    case "ellipse":
      shape = (
        <ellipse cx={w / 2} cy={h / 2} rx={Math.max(0, w / 2 - inset)} ry={Math.max(0, h / 2 - inset)} {...common} />
      );
      break;
    case "triangle":
      shape = <polygon points={`${w / 2},${inset} ${w - inset},${h - inset} ${inset},${h - inset}`} {...common} />;
      break;
    case "arrow": {
      const head = Math.min(w * 0.45, h);
      const shaft = h * 0.25;
      shape = (
        <polygon
          points={`${inset},${shaft} ${w - head},${shaft} ${w - head},${inset} ${w - inset},${h / 2} ${w - head},${h - inset} ${w - head},${h - shaft} ${inset},${h - shaft}`}
          {...common}
        />
      );
      break;
    }
    case "line": {
      const color = stroke === "none" ? (fill === "transparent" ? deckColor(theme, "text") : fill) : stroke;
      const lineWidth = width > 0 ? width : 3;
      shape =
        h > w ? (
          <line x1={w / 2} y1={0} x2={w / 2} y2={h} stroke={color} strokeWidth={lineWidth} />
        ) : (
          <line x1={0} y1={h / 2} x2={w} y2={h / 2} stroke={color} strokeWidth={lineWidth} />
        );
      break;
    }
  }
  return (
    <svg
      className="deck-shape"
      data-owner={block.owner}
      style={place(block.frame)}
      viewBox={`0 0 ${w} ${h}`}
      aria-hidden="true"
    >
      {shape}
    </svg>
  );
}

function BlockView({
  block,
  theme,
  locale,
  editing,
  renderSpan,
  renderEmpty,
  onEditCell,
}: {
  block: SlideBlock;
  theme: DeckTheme;
  locale: string;
  editing: boolean;
  renderSpan: RenderSpan | undefined;
  renderEmpty: RenderEmptyBlock | undefined;
  onEditCell: EditCell | undefined;
}) {
  const imageSource = useEditableImageSource();
  switch (block.kind) {
    case "text": {
      const spans = visibleSpans(block, editing);
      if (spans.length === 0) return null;
      return (
        <div
          className="deck-text"
          data-owner={block.owner}
          data-fit=""
          data-fit-min={blockMinScale(block)}
          data-fit-group={block.group ?? undefined}
          style={{ ...place(block.frame), justifyContent: anchors[block.anchor], textAlign: block.align }}
        >
          <div className="deck-text-inner">
            {spans.map((span, index) =>
              renderSpan && span.path !== null ? (
                <div key={`${span.path}-${index}`} className="deck-span-slot">
                  {renderSpan(span, block)}
                </div>
              ) : (
                <SpanView key={`${span.path ?? span.role}-${index}`} span={span} />
              ),
            )}
          </div>
        </div>
      );
    }
    case "card":
      return <div className="deck-card" data-owner={block.owner} style={place(block.frame)} />;
    case "badge":
      return (
        <div className="deck-badge" data-owner={block.owner} style={place(block.frame)}>
          {block.label}
        </div>
      );
    case "rule":
      return <div className="deck-rule" data-owner={block.owner} style={place(block.frame)} />;
    case "dot":
      return <div className="deck-dot" data-owner={block.owner} style={place(block.frame)} />;
    case "image":
      if (!block.image) return editing && renderEmpty ? renderEmpty(block) : null;
      return (
        <img
          className="deck-image"
          data-owner={block.owner}
          src={imageSource(block.image.fileId)}
          alt={block.image.alt}
          draggable={false}
          style={{ ...place(block.frame), objectFit: block.image.fit }}
        />
      );
    case "table":
      if (!block.table) return editing && renderEmpty ? renderEmpty(block) : null;
      return (
        <div
          className="deck-table-wrap"
          data-owner={block.owner}
          data-fit=""
          data-fit-min="0.6"
          style={place(block.frame)}
        >
          <div className="deck-text-inner">
            <TableView
              table={block.table}
              onEditCell={editing ? onEditCell : undefined}
              pathPrefix={block.pathPrefix}
            />
          </div>
        </div>
      );
    case "shape":
      return <ShapeView block={block} theme={theme} />;
    case "chart":
      if (!block.chart) return editing && renderEmpty ? renderEmpty(block) : null;
      return (
        <div className="deck-chart-wrap" data-owner={block.owner} style={place(block.frame)}>
          <ChartView chart={block.chart} theme={theme} width={block.frame.w} height={block.frame.h} locale={locale} />
        </div>
      );
  }
}

export function useSlideScale(): { ref: (node: HTMLDivElement | null) => void; scale: number } {
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(0);
  useLayoutEffect(() => {
    if (!node) return;
    const measure = () => setScale(node.clientWidth / slideWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return { ref: setNode, scale };
}

export function SlideCanvas({
  deck,
  index,
  className,
  label,
  editing = false,
  renderSpan,
  renderEmpty,
  onEditCell,
  onOverflowChange,
  children,
}: {
  deck: Deck;
  index: number;
  className?: string;
  label?: string;
  editing?: boolean;
  renderSpan?: RenderSpan;
  renderEmpty?: RenderEmptyBlock;
  onEditCell?: EditCell;
  onOverflowChange?: (overflow: boolean) => void;
  children?: ReactNode;
}) {
  const { locale } = useI18n();
  const slide = deck.slides[index];
  const theme = deckTheme(deck.theme);
  const { ref, scale } = useSlideScale();
  const slideRef = useRef<HTMLDivElement>(null);
  const blueprint = useMemo(
    () => (slide ? slideBlueprint(slide, { index, total: deck.slides.length, footer: deck.footer, editing }) : null),
    [slide, index, deck.slides.length, deck.footer, editing],
  );
  const overflowRef = useRef(onOverflowChange);
  useLayoutEffect(() => {
    overflowRef.current = onOverflowChange;
  });

  useLayoutEffect(() => {
    const root = slideRef.current;
    if (!root || scale === 0) return;
    const refit = () => {
      const overflow = fitSlide(root);
      overflowRef.current?.(overflow);
    };
    refit();
    const fonts = document.fonts;
    fonts?.addEventListener?.("loadingdone", refit);
    return () => fonts?.removeEventListener?.("loadingdone", refit);
  }, [blueprint, scale]);

  if (!slide || !blueprint) return null;
  return (
    <div
      ref={ref}
      className={`deck-frame${className ? ` ${className}` : ""}`}
      role={editing ? "group" : "img"}
      aria-label={label}
    >
      <div
        ref={slideRef}
        className={`deck-slide${theme.dark ? " dark" : ""}${editing ? " editing" : ""}`}
        style={{
          ...themeVariables(theme),
          width: slideWidth,
          height: slideHeight,
          transform: `scale(${scale})`,
          background: blueprint.fill ? deckColor(theme, blueprint.fill) : theme[blueprint.background],
          visibility: scale === 0 ? "hidden" : undefined,
        }}
      >
        {blueprint.blocks.map((block) => (
          <BlockView
            key={block.key}
            block={block}
            theme={theme}
            locale={locale}
            editing={editing}
            renderSpan={renderSpan}
            renderEmpty={renderEmpty}
            onEditCell={onEditCell}
          />
        ))}
        {children}
      </div>
    </div>
  );
}
