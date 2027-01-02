import {
  Design,
  designBounds,
  designDeviceSizes,
  designFrameNumber,
  designLimits,
  newDesignFrameId,
  type DesignDevice,
  type DesignFrame,
  type HtmlDeckFrameEvent,
  type HtmlDeckFrameLayer,
} from "@polen/shared";
import {
  CaretDownIcon,
  ChatTeardropIcon,
  CheckIcon,
  CopyIcon,
  CursorIcon,
  DevicesIcon,
  FlagIcon,
  FlowArrowIcon,
  HandIcon,
  LinkSimpleIcon,
  MinusIcon,
  NoteIcon,
  PlayIcon,
  PlusIcon,
  PlusSquareIcon,
  SidebarSimpleIcon,
  SparkleIcon,
  TrashIcon,
} from "@phosphor-icons/react";
import { SearchIcon } from "../../../../components/icons.tsx";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { useI18n } from "../../../../lib/i18n.tsx";
import { usePhoneWidth } from "../../../../lib/layout.tsx";
import { shortcutText } from "../../../../lib/keyboard.ts";
import { HelpTip } from "../../../../components/help-tip.tsx";
import {
  DeckFrame,
  useDeckAssetsFor,
  useDeckAssetsState,
  type DeckFrameAssets,
  type DeckFrameHandle,
  type DeckFrameView,
} from "../../../deck/deck-frame.tsx";
import { useDeckHistory } from "../../../slides/editor/history.ts";
import { usePopover } from "../../shared/hooks.ts";
import { useFramePainted } from "../../../deck/frame-painted.ts";
import type { LiveRoomSnapshot } from "@polen/shared/live-room";
import type { EditableEditorProps } from "../kind-view.tsx";
import { ThumbPeople } from "../../../slides/editor/deck-people.tsx";
import { useLiveRoomContent } from "../live-room-content.ts";
import {
  centerOn,
  fitView,
  pinchView,
  minimapMap,
  minimapRect,
  minimapToWorld,
  toScreen,
  toWorld,
  unionBounds,
  visibleWorld,
  canvasGrid,
  wheelZoomFactor,
  zoomAt,
  zoomStep,
  type CanvasPoint,
  type CanvasSize,
  type CanvasView,
} from "./canvas-math.ts";
import {
  addFrame,
  frameRoom,
  deleteFrame,
  designDeck,
  duplicateFrame,
  frameDeck,
  frameIsEmpty,
  moveFrame,
  renameFrame,
  setStart,
  withFrame,
} from "./frames.ts";
import { ElementToolbar, LayerList } from "./element-tools.tsx";
import { InspectPanel } from "./inspect-panel.tsx";
import { pieceDistances, type PieceRect } from "./piece-distance.ts";
import { componentHighlightCss, componentRows } from "./component-panel.ts";
import { ComponentPreview, ComponentsTab } from "./component-preview.tsx";
import { sizeText } from "./inspect.ts";
import {
  elementAtSpot,
  insideCard,
  noteGap,
  PinCard,
  PinFace,
  noteHeadOffset,
  notesByFrame,
  spotOnFrame,
  useFrameComments,
  worldOfSpot,
  type ProbedPiece,
} from "./frame-comments.tsx";
import { useFrameLinks, useSelectedFrameReport, useVersionFrame } from "./version-frame.tsx";
import { FrameExportMenu } from "./frame-export.tsx";
import { playStart } from "./play.ts";
import { PrototypeSelect } from "./prototype-select.tsx";
import { activePrototype, flowOfFrame, prototypeChoices, prototypeStart } from "./prototypes.ts";
import { PrototypePlayer } from "./player.tsx";
import { DesignPhoneView } from "./phone-view.tsx";
import {
  elementKind,
  elementKindLabel,
  elementOnScreen,
  elementSizePlace,
  elementTarget,
  frameOnScreen,
  linkPath,
  linkTarget,
  type SelectedElement,
} from "./selection.ts";
import { DeviceIcon } from "./device-icon.tsx";
import { frameLabelMode, framesWithCoveredLabels, mountedFrameIds, sameFrameIds } from "./frame-visibility.ts";
import {
  byDistanceTo,
  frameThumbnailLargestTier,
  frameThumbnailQuietMs,
  frameThumbnailSize,
  frameThumbnailTier,
  frameThumbnailTiers,
  useBrokenFramePictures,
  useFrameThumbnail,
  useFrameThumbnails,
} from "./frame-thumbnails.ts";
import { keptPicture, type KeptPicture } from "./kept-picture.ts";
import { DesignFullNotice, splitRequest } from "./design-full.tsx";
import { GoToPalette, type GoToPick } from "./go-to-palette.tsx";
import { frameGroups, sectionBoxes, sectionTitleReplacesNames } from "./sections.ts";
import { activeDeviceFilter, deviceCounts, flowLinks, framesOnDevice, type DeviceCount } from "./toolbar-filters.ts";
import { useElementSize } from "./use-element-size.ts";
import "./design.css";

type Tool = "select" | "hand" | "comment";
type PanelTab = "frames" | "layers" | "components";
const panelTabs: readonly PanelTab[] = ["frames", "layers", "components"];
type Drag = { id: string; pointer: number; x: number; y: number; dx: number; dy: number; moved: boolean };
type Pan = { pointer: number; x: number; y: number; view: CanvasView };
type Touches = {
  points: Map<number, CanvasPoint>;
  start: { view: CanvasView; points: Map<number, CanvasPoint> };
  moved: boolean;
  frameId: string | null;
};

const tapSlop = 6;

const minimapSize: CanvasSize = { width: 168, height: 104 };
const nudge = { small: 1, large: 10 };
const emptyLabelWidth = 180;
const minimapMinWidth = 600;
const followMinZoom = 0.15;
const liveHoverDelayMs = 150;
const noViewport: CanvasSize = { width: 0, height: 0 };
const previewView: CanvasView = { x: 56, y: 56, zoom: 0.25 };

type FrameNotice = "copied" | "copyFailed" | "missing";

const frameNoticeMs = 2600;

const frameNoticeText = {
  copied: "design.frameLinkCopied",
  copyFailed: "design.frameLinkCopyFailed",
  missing: "design.frameLinkMissing",
} as const;
const controlSelector =
  ".design-tools, .design-minimap, .design-frame-bar, .design-frame-empty button, .design-frame-label, .design-element-toolbar, .design-play-bar, .design-comment-pin, .pop";

const frameView: DeckFrameView = {
  index: 0,
  step: 0,
  play: false,
  mode: "slide",
  editable: false,
  badges: false,
  transition: null,
};

const editableFrameView: DeckFrameView = { ...frameView, editable: true, layers: true };

export function frameSizeLabel(frame: Pick<DesignFrame, "width" | "height">): string {
  return `${frame.width} × ${frame.height}`;
}

function FrameCanvas({
  frame,
  css,
  assets,
  assetsReady,
  shielded,
  handle,
  probing,
  onShieldDown,
  onProbeLeave,
  onEvent,
}: {
  frame: DesignFrame;
  css: string;
  assets: DeckFrameAssets;
  assetsReady: boolean;
  shielded: boolean;
  handle?: RefObject<DeckFrameHandle | null>;
  probing: boolean;
  onShieldDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onProbeLeave: () => void;
  onEvent: (event: HtmlDeckFrameEvent) => void;
}) {
  const html = frame.html;
  const deck = useMemo(() => frameDeck(css, { html }), [css, html]);
  const ownAssets = useDeckAssetsFor(deck, assets);
  const { painted, notice } = useFramePainted();
  const [opened, setOpened] = useState(assetsReady);
  if (assetsReady && !opened) setOpened(true);
  const size = useMemo(() => ({ width: frame.width, height: frame.height }), [frame.width, frame.height]);
  const own = useRef<DeckFrameHandle | null>(null);
  const ref = handle ?? own;
  const queued = useRef<{ x: number; y: number } | null>(null);
  const tick = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (tick.current !== null) cancelAnimationFrame(tick.current);
    },
    [],
  );
  const onShieldMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!probing || event.pointerType === "touch") return;
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return;
    queued.current = {
      x: ((event.clientX - box.left) / box.width) * frame.width,
      y: ((event.clientY - box.top) / box.height) * frame.height,
    };
    if (tick.current !== null) return;
    tick.current = requestAnimationFrame(() => {
      tick.current = null;
      const at = queued.current;
      if (at) ref.current?.probe(at.x, at.y);
    });
  };
  const onShieldLeave = () => {
    queued.current = null;
    if (probing) onProbeLeave();
  };
  if (!opened) return null;
  return (
    <>
      <DeckFrame
        deck={deck}
        view={shielded ? frameView : editableFrameView}
        assets={ownAssets}
        title={frame.name}
        size={size}
        className={`design-frame-view${painted ? "" : " waiting"}`}
        onEvent={(event) => {
          notice(event);
          onEvent(event);
        }}
        handle={ref}
      />
      {shielded ? (
        <div
          className="design-frame-shield"
          onPointerDown={onShieldDown}
          onPointerMove={onShieldMove}
          onPointerLeave={onShieldLeave}
        />
      ) : null}
    </>
  );
}

