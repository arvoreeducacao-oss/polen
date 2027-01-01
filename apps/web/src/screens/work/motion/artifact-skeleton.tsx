import "./motion.css";
import type { ComponentType, CSSProperties } from "react";
import type { ArtifactKind } from "@polen/shared";
import { Loading } from "../../../components/states.tsx";
import { useI18n } from "../../../lib/i18n.tsx";

export type SkeletonShape = "document" | "sheet" | "slides" | "video" | "board";

export function skeletonShapeFor(kind: ArtifactKind | null): SkeletonShape | null {
  if (kind === "document" || kind === "markdown") return "document";
  if (kind === "spreadsheet") return "sheet";
  if (kind === "presentation" || kind === "deck") return "slides";
  if (kind === "video") return "video";
  if (kind === "board" || kind === "design") return "board";
  return null;
}

function Ghost({ className = "", style }: { className?: string; style?: CSSProperties }) {
  return <i className={`ghost ${className}`.trim()} style={style} />;
}

const paragraphWidths = [
  ["100%", "96%", "91%", "58%"],
  ["100%", "93%", "97%", "88%", "41%"],
  ["100%", "84%"],
];

function DocumentGhost() {
  return (
    <div className="sk-doc">
      <Ghost className="sk-h1" style={{ width: "48%" }} />
      {paragraphWidths.map((lines, block) => (
        <div key={block} className="sk-doc-block">
          {block === 1 ? <Ghost className="sk-h2" style={{ width: "32%" }} /> : null}
          {lines.map((width, line) => (
            <Ghost key={line} className="sk-line" style={{ width }} />
          ))}
        </div>
      ))}
      <Ghost className="sk-media" />
    </div>
  );
}

const sheetColumns = 6;
const sheetFilledRows = 14;
const sheetRows = 40;
const cellFill = [76, 52, 0, 88, 34, 64, 0, 46, 70, 0, 58, 82];

function SheetCellGhost({ row, column }: { row: number; column: number }) {
  const fill = row === 0 ? 70 : (cellFill[(row * 5 + column * 3) % cellFill.length] ?? 0);
  return (
    <span className="sk-cell">
      {fill ? (
        <Ghost className={row === 0 ? "sk-cell-bar sk-strong" : "sk-cell-bar"} style={{ width: `${fill}%` }} />
      ) : null}
    </span>
  );
}

export function SheetGridGhost({ formula = true }: { formula?: boolean }) {
  return (
    <>
      {formula ? (
        <div className="sk-sheet-formula">
          <Ghost className="sk-pill" style={{ width: 28 }} />
          <Ghost className="sk-line" style={{ width: 120 }} />
        </div>
      ) : null}
      <div className="sk-grid">
        <div className="sk-grid-rows">
          {Array.from({ length: sheetRows }, (_, row) => (
            <Ghost key={row} className="sk-letter" />
          ))}
        </div>
        <div className="sk-grid-cells" style={{ gridTemplateColumns: `repeat(${sheetColumns}, 88px)` }}>
          {Array.from({ length: sheetFilledRows * sheetColumns }, (_, index) => (
            <SheetCellGhost key={index} row={Math.floor(index / sheetColumns)} column={index % sheetColumns} />
          ))}
        </div>
      </div>
    </>
  );
}

function SheetGhost() {
  return (
    <div className="sk-sheet">
      <div className="sk-sheet-bar">
        {[52, 28, 28, 28, 64, 40].map((width, index) => (
          <Ghost key={index} className="sk-pill" style={{ width }} />
        ))}
      </div>
      <SheetGridGhost />
    </div>
  );
}

function SlideGhost({ thumb = false }: { thumb?: boolean }) {
  return (
    <div className={thumb ? "sk-slide sk-thumb" : "sk-slide"}>
      <Ghost className="sk-slide-title" style={{ width: thumb ? "62%" : "54%" }} />
      {thumb ? null : (
        <>
          <Ghost className="sk-line" style={{ width: "72%" }} />
          <Ghost className="sk-line" style={{ width: "64%" }} />
          <Ghost className="sk-line" style={{ width: "46%" }} />
        </>
      )}
    </div>
  );
}

function SlidesGhost() {
  return (
    <div className="sk-slides">
      <div className="sk-rail">
        {[0, 1, 2, 3].map((index) => (
          <div key={index} className={index === 0 ? "sk-rail-item on" : "sk-rail-item"}>
            <SlideGhost thumb />
          </div>
        ))}
      </div>
      <div className="sk-stage">
        <SlideGhost />
      </div>
    </div>
  );
}

function VideoGhost() {
  return (
    <div className="sk-video">
      <div className="sk-stage">
        <SlideGhost />
      </div>
      <Ghost className="sk-video-play" />
      <div className="sk-video-scenes">
        {[0, 1, 2, 3].map((index) => (
          <SlideGhost key={index} thumb />
        ))}
      </div>
    </div>
  );
}

const boardShapes: { className: string; style: CSSProperties }[] = [
  { className: "sk-node", style: { left: "12%", top: "18%", width: "18%", height: "16%" } },
  { className: "sk-node sk-round", style: { left: "44%", top: "14%", width: "16%", height: "22%" } },
  { className: "sk-node", style: { left: "72%", top: "20%", width: "17%", height: "15%" } },
  { className: "sk-node sk-note", style: { left: "18%", top: "58%", width: "15%", height: "22%" } },
  { className: "sk-node", style: { left: "50%", top: "60%", width: "22%", height: "17%" } },
];

function BoardGhost() {
  return (
    <div className="sk-board">
      <div className="sk-board-area">
        <svg className="sk-links" viewBox="0 0 100 100" preserveAspectRatio="none">
          <path d="M30 26 L44 25" />
          <path d="M60 25 L72 27" />
          <path d="M52 36 C52 46 60 50 61 60" />
          <path d="M25 34 C24 44 25 50 25 58" />
        </svg>
        {boardShapes.map((shape, index) => (
          <Ghost key={index} className={shape.className} style={shape.style} />
        ))}
      </div>
    </div>
  );
}

const ghosts: Record<SkeletonShape, ComponentType> = {
  document: DocumentGhost,
  sheet: SheetGhost,
  slides: SlidesGhost,
  video: VideoGhost,
  board: BoardGhost,
};

export function ArtifactSkeleton({ kind, label }: { kind: ArtifactKind | null; label?: string }) {
  const { t } = useI18n();
  const shape = skeletonShapeFor(kind);
  if (!shape) return <Loading label={label} />;
  const Shape = ghosts[shape];
  return (
    <div className="artifact-skeleton" data-shape={shape} role="status">
      <span className="sr-only">{label ?? t("common.loading")}</span>
      <div className="artifact-skeleton-art" aria-hidden="true">
        <Shape />
      </div>
    </div>
  );
}
