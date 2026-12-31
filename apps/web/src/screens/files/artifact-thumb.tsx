import { useQuery } from "@tanstack/react-query";
import {
  Component,
  Suspense,
  lazy,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  type ArtifactKind,
  type ArtifactSummary,
  boardKindSpec,
  deckSpec,
  type DesignFrame,
  designSpec,
  documentSpec,
  type EditableContent,
  type EditableKindSpec,
  type HtmlDeck,
  type HtmlDeckFrameEvent,
  parseEditableContent,
  polenFrameMessage,
  presentationSpec,
  type Video,
  videoSpec,
} from "@polen/shared";
import { spreadsheetSpec } from "@polen/shared/spreadsheet";
import { renderMermaidSvg } from "../../components/mermaid-block.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { DeckFrame, useDeckAssets, type DeckFrameView } from "../deck/deck-frame.tsx";
import { DeckSlideThumbnail } from "../deck/deck-thumbnail.tsx";
import { artifactKeys, useArtifactVersion, usePreviewUrl } from "../work/artifacts/api.ts";
import { frameDeck } from "../work/editable/design/frames.ts";
import { SceneStill, useVideoAssets, videoRatio } from "../work/editable/video/picture.tsx";
import { useAppliedThemeName } from "../work/shared/hooks.ts";
import { createFrameSlots } from "./frame-slots.ts";
import {
  boardThumbnail,
  codeThumbnailLines,
  designThumbnailFrame,
  designThumbnailSize,
  documentThumbnailLines,
  markdownThumbnailLines,
  sheetColumnsThatFit,
  sheetThumbnail,
  type BoardThumbnail,
  type BoardThumbnailMark,
  type ThumbnailLine,
} from "./thumbnail-content.ts";

const PresentationThumb = lazy(() => import("./presentation-thumb.tsx"));

const thumbnailKinds = new Set<ArtifactKind>([
  "markdown",
  "document",
  "code",
  "spreadsheet",
  "board",
  "presentation",
  "deck",
  "design",
  "video",
  "html",
  "react",
  "mermaid",
]);

export function hasArtifactThumb(kind: ArtifactKind): boolean {
  return thumbnailKinds.has(kind);
}

const frameSlots = createFrameSlots<Element>(6, (left, right) =>
  Boolean(left.compareDocumentPosition(right) & Node.DOCUMENT_POSITION_FOLLOWING),
);
const appViewportWidth = 1024;

type ThumbProps = {
  artifact: ArtifactSummary;
  host: Element | null;
  near: boolean;
  seen: boolean;
  placeholder: ReactNode;
};

const nearCallbacks = new Map<Element, (near: boolean) => void>();
let nearObserver: IntersectionObserver | null = null;

function observeNear(node: Element, onChange: (near: boolean) => void): () => void {
  if (typeof IntersectionObserver === "undefined") return () => undefined;
  nearObserver ??= new IntersectionObserver(
    (entries) => {
      for (const entry of entries) nearCallbacks.get(entry.target)?.(entry.isIntersecting);
    },
    { rootMargin: "200px 0px" },
  );
  nearCallbacks.set(node, onChange);
  nearObserver.observe(node);
  return () => {
    nearCallbacks.delete(node);
    nearObserver?.unobserve(node);
  };
}

function useNearViewport() {
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const [state, setState] = useState({ near: false, seen: false });
  useEffect(() => {
    if (!node) return;
    return observeNear(node, (near) => setState((current) => ({ near, seen: current.seen || near })));
  }, [node]);
  return { ref: setNode, host: node, ...state };
}

function useFrameSlot(host: Element | null, wanted: boolean): boolean {
  const key = useId();
  const asking = wanted && host !== null;
  useEffect(() => {
    if (!asking || !host) return;
    frameSlots.request(key, host);
    return () => frameSlots.release(key);
  }, [asking, host, key]);
  const held = useSyncExternalStore(
    frameSlots.subscribe,
    () => frameSlots.holds(key),
    () => false,
  );
  return asking && held;
}