function FramePicture({ frame, thumbnailKey, tier }: { frame: DesignFrame; thumbnailKey: string; tier: number }) {
  const picture = useFrameThumbnail(thumbnailKey, tier);
  const [kept, setKept] = useState<KeptPicture | null>(null);
  if (picture && picture !== kept?.src) {
    setKept({ src: picture, frameId: frame.id, width: frame.width, height: frame.height });
  }
  const shown = picture ? { src: picture } : keptPicture(kept, frame);
  return shown ? <img className="design-frame-thumbnail" {...shown} alt="" draggable={false} decoding="sync" /> : null;
}

function FramePlaceholder({
  frame,
  thumbnailKey,
  tier,
  onPointerDown,
}: {
  frame: DesignFrame;
  thumbnailKey: string;
  tier: number;
  onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
}) {
  return (
    <div className="design-frame-placeholder" aria-hidden="true" onPointerDown={onPointerDown}>
      <FramePicture frame={frame} thumbnailKey={thumbnailKey} tier={tier} />
    </div>
  );
}

function AddFrameMenu({
  disabled,
  onAdd,
}: {
  disabled: boolean;
  onAdd: (device: DesignDevice, size?: { width: number; height: number }) => void;
}) {
  const { t } = useI18n();
  const { open, setOpen, ref } = usePopover<HTMLDivElement>();
  const [custom, setCustom] = useState({ width: "1440", height: "3200" });
  const width = Number(custom.width);
  const height = Number(custom.height);
  const valid = [width, height].every(
    (value) => Number.isInteger(value) && value >= designLimits.minSize && value <= designLimits.maxSize,
  );
  const submit = (event: { preventDefault: () => void }) => {
    event.preventDefault();
    if (!valid) return;
    onAdd("custom", { width, height });
    setOpen(false);
  };
  return (
    <div className="pop-anchor" ref={ref}>
      <button
        className="design-tool"
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        title={t("design.addFrame")}
        onClick={() => setOpen((value) => !value)}
      >
        <PlusSquareIcon size={17} />
        <span className="label-wide">{t("design.frame")}</span>
      </button>
      {open ? (
        <div className="pop design-add-menu" role="menu">
          {(["phone", "tablet", "desktop"] as const).map((device) => (
            <button
              key={device}
              className="menu-row"
              role="menuitem"
              onClick={() => {
                onAdd(device);
                setOpen(false);
              }}
            >
              <DeviceIcon device={device} size={16} />
              <span className="menu-title">{t(`design.device.${device}`)}</span>
              <span className="design-menu-size">{frameSizeLabel(designDeviceSizes[device])}</span>
            </button>
          ))}
          <form className="design-custom-size" onSubmit={submit}>
            <span className="menu-title">{t("design.device.custom")}</span>
            <label>
              <span className="sr-only">{t("design.width")}</span>
              <input
                inputMode="numeric"
                value={custom.width}
                aria-label={t("design.width")}
                onChange={(event) => setCustom({ ...custom, width: event.target.value })}
              />
            </label>
            <span aria-hidden="true">×</span>
            <label>
              <span className="sr-only">{t("design.height")}</span>
              <input
                inputMode="numeric"
                value={custom.height}
                aria-label={t("design.height")}
                onChange={(event) => setCustom({ ...custom, height: event.target.value })}
              />
            </label>
            <button className="btn sm" type="submit" disabled={!valid}>
              {t("design.add")}
            </button>
            {valid ? null : (
              <span className="design-custom-hint" role="alert">
                {t("design.sizeLimits", { min: designLimits.minSize, max: designLimits.maxSize })}
              </span>
            )}
          </form>
        </div>
      ) : null}
    </div>
  );
}

function DeviceFilterMenu({
  counts,
  total,
  value,
  onPick,
}: {
  counts: DeviceCount[];
  total: number;
  value: DesignDevice | null;
  onPick: (device: DesignDevice | null) => void;
}) {
  const { t } = useI18n();
  const { open, setOpen, ref } = usePopover<HTMLDivElement>();
  const options: { device: DesignDevice | null; count: number }[] = [{ device: null, count: total }, ...counts];
  return (
    <div className="pop-anchor" ref={ref}>
      <button
        className={`design-tool${value ? " on" : ""}`}
        aria-haspopup="menu"
        aria-expanded={open}
        title={t("design.deviceFilter")}
        onClick={() => setOpen((current) => !current)}
      >
        {value ? <DeviceIcon device={value} size={17} /> : <DevicesIcon size={17} />}
        <span className="label-wide">{value ? t(`design.device.${value}`) : t("design.allDevices")}</span>
        <CaretDownIcon size={11} />
      </button>
      {open ? (
        <div className="pop design-add-menu design-device-menu" role="menu">
          {options.map((option) => (
            <button
              key={option.device ?? "all"}
              role="menuitemradio"
              aria-checked={option.device === value}
              className={`menu-row${option.device === value ? " on" : ""}`}
              onClick={() => {
                onPick(option.device);
                setOpen(false);
              }}
            >
              <span className="design-device-check">
                {option.device === value ? <CheckIcon size={14} className="menu-check" /> : null}
              </span>
              <span className="menu-title">
                {option.device ? t(`design.device.${option.device}`) : t("design.allDevices")}
              </span>
              <span className="design-menu-size">{option.count}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function Minimap({
  frames,
  view,
  viewport,
  selected,
  onMove,
}: {
  frames: DesignFrame[];
  view: CanvasView;
  viewport: CanvasSize;
  selected: string | null;
  onMove: (point: CanvasPoint) => void;
}) {
  const { t } = useI18n();
  const visible = visibleWorld(view, viewport);
  const map = minimapMap(unionBounds(designBounds(frames), visible), minimapSize);
  const sight = minimapRect(map, visible);
  const place = (event: ReactPointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    onMove(minimapToWorld(map, { x: event.clientX - box.left, y: event.clientY - box.top }));
  };
  return (
    <div
      className="design-minimap"
      role="img"
      aria-label={t("design.minimap")}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        place(event);
      }}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) place(event);
      }}
    >
      {frames.map((frame) => {
        const rect = minimapRect(map, frame);
        return (
          <span
            key={frame.id}
            className={`design-minimap-frame${frame.id === selected ? " on" : ""}`}
            style={{ left: rect.x, top: rect.y, width: Math.max(2, rect.width), height: Math.max(2, rect.height) }}
          />
        );
      })}
      <span
        className="design-minimap-sight"
        style={{ left: sight.x, top: sight.y, width: sight.width, height: sight.height }}
      />
    </div>
  );
}

function FrameRename({ frame, onDone }: { frame: DesignFrame; onDone: (name: string | null) => void }) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(frame.name);
  return (
    <input
      className="design-frame-rename"
      value={draft}
      maxLength={designLimits.name}
      aria-label={t("design.rename")}
      autoFocus
      onPointerDown={(event) => event.stopPropagation()}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => onDone(draft)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") onDone(null);
      }}
    />
  );
}

const versionFlagRoom = 84;

function labelWidth(frameWidth: number, selected: boolean, flagged: boolean): number | undefined {
  if (flagged) return Math.max(0, frameWidth - versionFlagRoom);
  return selected ? undefined : frameWidth;
}

function versionMark(oldFrameId: string | null, frameId: string): string {
  if (oldFrameId === null) return "";
  return frameId === oldFrameId ? " old-version" : " dimmed";
}

export function roomDesign(snapshot: LiveRoomSnapshot | null): Design | null {
  if (snapshot?.kind !== "design") return null;
  const parsed = Design.safeParse(snapshot.content);
  return parsed.success ? parsed.data : null;
}