function useBoxSize() {
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    if (!node) return;
    const measure = () => setSize({ width: node.clientWidth, height: node.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return { ref: setNode, ...size };
}

function useSource(artifact: ArtifactSummary, enabled: boolean): string | undefined {
  return useArtifactVersion(enabled ? artifact.id : null, artifact.latestVersion).data?.content;
}

function useParsed<Content extends EditableContent>(
  spec: EditableKindSpec<Content>,
  raw: string | undefined,
): Content | null {
  return useMemo(() => {
    if (raw === undefined) return null;
    const parsed = parseEditableContent(spec, raw);
    return parsed.ok ? parsed.content : null;
  }, [spec, raw]);
}

class ThumbBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function TextPage({ title, lines }: { title: string; lines: ThumbnailLine[] }) {
  return (
    <div className="lib-thumb page">
      <div className="lib-page">
        <b className="lib-page-title">{title}</b>
        {lines.map((line, index) => (
          <span key={index} className={`lib-page-line ${line.kind}`}>
            {line.text}
          </span>
        ))}
      </div>
    </div>
  );
}

function DocumentThumb({ artifact, seen, placeholder }: ThumbProps) {
  const document = useParsed(documentSpec, useSource(artifact, seen));
  const lines = useMemo(
    () => (document ? documentThumbnailLines(document, artifact.title) : null),
    [document, artifact.title],
  );
  return lines ? <TextPage title={artifact.title} lines={lines} /> : placeholder;
}

function MarkdownThumb({ artifact, seen, placeholder }: ThumbProps) {
  const source = useSource(artifact, seen);
  const lines = useMemo(
    () => (source === undefined ? null : markdownThumbnailLines(source, artifact.title)),
    [source, artifact.title],
  );
  return lines ? <TextPage title={artifact.title} lines={lines} /> : placeholder;
}

function CodeThumb({ artifact, seen, placeholder }: ThumbProps) {
  const source = useSource(artifact, seen);
  const lines = useMemo(() => (source === undefined ? [] : codeThumbnailLines(source)), [source]);
  if (lines.length === 0) return placeholder;
  return (
    <div className="lib-thumb code-real">
      <pre>{lines.join("\n")}</pre>
    </div>
  );
}

function SheetThumb({ artifact, seen, placeholder }: ThumbProps) {
  const { locale } = useI18n();
  const box = useBoxSize();
  const workbook = useParsed(spreadsheetSpec, useSource(artifact, seen));
  const sheet = useMemo(() => {
    if (!workbook) return null;
    const format = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
    return sheetThumbnail(workbook, (value) => format.format(value));
  }, [workbook, locale]);
  if (!sheet) return placeholder;
  const shown = sheetColumnsThatFit(sheet.widths.length, box.width);
  return (
    <div className="lib-thumb sheet-real">
      <div
        ref={box.ref}
        className="lib-sheet"
        style={{
          gridTemplateColumns: sheet.widths
            .slice(0, shown)
            .map((width) => `minmax(0, ${width}fr)`)
            .join(" "),
        }}
      >
        {sheet.rows.flatMap((row, rowIndex) =>
          row.slice(0, shown).map((cell, columnIndex) => {
            const classes = [rowIndex === 0 ? "head" : "", cell.numeric ? "num" : "", cell.bold ? "bold" : ""];
            return (
              <span key={`${rowIndex}:${columnIndex}`} className={classes.filter(Boolean).join(" ") || undefined}>
                {cell.text}
              </span>
            );
          }),
        )}
      </div>
    </div>
  );
}

function rotation(angle: number, box: { x: number; y: number; width: number; height: number }) {
  if (!angle) return undefined;
  return `rotate(${(angle * 180) / Math.PI} ${box.x + box.width / 2} ${box.y + box.height / 2})`;
}

function BoardMark({ mark }: { mark: BoardThumbnailMark }) {
  if (mark.type === "path") {
    return (
      <polyline
        points={mark.points.map(([x, y]) => `${x},${y}`).join(" ")}
        fill="none"
        stroke={mark.stroke}
        strokeDasharray={mark.dashed ? "4 3" : undefined}
        opacity={mark.opacity}
      />
    );
  }
  if (mark.type === "text") {
    const step = mark.fontSize * mark.lineHeight;
    const anchor = mark.align === "center" ? "middle" : mark.align === "right" ? "end" : "start";
    const x =
      mark.align === "center"
        ? mark.box.x + mark.box.width / 2
        : mark.align === "right"
          ? mark.box.x + mark.box.width
          : mark.box.x;
    return (
      <text
        fontSize={mark.fontSize}
        fill={mark.color}
        textAnchor={anchor}
        opacity={mark.opacity}
        transform={rotation(mark.angle, mark.box)}
      >
        {mark.lines.map((line, index) => (
          <tspan key={index} x={x} y={mark.box.y + step * index + mark.fontSize * 0.9}>
            {line}
          </tspan>
        ))}
      </text>
    );
  }
  const { box } = mark;
  const shared = {
    fill: mark.fill,
    stroke: mark.stroke,
    strokeDasharray: mark.dashed || mark.type === "frame" ? "4 3" : undefined,
    opacity: mark.opacity,
    transform: rotation(mark.angle, box),
  };
  if (mark.type === "ellipse") {
    return (
      <ellipse
        cx={box.x + box.width / 2}
        cy={box.y + box.height / 2}
        rx={box.width / 2}
        ry={box.height / 2}
        {...shared}
      />
    );
  }
  if (mark.type === "diamond") {
    const points = [
      [box.x + box.width / 2, box.y],
      [box.x + box.width, box.y + box.height / 2],
      [box.x + box.width / 2, box.y + box.height],
      [box.x, box.y + box.height / 2],
    ];
    return <polygon points={points.map(([x, y]) => `${x},${y}`).join(" ")} {...shared} />;
  }
  const radius = mark.rounded ? Math.min(box.width, box.height) * (mark.sticky ? 0.04 : 0.14) : 0;
  return (
    <rect
      className={mark.sticky ? "sticky" : undefined}
      x={box.x}
      y={box.y}
      width={box.width}
      height={box.height}
      rx={radius}
      {...shared}
    />
  );
}

function BoardPicture({ board }: { board: BoardThumbnail }) {
  const { box } = board;
  return (
    <div className="lib-thumb board-real">
      <div className="lib-board-paper" style={{ background: board.background }}>
        <svg
          className="lib-board"
          viewBox={`${box.x} ${box.y} ${box.width} ${box.height}`}
          preserveAspectRatio="xMidYMid meet"
          focusable="false"
        >
          {board.marks.map((mark) => (
            <BoardMark key={mark.id} mark={mark} />
          ))}
        </svg>
      </div>
    </div>
  );
}

function BoardThumb({ artifact, seen, placeholder }: ThumbProps) {
  const scene = useParsed(boardKindSpec, useSource(artifact, seen));
  const board = useMemo(() => (scene ? boardThumbnail(scene) : null), [scene]);
  return board ? <BoardPicture board={board} /> : placeholder;
}

function PresentationSlide({ artifact, seen, placeholder }: ThumbProps) {
  const deck = useParsed(presentationSpec, useSource(artifact, seen));
  if (!deck || deck.slides.length === 0) return placeholder;
  return (
    <Suspense fallback={placeholder}>
      <PresentationThumb deck={deck} />
    </Suspense>
  );
}

function FrameLayer({ shown, className, children }: { shown: boolean; className: string; children: ReactNode }) {
  return <div className={`lib-thumb lib-thumb-frame ${className}${shown ? " shown" : ""}`}>{children}</div>;
}

function DeckSlideLayer({ deck, title }: { deck: HtmlDeck; title: string }) {
  const [shown, setShown] = useState(false);
  const slide = deck.slides[0];
  const single = useMemo<HtmlDeck>(() => ({ ...deck, slides: slide ? [slide] : [] }), [deck, slide]);
  const assets = useDeckAssets(single);
  if (!slide) return null;
  return (
    <FrameLayer shown={shown} className="slide-frame">
      <DeckSlideThumbnail
        css={deck.css}
        slide={slide}
        assets={assets}
        title={title}
        className="lib-thumb-iframe"
        onEvent={(event: HtmlDeckFrameEvent) => {
          if (event.type === "polen:deck:shown") setShown(true);
        }}
      />
    </FrameLayer>
  );
}

function DeckThumb({ artifact, host, near, seen, placeholder }: ThumbProps) {
  const deck = useParsed(deckSpec, useSource(artifact, seen));
  const slot = useFrameSlot(host, near && deck !== null && deck.slides.length > 0);
  return (
    <>
      {placeholder}
      {slot && deck ? <DeckSlideLayer deck={deck} title={artifact.title} /> : null}
    </>
  );
}

const stillFrameView: DeckFrameView = {
  index: 0,
  step: 0,
  play: false,
  mode: "slide",
  editable: false,
  badges: false,
  transition: null,
};

function DesignFrameLayer({ css, frame, title }: { css: string; frame: DesignFrame; title: string }) {
  const [shown, setShown] = useState(false);
  const deck = useMemo(() => frameDeck(css, frame), [css, frame]);
  const size = useMemo(() => designThumbnailSize(frame), [frame]);
  const assets = useDeckAssets(deck);
  return (
    <FrameLayer shown={shown} className="slide-frame">
      <DeckFrame
        deck={deck}
        view={stillFrameView}
        assets={assets}
        title={title}
        size={size}
        className="lib-thumb-iframe"
        thumbnail
        onEvent={(event) => {
          if (event.type === "polen:deck:shown") setShown(true);
        }}
      />
    </FrameLayer>
  );
}

function DesignThumb({ artifact, host, near, seen, placeholder }: ThumbProps) {
  const design = useParsed(designSpec, useSource(artifact, seen));
  const frame = useMemo(() => (design ? designThumbnailFrame(design) : null), [design]);
  const slot = useFrameSlot(host, near && frame !== null);
  return (
    <>
      {placeholder}
      {slot && design && frame ? <DesignFrameLayer css={design.css} frame={frame} title={artifact.title} /> : null}
    </>
  );
}

function VideoSceneLayer({ video, title }: { video: Video; title: string }) {
  const [shown, setShown] = useState(false);
  const { css, code, scenes } = video;
  const opening = useMemo(() => ({ css, code, scenes: scenes.slice(0, 1) }), [css, code, scenes]);
  const assets = useVideoAssets(opening);
  return (
    <FrameLayer shown={shown} className="video-real">
      <div className="lib-video" style={videoRatio(video)}>
        <SceneStill
          video={video}
          at={0}
          assets={assets}
          title={title}
          className="lib-thumb-iframe"
          onEvent={(event) => {
            if (event.type === "polen:deck:shown") setShown(true);
          }}
        />
      </div>
    </FrameLayer>
  );
}

function VideoThumb({ artifact, host, near, seen, placeholder }: ThumbProps) {
  const video = useParsed(videoSpec, useSource(artifact, seen));
  const slot = useFrameSlot(host, near && video !== null);
  return (
    <>
      {placeholder}
      {slot && video ? <VideoSceneLayer video={video} title={artifact.title} /> : null}
    </>
  );
}

function AppScreenLayer({ url, title, onFailed }: { url: string; title: string; onFailed: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const screen = useBoxSize();
  const [shown, setShown] = useState(false);
  const failed = useRef(onFailed);

  useEffect(() => {
    failed.current = onFailed;
  }, [onFailed]);

  useEffect(() => {
    const listen = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow) return;
      const data = polenFrameMessage(event.data) as { type?: unknown } | null;
      if (data && data.type === "polen:artifact-error") failed.current();
    };
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, []);

  const scale = screen.width > 0 ? screen.width / appViewportWidth : 0;
  const style: CSSProperties = {
    width: appViewportWidth,
    height: scale > 0 ? Math.ceil(screen.height / scale) : 0,
    transform: `scale(${scale})`,
  };
  return (
    <FrameLayer shown={shown} className="app-real">
      <div ref={screen.ref} className="lib-app-screen">
        {scale > 0 ? (
          <iframe
            ref={frame}
            title={title}
            src={url}
            style={style}
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            loading="lazy"
            tabIndex={-1}
            aria-hidden="true"
            onLoad={() => setShown(true)}
          />
        ) : null}
      </div>
    </FrameLayer>
  );
}

function AppThumb({ artifact, host, near, placeholder }: ThumbProps) {
  const theme = useAppliedThemeName();
  const [failed, setFailed] = useState(false);
  const slot = useFrameSlot(host, near && !failed);
  const url = usePreviewUrl(artifact.id, artifact.latestVersion, theme, slot);
  return (
    <>
      {placeholder}
      {slot && url.data ? (
        <AppScreenLayer key={url.data} url={url.data} title={artifact.title} onFailed={() => setFailed(true)} />
      ) : null}
    </>
  );
}

function MermaidThumb({ artifact, seen, placeholder }: ThumbProps) {
  const theme = useAppliedThemeName();
  const source = useSource(artifact, seen);
  const svg = useQuery({
    queryKey: [...artifactKeys.version(artifact.id, artifact.latestVersion), "thumbnail", theme],
    queryFn: () => renderMermaidSvg(source ?? "", theme === "dark"),
    enabled: source !== undefined && source.trim() !== "",
    staleTime: Infinity,
    retry: false,
  });
  const image = useMemo(
    () => (svg.data ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.data)}` : null),
    [svg.data],
  );
  if (!image) return placeholder;
  return (
    <div className="lib-thumb diagram-real">
      <img src={image} alt="" />
    </div>
  );
}

function KindThumb(props: ThumbProps) {
  switch (props.artifact.kind) {
    case "document":
      return <DocumentThumb {...props} />;
    case "markdown":
      return <MarkdownThumb {...props} />;
    case "code":
      return <CodeThumb {...props} />;
    case "spreadsheet":
      return <SheetThumb {...props} />;
    case "board":
      return <BoardThumb {...props} />;
    case "presentation":
      return <PresentationSlide {...props} />;
    case "deck":
      return <DeckThumb {...props} />;
    case "design":
      return <DesignThumb {...props} />;
    case "video":
      return <VideoThumb {...props} />;
    case "html":
    case "react":
      return <AppThumb {...props} />;
    case "mermaid":
      return <MermaidThumb {...props} />;
    default:
      return props.placeholder;
  }
}

export function ArtifactThumb({ artifact, placeholder }: { artifact: ArtifactSummary; placeholder: ReactNode }) {
  const { ref, host, near, seen } = useNearViewport();
  return (
    <div ref={ref} className="lib-thumb-host" aria-hidden="true">
      <ThumbBoundary key={`${artifact.id}:${artifact.latestVersion}`} fallback={placeholder}>
        <KindThumb artifact={artifact} host={host} near={near} seen={seen} placeholder={placeholder} />
      </ThumbBoundary>
    </div>
  );
}