function FrameNotes({
  left,
  top,
  spots,
  render,
}: {
  left: number;
  top: number;
  spots: readonly { commentId: string; at: { x: number; y: number } }[];
  render: (commentId: string) => ReactNode;
}) {
  const columnRef = useRef<HTMLDivElement>(null);
  const [heads, setHeads] = useState<ReadonlyMap<string, number>>(new Map());
  const noteIds = spots.map((spot) => spot.commentId).join(" ");
  useLayoutEffect(() => {
    const column = columnRef.current;
    if (!column) return;
    const measure = () => {
      const next = new Map<string, number>();
      for (const child of column.children) {
        if (child instanceof HTMLElement && child.dataset.note) {
          next.set(child.dataset.note, child.offsetTop + noteHeadOffset);
        }
      }
      setHeads((current) =>
        current.size === next.size && [...next].every(([id, y]) => current.get(id) === y) ? current : next,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const child of column.children) observer.observe(child);
    return () => observer.disconnect();
  }, [noteIds]);
  const elbow = left - noteGap / 2;
  return (
    <>
      <svg className="design-note-ties" aria-hidden="true">
        {spots.map((spot) => {
          const head = top + (heads.get(spot.commentId) ?? noteHeadOffset);
          return (
            <path
              key={spot.commentId}
              d={`M ${spot.at.x} ${spot.at.y} H ${Math.max(spot.at.x, elbow)} V ${head} H ${left}`}
            />
          );
        })}
      </svg>
      {spots.map((spot) => (
        <span key={spot.commentId} className="design-note-dot" style={{ left: spot.at.x, top: spot.at.y }} />
      ))}
      <div ref={columnRef} className="design-notes" style={{ left, top }}>
        {spots.map((spot) => (
          <div key={spot.commentId} data-note={spot.commentId}>
            {render(spot.commentId)}
          </div>
        ))}
      </div>
    </>
  );
}

export default function DesignEditor({
  artifactId,
  version,
  title,
  content: savedContent,
  readOnly: viewOnly,
  onChange,
  onAskPolen,
  onFocusTarget,
  writing,
  room = null,
}: EditableEditorProps<Design>) {
  const { t, number } = useI18n();
  const live = useLiveRoomContent(room, roomDesign);
  const content = live.content ?? savedContent;
  const readOnly = viewOnly || (room !== null && !live.writable);
  const ownHistory = useDeckHistory(content, onChange);
  const roomHistory = live.history;
  const [held, setHeld] = useState<{ frameId: string; design: Design; base: LiveRoomSnapshot } | null>(null);
  const history = useMemo(
    () =>
      live.content
        ? {
            ...roomHistory,
            undo: () => {
              setHeld(null);
              roomHistory.undo();
            },
            redo: () => {
              setHeld(null);
              roomHistory.redo();
            },
          }
        : ownHistory,
    [live.content, roomHistory, ownHistory],
  );
  const frameComments = useFrameComments();
  const phone = usePhoneWidth();
  const canFrameComment = Boolean(frameComments?.canComment);
  const allFrames = useMemo(() => designDeck(content), [content]);
  const { assets, ready: assetsReady } = useDeckAssetsState(allFrames);
  const canvas = useElementSize();
  const viewport = useMemo<CanvasSize>(
    () => ({ width: canvas.width, height: canvas.height }),
    [canvas.width, canvas.height],
  );
  const [fitted, setFitted] = useState<CanvasView | null>(null);
  const view = fitted ?? previewView;
  const viewRef = useRef(view);
  useLayoutEffect(() => {
    viewRef.current = view;
  });
  const [tool, setTool] = useState<Tool>("select");
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelTab, setPanelTab] = useState<PanelTab>("frames");
  const [openComponentId, setOpenComponentId] = useState<string | null>(null);
  const [flowOn, setFlowOn] = useState(false);
  const [notesOn, setNotesOn] = useState(false);
  const [goToOpen, setGoToOpen] = useState(false);
  const [refused, setRefused] = useState<{ name: string; reason: "count" | "size" } | null>(null);
  const [deviceChoice, setDeviceChoice] = useState<DesignDevice | null>(null);
  const devices = useMemo(() => deviceCounts(content.frames), [content.frames]);
  const deviceFilter = activeDeviceFilter(deviceChoice, devices);
  const shownFrames = useMemo(() => framesOnDevice(content.frames, deviceFilter), [content.frames, deviceFilter]);
  const shownIds = useMemo(() => new Set(shownFrames.map((frame) => frame.id)), [shownFrames]);
  const [chosenId, setSelectedId] = useState<string | null>(null);
  const selectedId = chosenId && shownIds.has(chosenId) ? chosenId : null;
  const selected = content.frames.find((frame) => frame.id === selectedId) ?? null;
  const [drag, setDrag] = useState<Drag | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [picked, setPicked] = useState<{ frameId: string; event: SelectedElement } | null>(null);
  const [pointed, setPointed] = useState<{ frameId: string; path: string; rect: PieceRect } | null>(null);
  const [commentTarget, setCommentTarget] = useState<ProbedPiece | null>(null);
  const hoveredPiece = useRef<ProbedPiece | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [layers, setLayers] = useState<{ frameId: string; layers: HtmlDeckFrameLayer[] } | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const prototypes = useMemo(() => prototypeChoices(content), [content]);
  const [chosenPrototype, setChosenPrototype] = useState<string | null>(null);
  const [flowSelection, setFlowSelection] = useState(selectedId);
  if (flowSelection !== selectedId) {
    setFlowSelection(selectedId);
    const flow = flowOfFrame(prototypes, selectedId);
    if (flow) setChosenPrototype(flow.id);
  }
  const prototype = activePrototype(prototypes, chosenPrototype, content.start);
  const prototypeFrame =
    prototypes.length > 1 && prototype
      ? (prototypeStart(prototype, selectedId) ?? playStart(content, null))
      : playStart(content, selectedId);
  const frameHandle = useRef<DeckFrameHandle>(null);
  const mountedFrames = useRef<ReadonlySet<string>>(new Set());
  const element = picked && selected && picked.frameId === selected.id ? picked.event : null;
  const components = useMemo(() => componentRows(content), [content]);
  const openComponent = components.find((row) => row.component.id === openComponentId) ?? null;
  const highlightedFrames = useMemo(() => new Set(openComponent?.frames ?? []), [openComponent]);
  const frameCss = content.css + componentHighlightCss(openComponent?.component.id ?? null);
  if (held && held.frameId !== selectedId) setHeld(null);
  const publish = live.publish;
  useEffect(() => {
    if (room) publish(selectedId, []);
  }, [room, publish, selectedId]);
  const frameLayers = layers && selected && layers.frameId === selected.id ? layers.layers : null;
  const pan = useRef<Pan | null>(null);
  const touches = useRef<Touches | null>(null);
  const panning = tool === "hand" || spaceHeld;
  const commenting = tool === "comment" && canFrameComment;
  const interactive = !readOnly && !panning && !drag && !commenting;
  const draftPending = frameComments?.pending ?? null;
  const shownCommentTarget =
    commentTarget && (commenting || draftPending?.frame === commentTarget.frameId) ? commentTarget : null;
  const stopHoverTimer = () => {
    if (hoverTimer.current !== null) clearTimeout(hoverTimer.current);
    hoverTimer.current = null;
  };
  useEffect(() => stopHoverTimer, []);
  const enterFrame = (frameId: string) => {
    stopHoverTimer();
    hoverTimer.current = setTimeout(() => setHoverId(frameId), commenting ? 0 : liveHoverDelayMs);
  };
  const leaveFrame = (frameId: string) => {
    stopHoverTimer();
    setHoverId((current) => (current === frameId ? null : current));
  };
  const leaveCommentTarget = (frameId: string) => {
    if (hoveredPiece.current?.frameId === frameId) hoveredPiece.current = null;
    if (draftPending) return;
    setCommentTarget((current) => (current?.frameId === frameId ? null : current));
  };

  useEffect(() => {
    if (!commenting && !draftPending) setCommentTarget(null);
  }, [commenting, draftPending]);

  const commentsRef = useRef(frameComments);
  useLayoutEffect(() => {
    commentsRef.current = frameComments;
  });
  const openCard = Boolean(frameComments?.card && frameComments.focused);
  const leaveComment = () => {
    const comments = commentsRef.current;
    if (comments?.pending && comments.onCancelDraft) comments.onCancelDraft();
    else if (comments?.card && comments.focused && comments.onCloseCard) comments.onCloseCard();
    else {
      setCommentTarget(null);
      setTool("select");
    }
  };
  const leaveCommentRef = useRef(leaveComment);
  useLayoutEffect(() => {
    leaveCommentRef.current = leaveComment;
  });
  useEffect(() => {
    if (!commenting && !openCard) return;
    const listen = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("textarea, input, select, [contenteditable], [role='dialog'], [role='menu']")) return;
      event.preventDefault();
      leaveCommentRef.current();
    };
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, [commenting, openCard]);

  useLayoutEffect(() => {
    if (fitted || viewport.width <= 0 || viewport.height <= 0) return;
    setFitted(fitView(designBounds(content.frames), viewport));
  }, [fitted, viewport, content.frames]);

  const frameLinks = useFrameLinks();
  const [notice, setNotice] = useState<FrameNotice | null>(null);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), frameNoticeMs);
    return () => clearTimeout(timer);
  }, [notice]);
  const openedLink = useRef<string | null>(null);
  const linkedFrameId = frameLinks?.opened ?? null;
  useLayoutEffect(() => {
    if (!linkedFrameId || openedLink.current === linkedFrameId || viewport.width <= 0 || viewport.height <= 0) return;
    openedLink.current = linkedFrameId;
    const frame = content.frames.find((item) => item.id === linkedFrameId);
    if (!frame) {
      setNotice("missing");
      return;
    }
    if (!shownIds.has(frame.id)) setDeviceChoice(null);
    setSelectedId(frame.id);
    setFitted(fitView(frame, viewport, 56, 2));
  }, [linkedFrameId, content.frames, shownIds, viewport]);
  const copyFrameLink = (frame: DesignFrame) => {
    if (!frameLinks) return;
    navigator.clipboard.writeText(frameLinks.urlOf(frame.id)).then(
      () => setNotice("copied"),
      () => setNotice("copyFailed"),
    );
  };

  useEffect(() => {
    onFocusTarget?.(selected?.id ?? null);
  }, [onFocusTarget, selected?.id]);

  const reportSelected = useSelectedFrameReport();
  useEffect(() => {
    reportSelected?.(selected?.id ?? null);
  }, [reportSelected, selected?.id]);

  const writingFocus = writing ? (writing.focus ?? content.frames.at(-1)?.id ?? null) : null;
  const writingFrame = content.frames.find((frame) => frame.id === writingFocus) ?? null;
  const followed = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!writingFrame || viewport.width <= 0 || viewport.height <= 0) return;
    const key = `${writingFrame.id}:${content.frames.length}`;
    if (followed.current === key) return;
    followed.current = key;
    const visible = visibleWorld(viewRef.current, viewport);
    const inside =
      writingFrame.x >= visible.x &&
      writingFrame.y >= visible.y &&
      writingFrame.x + writingFrame.width <= visible.x + visible.width &&
      writingFrame.y + writingFrame.height <= visible.y + visible.height;
    if (inside) return;
    const all = fitView(designBounds(content.frames), viewport);
    setFitted(all.zoom >= followMinZoom ? all : fitView(writingFrame, viewport));
  }, [writingFrame, content.frames, viewport]);

  const setView = useCallback((next: CanvasView) => setFitted(next), []);

  const reportFrames = frameComments?.onFrames;
  const frameNames = useMemo(
    () =>
      new Map(
        content.frames.map(
          (frame) => [frame.id, `${designFrameNumber({ frames: content.frames }, frame)} ${frame.name}`] as const,
        ),
      ),
    [content.frames],
  );
  useEffect(() => {
    reportFrames?.(frameNames);
  }, [reportFrames, frameNames]);

  const focusedPin = frameComments?.pins.find((pin) => pin.commentId === frameComments.focused) ?? null;
  const centeredPin = useRef<string | null>(null);
  useEffect(() => {
    if (!focusedPin) {
      centeredPin.current = null;
      return;
    }
    if (centeredPin.current === focusedPin.commentId || viewport.width <= 0 || viewport.height <= 0) return;
    const frame = content.frames.find((item) => item.id === focusedPin.anchor.frame);
    if (!frame) return;
    centeredPin.current = focusedPin.commentId;
    const spot = worldOfSpot(frame, focusedPin.anchor.point);
    const visible = visibleWorld(viewRef.current, viewport);
    const inside =
      spot.x >= visible.x &&
      spot.y >= visible.y &&
      spot.x <= visible.x + visible.width &&
      spot.y <= visible.y + visible.height;
    if (!inside) setView(centerOn(viewRef.current, viewport, spot));
  }, [focusedPin, content.frames, viewport, setView]);

  const shownElement = useRef<string | null>(null);
  useEffect(() => {
    if (!selected || !element) {
      shownElement.current = null;
      return;
    }
    const key = `${selected.id}:${element.path}`;
    if (shownElement.current === key || viewport.width <= 0 || viewport.height <= 0) return;
    const box = {
      x: selected.x + element.rect.x,
      y: selected.y + element.rect.y,
      w: element.rect.w,
      h: element.rect.h,
    };
    const visible = visibleWorld(viewRef.current, viewport);
    const inside =
      box.x >= visible.x &&
      box.y >= visible.y &&
      box.x + box.w <= visible.x + visible.width &&
      box.y + box.h <= visible.y + visible.height;
    if (inside) return;
    shownElement.current = key;
    setView(centerOn(viewRef.current, viewport, { x: box.x + box.w / 2, y: box.y + box.h / 2 }));
  }, [selected, element, viewport, setView]);

  const startCommenting = () => {
    setSelectedId(null);
    setTool("comment");
  };

  const commentAt = (frame: DesignFrame, client: CanvasPoint) => {
    const box = canvas.node?.getBoundingClientRect();
    if (!box || !frameComments) return;
    const spot = spotOnFrame(frame, toWorld(viewRef.current, { x: client.x - box.left, y: client.y - box.top }));
    if (!spot) return;
    const hovered = hoveredPiece.current;
    const element = elementAtSpot(frame, spot, hovered);
    setCommentTarget(element && hovered ? hovered : null);
    frameComments.onComment({ frame: frame.id, point: spot, ...(element ? { element } : {}) }, true);
  };

  const fitAll = useCallback(() => {
    if (viewport.width > 0 && shownFrames.length > 0) setView(fitView(designBounds(shownFrames), viewport));
  }, [shownFrames, viewport, setView]);

  const pickDevice = (device: DesignDevice | null) => {
    setDeviceChoice(device);
    const next = framesOnDevice(content.frames, device);
    if (viewport.width > 0 && next.length > 0) setView(fitView(designBounds(next), viewport));
  };

  const fitFrame = useCallback(
    (frame: DesignFrame) => {
      if (viewport.width > 0) setView(fitView(frame, viewport, 56, 2));
    },
    [viewport, setView],
  );

  const versionFrame = useVersionFrame();
  const oldFrameId = versionFrame?.old ? versionFrame.frameId : null;
  const shownVersionFrame = useRef<string | null>(null);
  useEffect(() => {
    if (!versionFrame) {
      shownVersionFrame.current = null;
      return;
    }
    const key = `${versionFrame.version}:${versionFrame.frameId}`;
    if (shownVersionFrame.current === key || viewport.width <= 0) return;
    const frame = content.frames.find((item) => item.id === versionFrame.frameId);
    if (!frame) return;
    shownVersionFrame.current = key;
    if (!shownIds.has(frame.id)) setDeviceChoice(null);
    fitFrame(frame);
  }, [versionFrame, content.frames, viewport.width, shownIds, fitFrame]);

  const zoomBy = useCallback(
    (direction: 1 | -1) => {
      const current = viewRef.current;
      setView(zoomAt(current, zoomStep(current.zoom, direction), { x: viewport.width / 2, y: viewport.height / 2 }));
    },
    [viewport, setView],
  );

  const wheel = useCallback(
    (input: { deltaX: number; deltaY: number; zoom: boolean; pinch: boolean; shift: boolean; point: CanvasPoint }) => {
      const current = viewRef.current;
      if (input.zoom) {
        setView(zoomAt(current, current.zoom * wheelZoomFactor(input.deltaY, input.pinch), input.point));
        return;
      }
      const dx = input.shift && input.deltaX === 0 ? input.deltaY : input.deltaX;
      const dy = input.shift && input.deltaX === 0 ? 0 : input.deltaY;
      setView({ ...current, x: current.x - dx, y: current.y - dy });
    },
    [setView],
  );

  useEffect(() => {
    const node = canvas.node;
    if (!node) return;
    const listen = (event: WheelEvent) => {
      if (insideCard(event.target) && !event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const box = node.getBoundingClientRect();
      wheel({
        deltaX: event.deltaX,
        deltaY: event.deltaY,
        zoom: event.ctrlKey || event.metaKey,
        pinch: event.ctrlKey && !event.metaKey,
        shift: event.shiftKey,
        point: { x: event.clientX - box.left, y: event.clientY - box.top },
      });
    };
    node.addEventListener("wheel", listen, { passive: false });
    return () => node.removeEventListener("wheel", listen);
  }, [canvas.node, wheel]);

  const ask = (label: string, targets: string[]) => onAskPolen?.({ artifactId, version, targets, label });
  const askFrame = (frame: DesignFrame) => ask(t("design.askLabel.frame", { name: frame.name }), [frame.id]);

  const add = (device: DesignDevice, size?: { width: number; height: number }) => {
    if (readOnly) return;
    const room = frameRoom(content);
    if (room !== "fits") {
      setRefused({ name: t("design.frameName", { index: content.frames.length + 1 }), reason: room });
      return;
    }
    const id = newDesignFrameId();
    const next = addFrame(
      content,
      { device, size, name: t("design.frameName", { index: content.frames.length + 1 }) },
      id,
    );
    history.apply(next);
    setSelectedId(id);
    const added = next.frames.find((frame) => frame.id === id);
    if (added) {
      const visible = visibleWorld(viewRef.current, viewport);
      const inside =
        added.x >= visible.x &&
        added.y >= visible.y &&
        added.x + added.width <= visible.x + visible.width &&
        added.y + added.height <= visible.y + visible.height;
      if (!inside) fitFrame(added);
    }
  };

  const duplicate = (frame: DesignFrame) => {
    if (readOnly) return;
    const room = frameRoom(content, frame);
    if (room !== "fits") {
      setRefused({ name: t("design.copyName", { name: frame.name }), reason: room });
      return;
    }
    const id = newDesignFrameId();
    history.apply(duplicateFrame(content, frame.id, id, t("design.copyName", { name: frame.name })));
    setSelectedId(id);
  };

  const remove = (frame: DesignFrame) => {
    if (readOnly || content.frames.length <= 1) return;
    history.apply(deleteFrame(content, frame.id));
    setSelectedId(null);
  };

  const clearElement = () => {
    frameHandle.current?.clear();
    setPicked(null);
  };

  const openComponentPreview = (id: string) => {
    clearElement();
    setOpenComponentId((current) => (current === id ? null : id));
  };

  const handleKey = (key: string, shift: boolean, meta: boolean): boolean => {
    const lower = key.toLowerCase();
    if (meta && lower === "k") {
      setGoToOpen(true);
      return true;
    }
    if (element && !meta) {
      if (key === "Escape") {
        clearElement();
        return true;
      }
      if (key === "Enter" && element.text && !readOnly) {
        frameHandle.current?.edit(element.path);
        return true;
      }
      if (key === "Delete" || key === "Backspace" || key.startsWith("Arrow")) return true;
    }
    if (meta && lower === "z" && !readOnly) {
      if (shift) history.redo();
      else history.undo();
      return true;
    }
    if (meta && lower === "d" && selected) {
      duplicate(selected);
      return true;
    }
    if (meta) return false;
    if ((key === "Delete" || key === "Backspace") && selected) {
      remove(selected);
      return true;
    }
    if (key === "Escape" && (commenting || openCard)) {
      leaveComment();
      return true;
    }
    if (key === "Escape" && selected) {
      setSelectedId(null);
      return true;
    }
    if (key === "!" || (shift && key === "1")) {
      fitAll();
      return true;
    }
    if ((key === "@" || (shift && key === "2")) && selected) {
      fitFrame(selected);
      return true;
    }
    if (key === "+" || key === "=") {
      zoomBy(1);
      return true;
    }
    if (key === "-" || key === "_") {
      zoomBy(-1);
      return true;
    }
    if (lower === "h") {
      setTool("hand");
      return true;
    }
    if (lower === "v") {
      setTool("select");
      return true;
    }
    if (lower === "c" && canFrameComment) {
      startCommenting();
      return true;
    }
    if (key.startsWith("Arrow") && selected && !readOnly) {
      const step = shift ? nudge.large : nudge.small;
      const dx = key === "ArrowLeft" ? -step : key === "ArrowRight" ? step : 0;
      const dy = key === "ArrowUp" ? -step : key === "ArrowDown" ? step : 0;
      history.apply(moveFrame(content, selected.id, selected.x + dx, selected.y + dy));
      return true;
    }
    return false;
  };

  const onFrameEvent = (frame: DesignFrame) => (event: HtmlDeckFrameEvent) => {
    if (event.type === "polen:deck:wheel") {
      const current = viewRef.current;
      wheel({
        deltaX: event.deltaX,
        deltaY: event.deltaY,
        zoom: event.zoom,
        pinch: event.pinch,
        shift: false,
        point: toScreen(current, { x: frame.x + event.x, y: frame.y + event.y }),
      });
    } else if (event.type === "polen:deck:key") handleKey(event.key, event.shift, event.meta);
    else if (event.type === "polen:deck:probed") {
      if (!commenting) return;
      const rect = event.rect;
      const probed = rect ? { frameId: frame.id, rect, piece: event.piece } : null;
      if (probed || hoveredPiece.current?.frameId === frame.id) hoveredPiece.current = probed;
      if (draftPending) return;
      setCommentTarget((current) => {
        if (!rect) return current?.frameId === frame.id ? null : current;
        if (
          current?.frameId === frame.id &&
          current.rect.x === rect.x &&
          current.rect.y === rect.y &&
          current.rect.w === rect.w &&
          current.rect.h === rect.h &&
          current.piece?.path === event.piece?.path
        )
          return current;
        return { frameId: frame.id, rect, piece: event.piece };
      });
    } else if (event.type === "polen:deck:hover") {
      const path = picked?.frameId === frame.id ? picked.event.path : null;
      setPointed(event.rect && path !== null ? { frameId: frame.id, path, rect: event.rect } : null);
    } else if (event.type === "polen:deck:select") {
      setPicked({ frameId: frame.id, event });
      setPointed(null);
      const base = live.content && held?.frameId !== frame.id ? live.snapshot() : null;
      if (base) setHeld({ frameId: frame.id, design: content, base });
    } else if (event.type === "polen:deck:deselect") {
      setPicked(null);
      setPointed(null);
      setHeld(null);
    } else if (event.type === "polen:deck:layers") setLayers({ frameId: frame.id, layers: event.layers });
    else if (event.type === "polen:deck:text") {
      const source = held?.frameId === frame.id ? held.design : content;
      const target = source.frames.find((item) => item.id === frame.id);
      if (readOnly || !target || target.html === event.html) return;
      const next = withFrame(source, frame.id, { html: event.html });
      if (!held || held.frameId !== frame.id) {
        history.apply(next);
        return;
      }
      const written = live.changeFrom(held.base, next);
      if (written) setHeld({ frameId: frame.id, design: next, base: written });
    }
  };

  const askElement = (frame: DesignFrame, picked: SelectedElement) => {
    const name = picked.label.trim() || t(elementKindLabel[elementKind(picked.tag)]);
    ask(t("design.askLabel.element", { frame: frame.name, element: name.slice(0, 80) }), [
      frame.id,
      elementTarget(frame.id, picked),
    ]);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest("textarea, input, select, [contenteditable]")) return;
    if (event.key === " " && !target.closest("button")) {
      setSpaceHeld(true);
      event.preventDefault();
      return;
    }
    if ((event.key === "Enter" || event.key === " ") && target.closest("button")) return;
    if (handleKey(event.key, event.shiftKey, event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  const goTo = (pick: GoToPick) => {
    setGoToOpen(false);
    if (pick.kind === "frame") {
      const frame = content.frames.find((item) => item.id === pick.id);
      if (!frame) return;
      if (!shownIds.has(frame.id)) setDeviceChoice(null);
      setSelectedId(frame.id);
      fitFrame(frame);
    } else {
      const box = sectionBoxes(content, content.frames).find((item) => item.id === pick.id);
      if (!box) return;
      if (!shownFrames.some((frame) => frame.section === pick.id)) setDeviceChoice(null);
      if (viewport.width > 0) setView(fitView(box.bounds, viewport));
    }
    canvas.node?.focus();
  };

  const startPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    pan.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, view: viewRef.current };
    canvas.node?.setPointerCapture(event.pointerId);
  };

  const pointIn = (event: ReactPointerEvent<HTMLElement>): CanvasPoint => {
    const box = canvas.node?.getBoundingClientRect();
    return { x: event.clientX - (box?.left ?? 0), y: event.clientY - (box?.top ?? 0) };
  };

  const startTouch = (event: ReactPointerEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    const frameId = target.closest<HTMLElement>("[data-frame-id]")?.dataset.frameId ?? null;
    const current = touches.current ?? {
      points: new Map<number, CanvasPoint>(),
      start: { view: viewRef.current, points: new Map<number, CanvasPoint>() },
      moved: false,
      frameId,
    };
    current.points.set(event.pointerId, pointIn(event));
    current.start = { view: viewRef.current, points: new Map(current.points) };
    if (current.points.size > 1) current.moved = true;
    touches.current = current;
    canvas.node?.setPointerCapture(event.pointerId);
  };

  const moveTouch = (event: ReactPointerEvent<HTMLDivElement>): boolean => {
    const current = touches.current;
    if (!current || !current.points.has(event.pointerId)) return false;
    current.points.set(event.pointerId, pointIn(event));
    const [first, second] = [...current.points.keys()];
    const a = first === undefined ? undefined : current.points.get(first);
    const startA = first === undefined ? undefined : current.start.points.get(first);
    const b = second === undefined ? undefined : current.points.get(second);
    const startB = second === undefined ? undefined : current.start.points.get(second);
    if (a && b && startA && startB) {
      setView(pinchView(current.start.view, [startA, startB], [a, b]));
      return true;
    }
    if (!a || !startA) return true;
    const dx = a.x - startA.x;
    const dy = a.y - startA.y;
    if (Math.hypot(dx, dy) > tapSlop) current.moved = true;
    if (current.moved) setView({ ...current.start.view, x: current.start.view.x + dx, y: current.start.view.y + dy });
    return true;
  };

  const endTouch = (event: ReactPointerEvent<HTMLDivElement>): boolean => {
    const current = touches.current;
    if (!current || !current.points.has(event.pointerId)) return false;
    current.points.delete(event.pointerId);
    if (current.points.size > 0) {
      current.start = { view: viewRef.current, points: new Map(current.points) };
      return true;
    }
    if (!current.moved && event.type === "pointerup") {
      const frame = commenting ? content.frames.find((item) => item.id === current.frameId) : undefined;
      if (frame) commentAt(frame, { x: event.clientX, y: event.clientY });
      else if (!commenting) setSelectedId(current.frameId);
    }
    touches.current = null;
    return true;
  };

  const onCanvasPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest(controlSelector)) return;
    if (event.pointerType === "touch") {
      startTouch(event);
      return;
    }
    if (event.button === 1 || panning) {
      event.preventDefault();
      startPan(event);
      return;
    }
    if (event.button === 0) setSelectedId(null);
  };

  const onCanvasPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (moveTouch(event)) return;
    const current = pan.current;
    if (!current || current.pointer !== event.pointerId) return;
    setView({
      ...current.view,
      x: current.view.x + event.clientX - current.x,
      y: current.view.y + event.clientY - current.y,
    });
  };

  const endPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (endTouch(event)) return;
    if (pan.current?.pointer === event.pointerId) pan.current = null;
  };

  const onShieldDown = (frame: DesignFrame) => (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || panning || event.pointerType === "touch") return;
    event.stopPropagation();
    if (!commenting) {
      setSelectedId(frame.id);
      return;
    }
    event.preventDefault();
    commentAt(frame, { x: event.clientX, y: event.clientY });
  };

  const onLabelDown = (frame: DesignFrame) => (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0 || panning) return;
    event.stopPropagation();
    setSelectedId(frame.id);
    if (readOnly) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({ id: frame.id, pointer: event.pointerId, x: event.clientX, y: event.clientY, dx: 0, dy: 0, moved: false });
  };

  const onLabelMove = (event: ReactPointerEvent<HTMLElement>) => {
    if (!drag || drag.pointer !== event.pointerId) return;
    const dx = (event.clientX - drag.x) / view.zoom;
    const dy = (event.clientY - drag.y) / view.zoom;
    setDrag({ ...drag, dx, dy, moved: drag.moved || Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 3 });
  };

  const onLabelUp = (event: ReactPointerEvent<HTMLElement>) => {
    if (!drag || drag.pointer !== event.pointerId) return;
    const frame = content.frames.find((item) => item.id === drag.id);
    if (frame && drag.moved) history.apply(moveFrame(content, frame.id, frame.x + drag.dx, frame.y + drag.dy));
    setDrag(null);
  };

  const placed = (frame: DesignFrame): DesignFrame =>
    drag && drag.id === frame.id && drag.moved ? { ...frame, x: frame.x + drag.dx, y: frame.y + drag.dy } : frame;

  const heldFrame = (frame: DesignFrame): DesignFrame => {
    const kept = held?.frameId === frame.id ? held.design.frames.find((item) => item.id === frame.id) : undefined;
    return kept ? { ...frame, html: kept.html } : frame;
  };

  const heldFrameId = held?.frameId ?? null;
  const [stillView, setStillView] = useState(view);
  const moving = stillView !== view;
  useEffect(() => {
    if (!moving) return;
    const timer = setTimeout(() => setStillView(view), frameThumbnailQuietMs);
    return () => clearTimeout(timer);
  }, [moving, view]);
  const pixelRatio = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
  const pictureTierOf = (frame: DesignFrame) => frameThumbnailTier(frame.width * view.zoom, pixelRatio);
  const pictureRequests = useMemo(() => {
    if (!fitted) return [];
    const visible = visibleWorld(view, viewport);
    const center = { x: visible.x + visible.width / 2, y: visible.y + visible.height / 2 };
    const onScreen = (frame: DesignFrame) =>
      frame.x + frame.width >= visible.x &&
      frame.y + frame.height >= visible.y &&
      frame.x <= visible.x + visible.width &&
      frame.y <= visible.y + visible.height;
    return byDistanceTo(shownFrames, center).map((frame) => ({
      frame,
      tier: onScreen(frame) ? frameThumbnailTier(frame.width * view.zoom, pixelRatio) : frameThumbnailTiers[0],
    }));
  }, [shownFrames, view, viewport, fitted, pixelRatio]);
  const thumbnailKeyOf = useFrameThumbnails(content, pictureRequests, fitted);
  const brokenPictures = useBrokenFramePictures(shownFrames, thumbnailKeyOf);
  const wantedKey = [...brokenPictures, ...highlightedFrames].sort().join(" ");
  const hoverFrameId = panning ? null : hoverId;
  const draftFrameId = draftPending?.frame ?? null;
  const mounted = useMemo(() => {
    const pinned = new Set(
      [selectedId, writingFocus, heldFrameId, hoverFrameId, draftFrameId].filter((id): id is string => id !== null),
    );
    if (moving) {
      const kept = new Set(mountedFrames.current);
      for (const id of pinned) kept.add(id);
      return sameFrameIds(kept, mountedFrames.current) ? mountedFrames.current : kept;
    }
    const placedFrames = shownFrames.map((frame) =>
      drag && drag.id === frame.id && drag.moved ? { ...frame, x: frame.x + drag.dx, y: frame.y + drag.dy } : frame,
    );
    const next = mountedFrameIds(placedFrames, view, fitted ? viewport : noViewport, {
      pinned,
      wanted: new Set(wantedKey ? wantedKey.split(" ") : []),
      previous: mountedFrames.current,
      pixelRatio,
      pictureWidth: (frame) => frameThumbnailSize(frame, frameThumbnailLargestTier).width,
    });
    return sameFrameIds(next, mountedFrames.current) ? mountedFrames.current : next;
  }, [
    moving,
    shownFrames,
    drag,
    view,
    viewport,
    fitted,
    pixelRatio,
    selectedId,
    writingFocus,
    heldFrameId,
    hoverFrameId,
    draftFrameId,
    wantedKey,
  ]);
  useLayoutEffect(() => {
    mountedFrames.current = mounted;
  }, [mounted]);
  const coveredLabels = useMemo(() => {
    const covered = framesWithCoveredLabels(shownFrames, view.zoom);
    if (sectionTitleReplacesNames(view.zoom)) {
      for (const frame of shownFrames) if (frame.section) covered.add(frame.id);
    }
    return covered;
  }, [shownFrames, view.zoom]);

  const sections = sectionBoxes(content, shownFrames.map(placed));
  const groups = frameGroups({ ...content, frames: shownFrames });
  const flow = useMemo(() => (flowOn ? flowLinks(shownFrames) : []), [flowOn, shownFrames]);
  const grouped = groups.some((group) => group.section !== null);

  const zoomLabel = `${Math.round(view.zoom * 100)}%`;
  const world = {
    transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`,
    "--canvas-unzoom": 1 / view.zoom,
  } as CSSProperties;

  const grid = canvasGrid(view);
  const dots = {
    backgroundSize: `${grid.step}px ${grid.step}px`,
    backgroundPosition: `${grid.x}px ${grid.y}px`,
  };

  const player = playing ? (
    <PrototypePlayer
      design={content}
      assets={assets}
      startId={playing}
      choices={prototypes}
      choice={prototype}
      onChoose={(choice) => setChosenPrototype(choice.id)}
      picture={(frame) => (
        <FramePicture frame={frame} thumbnailKey={thumbnailKeyOf(frame)} tier={frameThumbnailLargestTier} />
      )}
      onExit={() => {
        setPlaying(null);
        canvas.node?.focus();
      }}
    />
  ) : null;

  if (phone) {
    return (
      <div className="design-editor" role="region" aria-label={title}>
        <DesignPhoneView
          design={content}
          assets={assets}
          comments={frameComments}
          writing={Boolean(writing)}
          onPlay={(frameId) => {
            const flow = flowOfFrame(prototypes, frameId);
            if (flow) setChosenPrototype(flow.id);
            setPlaying(flow || prototypes.length < 2 ? frameId : prototypeFrame);
          }}
        />
        {player}
      </div>
    );
  }

  return (
    <div
      className="design-editor"
      role="region"
      aria-label={title}
      onKeyDown={onKeyDown}
      onKeyUp={(event) => event.key === " " && setSpaceHeld(false)}
    >
      {panelOpen ? (
        <nav className="design-panel" aria-label={t("design.panel")}>
          <div className="design-panel-tabs" role="tablist">
            {panelTabs.map((tab) => (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={panelTab === tab}
                className={`design-inspect-tab${panelTab === tab ? " on" : ""}`}
                onClick={() => setPanelTab(tab)}
              >
                {t(`design.panelTab.${tab}`)}
              </button>
            ))}
          </div>
          {panelTab === "frames" ? (
            <>
              <button type="button" className="design-go-to-open" onClick={() => setGoToOpen(true)}>
                <SearchIcon size={14} aria-hidden="true" />
                {t("design.goTo")}
                <kbd>{shortcutText("Mod+K")}</kbd>
              </button>
              <div className="design-frame-count">
                <span>{t("design.frameCount", { count: content.frames.length, max: designLimits.frames })}</span>
                <HelpTip label={t("design.frameCountHelp")}>
                  {t("design.frameCountRule", { max: designLimits.frames })}
                </HelpTip>
              </div>
              {groups.map((group) => (
                <div key={group.section?.id ?? "loose"} className="design-frame-group">
                  {grouped ? (
                    <div className="design-section-row">
                      <span className="design-section-row-name">{group.section?.name ?? t("design.looseFrames")}</span>
                      <span className="design-panel-count">{group.frames.length}</span>
                    </div>
                  ) : null}
                  <ul className="design-frame-list">
                    {group.frames.map((frame) => (
                      <li key={frame.id}>
                        <button
                          className={`design-frame-row${frame.id === selectedId ? " on" : ""}`}
                          aria-current={frame.id === selectedId ? "true" : undefined}
                          onClick={() => {
                            setSelectedId(frame.id);
                            fitFrame(frame);
                          }}
                        >
                          <span className="design-frame-row-number">{designFrameNumber(content, frame)}</span>
                          <DeviceIcon device={frame.device} size={15} />
                          <span className="design-frame-row-name">{frame.name}</span>
                          {content.start === frame.id ? (
                            <FlagIcon size={12} weight="fill" className="accent" aria-label={t("design.startsHere")} />
                          ) : null}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </>
          ) : null}
          {panelTab === "layers" ? (
            selected ? (
              <LayerList
                frame={selected}
                layers={frameLayers}
                selectedPath={element?.path ?? null}
                onPick={(path) => frameHandle.current?.pick(path)}
              />
            ) : (
              <p className="design-layers-empty">{t("design.layersPickFrame")}</p>
            )
          ) : null}
          {panelTab === "components" ? (
            <ComponentsTab
              rows={components}
              css={content.css}
              openId={openComponent?.component.id ?? null}
              onOpen={openComponentPreview}
            />
          ) : null}
        </nav>
      ) : null}
      <div
        ref={canvas.ref}
        className={`design-canvas${moving ? " moving" : ""}${panning ? " panning" : ""}${commenting ? " commenting" : ""}${fitted ? "" : " fitting"}`}
        style={dots}
        tabIndex={0}
        aria-label={t("design.canvas")}
        onPointerDown={onCanvasPointerDown}
        onPointerMove={onCanvasPointerMove}
        onPointerUp={endPan}
        onPointerCancel={endPan}
      >
        <div className="design-world" style={world}>
          {sections.map((section) => (
            <div
              key={section.id}
              className="design-section"
              style={{
                left: section.bounds.x,
                top: section.bounds.y,
                width: section.bounds.width,
                height: section.bounds.height,
              }}
            />
          ))}
          {content.frames.map((original, position) => {
            if (!shownIds.has(original.id)) return null;
            const frame = placed(original);
            return (
              <div
                key={position}
                className={`design-frame${frame.id === selectedId ? " on" : ""}${frame.id === writingFocus ? " writing" : ""}${highlightedFrames.has(frame.id) ? " uses-component" : ""}${versionMark(oldFrameId, frame.id)}`}
                data-frame-id={frame.id}
                style={{ left: frame.x, top: frame.y, width: frame.width, height: frame.height }}
                title={
                  frameLabelMode(frame.width * view.zoom, frame.id === selectedId, coveredLabels.has(frame.id)) ===
                  "hidden"
                    ? `${frame.name} · ${t(`design.device.${frame.device}`)}`
                    : undefined
                }
                onPointerEnter={panning ? undefined : () => enterFrame(frame.id)}
                onPointerLeave={() => leaveFrame(frame.id)}
              >
                <FramePlaceholder
                  frame={original}
                  thumbnailKey={thumbnailKeyOf(original)}
                  tier={pictureTierOf(original)}
                  onPointerDown={onShieldDown(frame)}
                />
                {mounted.has(frame.id) ? (
                  <FrameCanvas
                    frame={heldFrame(frame)}
                    css={frameCss}
                    assets={assets}
                    assetsReady={assetsReady}
                    shielded={!(frame.id === selectedId && interactive)}
                    handle={frame.id === selectedId ? frameHandle : undefined}
                    probing={commenting}
                    onShieldDown={onShieldDown(frame)}
                    onProbeLeave={() => leaveCommentTarget(frame.id)}
                    onEvent={onFrameEvent(frame)}
                  />
                ) : null}
              </div>
            );
          })}
        </div>
        <div className="design-overlay">
          {sections.map((section) => {
            const at = toScreen(view, { x: section.bounds.x, y: section.bounds.y });
            return (
              <span
                key={section.id}
                className="design-section-title"
                style={{ left: at.x, top: at.y - 26, maxWidth: Math.max(120, section.bounds.width * view.zoom) }}
                aria-label={t("design.sectionLabel", { name: section.name, count: section.count })}
              >
                <b>{section.name}</b>
                <span className="design-section-count">{section.count}</span>
              </span>
            );
          })}
          {content.frames.map((original) => {
            if (!shownIds.has(original.id)) return null;
            const frame = placed(original);
            const at = toScreen(view, { x: frame.x, y: frame.y });
            const width = frame.width * view.zoom;
            const height = frame.height * view.zoom;
            const isSelected = frame.id === selectedId;
            const labelMode = frameLabelMode(width, isSelected, coveredLabels.has(frame.id));
            return (
              <div key={frame.id}>
                {labelMode === "hidden" ? null : (
                  <ThumbPeople
                    people={live.people.filter((person) => person.slideId === frame.id)}
                    className="design-frame-people"
                    style={{ left: at.x + width, top: at.y - 24 }}
                  />
                )}
                {labelMode === "hidden" ? null : (
                  <span
                    className={`design-frame-label${isSelected ? " on" : ""}${versionMark(oldFrameId, frame.id)}`}
                    style={{
                      left: at.x,
                      top: at.y - 20,
                      maxWidth: labelWidth(width, isSelected, frame.id === oldFrameId),
                    }}
                    title={isSelected && !readOnly ? t("design.renameHint") : undefined}
                    onDoubleClick={readOnly ? undefined : () => setRenaming(frame.id)}
                    onPointerDown={onLabelDown(original)}
                    onPointerMove={onLabelMove}
                    onPointerUp={onLabelUp}
                    onPointerCancel={onLabelUp}
                  >
                    {renaming === frame.id && !readOnly ? (
                      <FrameRename
                        frame={original}
                        onDone={(name) => {
                          if (name !== null) history.apply(renameFrame(content, original.id, name));
                          setRenaming(null);
                        }}
                      />
                    ) : (
                      <b>
                        <span className="design-frame-number">{designFrameNumber(content, original)}</span>
                        {frame.name}
                      </b>
                    )}
                    {labelMode === "full" ? (
                      <span className="design-frame-size">
                        {isSelected
                          ? `${t(`design.device.${frame.device}`)} · ${frameSizeLabel(frame)}`
                          : t(`design.device.${frame.device}`)}
                      </span>
                    ) : null}
                  </span>
                )}
                {frame.id === oldFrameId && versionFrame ? (
                  <span className="design-frame-version" style={{ left: at.x + width, top: at.y - 22 }}>
                    {t("design.versionFlag", { number: number(versionFrame.version) })}
                  </span>
                ) : null}
                {isSelected && !element ? (
                  <div
                    className="design-frame-bar"
                    role="toolbar"
                    aria-label={frame.name}
                    style={{
                      left: at.x + width / 2,
                      top: Math.max(8, Math.min(at.y + height + 10, viewport.height - 104)),
                    }}
                  >
                    {readOnly ? null : (
                      <>
                        <button
                          className={`design-bar-button${content.start === frame.id ? " on" : ""}`}
                          aria-pressed={content.start === frame.id}
                          title={t("design.startHere")}
                          aria-label={t("design.startHere")}
                          onClick={() => history.apply(setStart(content, frame.id))}
                        >
                          <FlagIcon size={14} weight={content.start === frame.id ? "fill" : "regular"} />
                        </button>
                        <button
                          className="design-bar-button"
                          title={t("design.duplicate")}
                          aria-label={t("design.duplicate")}
                          onClick={() => duplicate(original)}
                        >
                          <CopyIcon size={14} />
                        </button>
                        <button
                          className="design-bar-button"
                          title={t("design.delete")}
                          aria-label={t("design.delete")}
                          disabled={content.frames.length <= 1}
                          onClick={() => remove(original)}
                        >
                          <TrashIcon size={14} />
                        </button>
                        <span className="design-tool-sep" />
                      </>
                    )}
                    {frameLinks ? (
                      <button
                        className="design-bar-button"
                        title={t("design.copyFrameLink")}
                        aria-label={t("design.copyFrameLink")}
                        onClick={() => copyFrameLink(original)}
                      >
                        <LinkSimpleIcon size={14} />
                      </button>
                    ) : null}
                    <FrameExportMenu design={content} frame={original} title={title} />
                    {onAskPolen ? (
                      <button className="design-bar-button ask" onClick={() => askFrame(original)}>
                        <SparkleIcon size={14} />
                        {t("design.askFrame")}
                      </button>
                    ) : null}
                  </div>
                ) : null}
                {isSelected ? (
                  <span className="design-frame-outline" style={{ left: at.x, top: at.y, width, height }} />
                ) : null}
                {frameIsEmpty(frame) && width >= 40 && height >= 40 ? (
                  <div className="design-frame-empty" style={{ left: at.x, top: at.y, width, height }}>
                    {width >= emptyLabelWidth ? <span>{t("design.emptyFrame")}</span> : null}
                    <button
                      className="btn sm"
                      aria-label={t("design.askDraw")}
                      title={t("design.askDraw")}
                      onClick={() => askFrame(original)}
                    >
                      <SparkleIcon size={14} />
                      {width >= emptyLabelWidth ? t("design.askDraw") : null}
                    </button>
                  </div>
                ) : null}
              </div>
            );
          })}
          {shownCommentTarget
            ? (() => {
                const frame = shownFrames.find((item) => item.id === shownCommentTarget.frameId);
                if (!frame) return null;
                const box = elementOnScreen(view, placed(frame), shownCommentTarget.rect);
                return (
                  <span
                    className={`design-comment-target${draftPending ? " held" : ""}`}
                    aria-hidden="true"
                    style={{ left: box.x, top: box.y, width: box.width, height: box.height }}
                  />
                );
              })()
            : null}
          {frameComments
            ? frameComments.pins.map((pin) => {
                const frame = content.frames.find((item) => item.id === pin.anchor.frame);
                if (!frame) return null;
                const at = toScreen(view, worldOfSpot(placed(frame), pin.anchor.point));
                const on = pin.commentId === frameComments.focused;
                return (
                  <button
                    key={pin.commentId}
                    type="button"
                    className={`design-comment-pin${on ? " on" : ""}${pin.dimmed && !on ? " dimmed" : ""}`}
                    style={{ left: at.x, top: at.y }}
                    aria-label={t("drive.comments.pinBy", { number: number(pin.pin), name: pin.author.name })}
                    aria-pressed={on}
                    onClick={() => frameComments.onFocus(pin.commentId)}
                  >
                    <PinFace author={pin.author} />
                  </button>
                );
              })
            : null}
          {frameComments?.card && focusedPin
            ? (() => {
                const frame = content.frames.find((item) => item.id === focusedPin.anchor.frame);
                if (!frame) return null;
                return (
                  <PinCard
                    key={focusedPin.commentId}
                    pin={toScreen(view, worldOfSpot(placed(frame), focusedPin.anchor.point))}
                    viewport={viewport}
                  >
                    {frameComments.card}
                  </PinCard>
                );
              })()
            : null}
          {notesOn && frameComments?.notes && frameComments.note
            ? [...notesByFrame(frameComments.notes)].map(([frameId, notes]) => {
                const frame = shownFrames.find((item) => item.id === frameId);
                const renderNote = frameComments.note;
                if (!frame || !renderNote) return null;
                const box = frameOnScreen(view, placed(frame));
                const left = box.x + box.width + noteGap;
                return (
                  <FrameNotes
                    key={frameId}
                    left={left}
                    top={box.y}
                    spots={notes.map((note) => ({
                      commentId: note.commentId,
                      at: toScreen(view, worldOfSpot(placed(frame), note.anchor.point)),
                    }))}
                    render={renderNote}
                  />
                );
              })
            : null}
          {frameComments?.pending
            ? (() => {
                const frame = content.frames.find((item) => item.id === frameComments.pending?.frame);
                if (!frame) return null;
                const at = toScreen(view, worldOfSpot(placed(frame), frameComments.pending.point));
                return (
                  <>
                    <span className="design-comment-pin pending" aria-hidden="true" style={{ left: at.x, top: at.y }}>
                      {frameComments.me ? (
                        <PinFace author={frameComments.me} />
                      ) : (
                        <ChatTeardropIcon size={12} weight="bold" />
                      )}
                    </span>
                    {frameComments.draft ? (
                      <PinCard
                        key={`${frame.id}:${frameComments.pending.point.x}:${frameComments.pending.point.y}`}
                        pin={at}
                        viewport={viewport}
                      >
                        {frameComments.draft(designFrameNumber({ frames: content.frames }, frame))}
                      </PinCard>
                    ) : null}
                  </>
                );
              })()
            : null}
        </div>
        {writingFrame
          ? (() => {
              const rect = frameOnScreen(view, writingFrame);
              return (
                <span
                  className="design-writing-cursor"
                  aria-hidden="true"
                  style={{
                    left: rect.x + rect.width * 0.62,
                    top: rect.y + Math.min(rect.height * 0.55, rect.height - 24),
                  }}
                >
                  <svg width="16" height="18" viewBox="0 0 16 18">
                    <path d="M1 1 L14 9 L8 10.5 L5 17 Z" />
                  </svg>
                  <span className="design-writing-cursor-label">{t("app.name")}</span>
                </span>
              );
            })()
          : null}
        {flow.length > 0 ? (
          <svg className="design-link-arrow design-flow" aria-hidden="true">
            {flow.map((link) => {
              const from = shownFrames.find((frame) => frame.id === link.from);
              const to = shownFrames.find((frame) => frame.id === link.to);
              if (!from || !to) return null;
              return (
                <path
                  key={`${link.from}>${link.to}`}
                  d={linkPath(frameOnScreen(view, placed(from)), frameOnScreen(view, placed(to)))}
                />
              );
            })}
          </svg>
        ) : null}
        {selected && element
          ? (() => {
              const frame = placed(selected);
              const rect = elementOnScreen(view, frame, element.rect);
              const target = linkTarget(content, element.link);
              return (
                <>
                  {target ? (
                    <svg className="design-link-arrow" aria-hidden="true">
                      <path d={linkPath(rect, frameOnScreen(view, placed(target)))} />
                    </svg>
                  ) : null}
                  {pointed && pointed.frameId === selected.id && pointed.path === element.path ? (
                    <svg className="design-distance" aria-hidden="true">
                      {pieceDistances(element.rect, pointed.rect).map((item) => {
                        const start = toScreen(view, { x: frame.x + item.x1, y: frame.y + item.y1 });
                        const end = toScreen(view, { x: frame.x + item.x2, y: frame.y + item.y2 });
                        return (
                          <g key={`${item.x1}:${item.y1}:${item.x2}:${item.y2}`}>
                            <line x1={start.x} y1={start.y} x2={end.x} y2={end.y} />
                            <text
                              className={start.x === end.x ? "design-distance-beside" : "design-distance-above"}
                              x={start.x === end.x ? start.x + 6 : (start.x + end.x) / 2}
                              y={start.x === end.x ? (start.y + end.y) / 2 : start.y - 8}
                            >
                              {item.value}
                            </text>
                          </g>
                        );
                      })}
                      {(() => {
                        const box = elementOnScreen(view, frame, pointed.rect);
                        return <rect x={box.x} y={box.y} width={box.width} height={box.height} />;
                      })()}
                    </svg>
                  ) : null}
                  <span className="design-element-size" style={elementSizePlace(rect, viewport)} aria-hidden="true">
                    {sizeText(element.rect)}
                  </span>
                  <ElementToolbar
                    element={element}
                    frame={selected}
                    frames={content.frames}
                    readOnly={readOnly}
                    anchor={rect}
                    viewport={viewport}
                    onEditText={() => frameHandle.current?.edit(element.path)}
                    onLink={(link) => frameHandle.current?.link(element.path, link)}
                    onAsk={onAskPolen ? () => askElement(selected, element) : undefined}
                  />
                </>
              );
            })()
          : null}
        {writing ? null : (
          <div className="design-play-bar">
            <PrototypeSelect
              choices={prototypes}
              value={prototype}
              onChoose={(choice) => setChosenPrototype(choice.id)}
            />
            <button
              className="design-play"
              title={t("design.playHelp", {
                name:
                  prototype?.kind === "page"
                    ? prototype.name
                    : (content.frames.find((frame) => frame.id === prototypeFrame)?.name ?? ""),
              })}
              onClick={() => {
                clearElement();
                setPlaying(prototypeFrame);
              }}
            >
              <PlayIcon size={15} weight="fill" />
              {t("design.play")}
            </button>
          </div>
        )}
        <div className="design-tools" role="toolbar" aria-label={t("design.tools")}>
          <button
            className={`design-tool${tool === "select" ? " on" : ""}`}
            aria-pressed={tool === "select"}
            title={t("design.select")}
            aria-label={t("design.select")}
            onClick={() => setTool("select")}
          >
            <CursorIcon size={17} />
          </button>
          <button
            className={`design-tool${tool === "hand" ? " on" : ""}`}
            aria-pressed={tool === "hand"}
            title={t("design.hand")}
            aria-label={t("design.hand")}
            onClick={() => setTool("hand")}
          >
            <HandIcon size={17} />
          </button>
          {canFrameComment ? (
            <button
              className={`design-tool${commenting ? " on" : ""}`}
              aria-pressed={commenting}
              title={t("design.comment")}
              aria-label={t("design.comment")}
              onClick={startCommenting}
            >
              <ChatTeardropIcon size={17} />
            </button>
          ) : null}
          <span className="design-tool-sep" />
          <AddFrameMenu disabled={readOnly} onAdd={add} />
          <button
            className={`design-tool${panelOpen ? " on" : ""}`}
            aria-pressed={panelOpen}
            title={t("design.panel")}
            onClick={() => setPanelOpen((value) => !value)}
          >
            <SidebarSimpleIcon size={17} />
            <span className="label-wide">{t("design.panel")}</span>
          </button>
          <button
            className={`design-tool${flowOn ? " on" : ""}`}
            aria-pressed={flowOn}
            title={t("design.flowHelp")}
            onClick={() => setFlowOn((value) => !value)}
          >
            <FlowArrowIcon size={17} />
            <span className="label-wide">{t("design.flow")}</span>
          </button>
          {frameComments?.notes && frameComments.notes.length > 0 ? (
            <button
              className={`design-tool${notesOn ? " on" : ""}`}
              aria-pressed={notesOn}
              title={t("design.notesHelp")}
              onClick={() => setNotesOn((value) => !value)}
            >
              <NoteIcon size={17} />
              <span className="label-wide">{t("design.notes")}</span>
            </button>
          ) : null}
          {devices.length > 1 ? (
            <DeviceFilterMenu counts={devices} total={content.frames.length} value={deviceFilter} onPick={pickDevice} />
          ) : null}
          <span className="design-tool-sep" />
          <button
            className="design-tool"
            title={t("design.zoomOut")}
            aria-label={t("design.zoomOut")}
            onClick={() => zoomBy(-1)}
          >
            <MinusIcon size={17} />
          </button>
          <button className="design-tool design-zoom" title={t("design.fitAll")} onClick={fitAll}>
            {zoomLabel}
          </button>
          <button
            className="design-tool"
            title={t("design.zoomIn")}
            aria-label={t("design.zoomIn")}
            onClick={() => zoomBy(1)}
          >
            <PlusIcon size={17} />
          </button>
        </div>
        {viewport.width >= minimapMinWidth ? (
          <Minimap
            frames={shownFrames}
            view={view}
            viewport={viewport}
            selected={selectedId}
            onMove={(point) => setView(centerOn(viewRef.current, viewport, point))}
          />
        ) : null}
      </div>
      {selected && element ? (
        <InspectPanel
          frame={selected}
          element={element}
          layers={frameLayers}
          components={content.components ?? []}
          onPick={(path) => frameHandle.current?.pick(path)}
          onOpenComponent={(id) => {
            clearElement();
            setOpenComponentId(id);
          }}
          onClose={clearElement}
        />
      ) : openComponent ? (
        <ComponentPreview
          row={openComponent}
          frames={content.frames}
          css={content.css}
          onClose={() => setOpenComponentId(null)}
        />
      ) : null}
      {refused ? (
        <DesignFullNotice
          frameName={refused.name}
          reason={refused.reason}
          split={onAskPolen ? splitRequest(content, selected) : null}
          onAsk={(split) => {
            ask(split.label, split.targets);
            setRefused(null);
          }}
          onClose={() => setRefused(null)}
        />
      ) : null}
      {notice ? (
        <div className={`design-notice${notice === "copied" ? "" : " warn"}`} role="status">
          {notice === "copied" ? <CheckIcon size={14} aria-hidden="true" /> : null}
          {t(frameNoticeText[notice])}
        </div>
      ) : null}
      {goToOpen ? (
        <GoToPalette
          design={content}
          onPick={goTo}
          onClose={() => {
            setGoToOpen(false);
            canvas.node?.focus();
          }}
        />
      ) : null}
      {player}
    </div>
  );
}
