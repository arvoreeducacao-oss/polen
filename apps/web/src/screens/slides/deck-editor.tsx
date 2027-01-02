import {
  ArrowArcLeftIcon,
  ArrowArcRightIcon,
  MinusIcon,
  PlayIcon,
  PlusIcon,
  SparkleIcon,
  TableIcon,
  ChartBarIcon,
  WarningCircleIcon,
  XIcon,
} from "@phosphor-icons/react";
import { PictureIcon } from "../../components/icons.tsx";
import {
  DeckError,
  alignDeckFrames,
  applyDeckOps,
  deckLayoutItemCount,
  deckLimits,
  deckSlideTitle,
  distributeDeckFrames,
  sameSizeDeckFrames,
  type Deck,
  type DeckAlignEdge,
  type DeckChart,
  type DeckElementInput,
  type DeckElementPatch,
  type DeckImage,
  type DeckOp,
  type DeckShapeType,
  type DeckSlide,
  type DeckTable,
} from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useI18n } from "../../lib/i18n.tsx";
import {
  deckFooterPath,
  framesBounds,
  slideBlueprint,
  slideWidth,
  type Frame,
  type SlideBlock,
  type TextBlock,
} from "./blueprint.ts";
import { ArrangeLayer } from "./editor/arrange-layer.tsx";
import { ChartDataButton } from "./editor/chart-editor.tsx";
import { ElementToolbar, type LayerOrder } from "./editor/element-toolbar.tsx";
import { moveFrame, roundFrame, slideOwners, type SlideOwner } from "./editor/geometry.ts";
import { InsertBar, type InsertKind } from "./editor/insert-bar.tsx";
import { useDeckHistory, type DeckHistory } from "./editor/history.ts";
import { EditableText } from "./editor/inline-text.tsx";
import { LayoutPicker, ThemePicker, TransitionPicker } from "./editor/pickers.tsx";
import { SlideRail, SlideThumb, type RailAction } from "./editor/slide-rail.tsx";
import { SlidePeople } from "./editor/deck-people.tsx";
import type { DeckPerson } from "../work/editable/presentation/deck-presence.ts";
import { DeckPresenter } from "./presenter.tsx";
import { SlideCanvas, useSlideScale } from "./slide-canvas.tsx";
import { SlideStageContext, type SlideListProps } from "./slide-stage.ts";
import { deckTheme } from "./themes.ts";

export type DeckAskRequest = { slideId: string; index: number; intent: "edit" | "split"; targets?: string[] };

export type DeckCommentTarget = { slideId: string; piece: string | null };

export type DeckCommentFocus = DeckCommentTarget & { request: number; initials: string | null };

export type DeckComments = {
  counts: ReadonlyMap<string, number>;
  focus: DeckCommentFocus | null;
  canComment: boolean;
  onTarget: (target: DeckCommentTarget) => void;
};

export type DeckEditorProps = {
  deck: Deck;
  title: string;
  onChange: (deck: Deck) => void;
  mode?: "panel" | "expanded";
  readOnly?: boolean;
  initialSlideId?: string | null;
  showPresent?: boolean;
  actions?: ReactNode;
  onSelectedSlideChange?: (slide: { id: string; index: number }) => void;
  onAsk?: (request: DeckAskRequest) => void;
  onPickImage?: () => Promise<DeckImage | null>;
  history?: DeckHistory<Deck>;
  people?: readonly DeckPerson[];
  onPresence?: (slideId: string, selected: readonly string[]) => void;
  comments?: DeckComments | null;
};

const addItemKeys: Partial<Record<DeckSlide["layout"], MessageKey>> = {
  two_columns: "slides.editor.addColumn",
  three_columns: "slides.editor.addColumn",
  big_numbers: "slides.editor.addNumber",
  timeline: "slides.editor.addStep",
};

function place(block: SlideBlock): CSSProperties {
  return { left: block.frame.x, top: block.frame.y, width: block.frame.w, height: block.frame.h };
}

const shapeFrames: Record<DeckShapeType, Frame> = {
  rect: { x: 520, y: 260, w: 240, h: 200 },
  rounded: { x: 520, y: 260, w: 240, h: 200 },
  ellipse: { x: 540, y: 260, w: 200, h: 200 },
  triangle: { x: 540, y: 260, w: 200, h: 180 },
  arrow: { x: 520, y: 320, w: 240, h: 80 },
  line: { x: 440, y: 356, w: 400, h: 8 },
};

const toolbarHeight = 44;

const nobody: readonly DeckPerson[] = [];

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target.tagName === "INPUT" || target.tagName === "TEXTAREA";
}

function CommentPickLayer({
  owners,
  picked,
  onPick,
}: {
  owners: readonly SlideOwner[];
  picked: string | null;
  onPick: (piece: string | null) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="deck-comment-pick" onPointerDown={() => onPick(null)}>
      {owners.map((owner, at) => (
        <button
          key={owner.id}
          type="button"
          className={`deck-comment-hit${owner.id === picked ? " on" : ""}`}
          aria-pressed={owner.id === picked}
          aria-label={t("slides.editor.pickPiece", { number: at + 1 })}
          style={{ left: owner.frame.x, top: owner.frame.y, width: owner.frame.w, height: owner.frame.h }}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={() => onPick(owner.id === picked ? null : owner.id)}
        />
      ))}
    </div>
  );
}

function CommentFocusMark({ frame, scale, initials }: { frame: Frame; scale: number; initials: string | null }) {
  return (
    <div className="deck-comment-focus" aria-hidden="true">
      <span
        className="deck-comment-piece"
        style={{ left: frame.x * scale, top: frame.y * scale, width: frame.w * scale, height: frame.h * scale }}
      />
      {initials ? (
        <span className="deck-comment-pin" style={{ left: (frame.x + frame.w) * scale, top: frame.y * scale }}>
          {initials}
        </span>
      ) : null}
    </div>
  );
}

function NotesField({
  slide,
  readOnly,
  onCommit,
}: {
  slide: DeckSlide;
  readOnly: boolean;
  onCommit: (notes: string) => void;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<{ id: string; text: string } | null>(null);
  const value = draft && draft.id === slide.id ? draft.text : slide.notes;
  return (
    <label className="deck-notes">
      <span className="deck-notes-label">{t("slides.editor.notes")}</span>
      <textarea
        value={value}
        readOnly={readOnly}
        maxLength={10000}
        rows={2}
        placeholder={t("slides.editor.notesPlaceholder")}
        onChange={(event) => setDraft({ id: slide.id, text: event.target.value })}
        onBlur={() => {
          if (draft && draft.id === slide.id && draft.text !== slide.notes) onCommit(draft.text);
          setDraft(null);
        }}
      />
    </label>
  );
}

export function DeckEditor({
  deck,
  title,
  onChange,
  mode = "expanded",
  readOnly = false,
  initialSlideId = null,
  showPresent = true,
  actions,
  onSelectedSlideChange,
  onAsk,
  onPickImage,
  history: sharedHistory,
  people = nobody,
  onPresence,
  comments = null,
}: DeckEditorProps) {
  const { t } = useI18n();
  const ownHistory = useDeckHistory(deck, onChange);
  const history = sharedHistory ?? ownHistory;
  const [selectedId, setSelectedId] = useState<string | null>(initialSlideId);
  const [presenting, setPresenting] = useState(false);
  const [overflow, setOverflow] = useState(false);
  const [problem, setProblem] = useState<MessageKey | null>(null);
  const found = deck.slides.findIndex((slide) => slide.id === selectedId);
  const index = found >= 0 ? found : 0;
  const slide = deck.slides[index] as DeckSlide;
  const [picked, setPicked] = useState<string[]>([]);
  const [importNoticeHidden, setImportNoticeHidden] = useState(false);
  const keptSlides = deck.slides.flatMap((item, at) => (item.elements.some((element) => element.keptAs) ? [at] : []));
  const { ref: stageRef, scale } = useSlideScale();
  const theme = deckTheme(deck.theme);
  const stage = useContext(SlideStageContext);
  const [opened, setOpened] = useState(false);

  useEffect(() => {
    onSelectedSlideChange?.({ id: slide.id, index });
  }, [slide.id, index, onSelectedSlideChange]);

  const [commentPick, setCommentPick] = useState<string | null>(null);
  useEffect(() => {
    setPicked([]);
    setCommentPick(null);
  }, [slide.id]);

  const commentFocus = comments?.focus ?? null;
  const focusRequest = commentFocus?.request ?? 0;
  const focusSlideId = commentFocus?.slideId ?? null;
  const slideIds = useRef<ReadonlySet<string>>(new Set());
  slideIds.current = new Set(deck.slides.map((candidate) => candidate.id));
  useEffect(() => {
    if (focusSlideId !== null && slideIds.current.has(focusSlideId)) setSelectedId(focusSlideId);
  }, [focusSlideId, focusRequest]);

  const owners = useMemo(
    () =>
      slideOwners(slideBlueprint(slide, { index, total: deck.slides.length, footer: deck.footer, editing: !readOnly })),
    [slide, index, deck.slides.length, deck.footer, readOnly],
  );
  const selection = picked.filter((id) => owners.some((owner) => owner.id === id));
  const selectedElements = selection.flatMap((id) => {
    const element = slide.elements.find((item) => item.id === id);
    return element ? [element] : [];
  });
  const onlyElements = selection.length > 0 && selectedElements.length === selection.length;
  const selectionKey = selection.join("\n");

  useEffect(() => {
    onPresence?.(slide.id, selectionKey ? selectionKey.split("\n") : []);
  }, [slide.id, selectionKey, onPresence]);

  const peopleHere = people.filter((person) => person.slideId === slide.id);
  const ownerFrame = (id: string): Frame | null => owners.find((owner) => owner.id === id)?.frame ?? null;

  const forgetProblem = useCallback(() => setProblem(null), []);
  const select = useCallback((next: Deck, at: number) => {
    const target = next.slides[Math.min(Math.max(0, at), next.slides.length - 1)];
    if (target) setSelectedId(target.id);
  }, []);

  const run = useCallback(
    (ops: DeckOp[]): Deck | null => {
      if (readOnly) return null;
      try {
        const next = applyDeckOps(deck, ops);
        history.apply(next);
        setProblem(null);
        return next;
      } catch (error) {
        if (error instanceof DeckError) {
          setProblem("slides.editor.editFailed");
          return null;
        }
        throw error;
      }
    },
    [deck, history, readOnly],
  );

  const placeFrames = (frames: Map<string, Frame>) => {
    const ops = [...frames].map(([target, frame]): DeckOp => ({
      op: "place",
      index: index + 1,
      target,
      frame: roundFrame(frame),
    }));
    if (ops.length > 0) run(ops);
  };

  const framesOf = (ids: string[]): Frame[] =>
    ids.map((id) => owners.find((owner) => owner.id === id)?.frame ?? { x: 0, y: 0, w: 0, h: 0 });

  const applyFrames = (ids: string[], frames: Frame[]) =>
    placeFrames(new Map(ids.map((id, at) => [id, frames[at] as Frame])));

  const arrange = (order: LayerOrder) => {
    const layer = (id: string) => owners.findIndex((owner) => owner.id === id);
    const sorted = [...selection].sort((a, b) => layer(a) - layer(b));
    const sequence = order === "front" || order === "backward" ? sorted : [...sorted].reverse();
    run(sequence.map((target): DeckOp => ({ op: "arrange", index: index + 1, target, order })));
  };

  const align = (edge: DeckAlignEdge) => applyFrames(selection, alignDeckFrames(framesOf(selection), edge));

  const removeSelected = () => {
    if (!onlyElements) return;
    const next = run(
      selectedElements.map((element): DeckOp => ({ op: "delete_element", index: index + 1, target: element.id })),
    );
    if (next) setPicked([]);
  };

  const runAndPickAdded = (ops: DeckOp[]) => {
    const before = new Set(slide.elements.map((element) => element.id));
    const next = run(ops);
    const added = next?.slides[index]?.elements.filter((element) => !before.has(element.id)) ?? [];
    if (added.length > 0) setPicked(added.map((element) => element.id));
  };

  const addElements = (elements: DeckElementInput[]) =>
    runAndPickAdded(elements.map((element): DeckOp => ({ op: "add_element", index: index + 1, element })));

  const duplicateSelected = () => {
    if (!onlyElements) return;
    runAndPickAdded(
      selectedElements.map((element): DeckOp => ({ op: "duplicate_element", index: index + 1, target: element.id })),
    );
  };

  const styleSelected = (patch: DeckElementPatch) => {
    const [element] = selectedElements;
    if (element) run([{ op: "update_element", index: index + 1, target: element.id, element: patch }]);
  };

  const insert = async (kind: InsertKind) => {
    if (kind === "text") {
      addElements([{ kind: "text", frame: { x: 440, y: 300, w: 400, h: 120 }, text: "" }]);
    } else if (kind === "image") {
      if (!onPickImage) return;
      const image = await onPickImage();
      if (image) addElements([{ kind: "image", frame: { x: 400, y: 180, w: 480, h: 360 }, image }]);
    } else if (kind === "table") {
      addElements([{ kind: "table", frame: { x: 196, y: 220, w: 888, h: 320 }, table: defaultTable() }]);
    } else if (kind === "chart") {
      addElements([{ kind: "chart", frame: { x: 196, y: 200, w: 888, h: 400 }, chart: defaultChart() }]);
    } else {
      const shape = kind.shape;
      const strong = shape === "arrow" || shape === "triangle";
      addElements([
        {
          kind: "shape",
          shape,
          frame: shapeFrames[shape],
          fill: strong ? "accent" : "accentSoft",
          color: strong ? "onAccent" : "text",
          align: "center",
          anchor: "middle",
          ...(shape === "line" ? { stroke: "text", strokeWidth: 3, fill: "none" } : {}),
        },
      ]);
    }
  };

  const askAboutSelection = () => {
    if (!onAsk || selection.length === 0) return;
    onAsk({ slideId: slide.id, index, intent: "edit", targets: selection });
  };

  const commitText = (path: string, text: string): boolean => {
    if (path === deckFooterPath) return run([{ op: "set_deck", footer: text }]) !== null;
    return run([{ op: "set_text", index: index + 1, path, text }]) !== null;
  };

  const updateSlide = (fields: NonNullable<DeckOp["slide"]>) =>
    run([{ op: "update_slide", index: index + 1, slide: fields }]);

  const onRailAction = (at: number, action: RailAction) => {
    const target = deck.slides[at];
    if (!target) return;
    if (action === "duplicate") {
      const next = run([{ op: "duplicate_slide", index: at + 1 }]);
      if (next) select(next, at + 1);
    } else if (action === "up" || action === "down") {
      const to = action === "up" ? at : at + 2;
      const next = run([{ op: "move_slide", index: at + 1, to }]);
      if (next) select(next, to - 1);
    } else {
      const next = run([{ op: "delete_slide", index: at + 1 }]);
      if (next) select(next, at === index ? Math.max(0, at - 1) : index > at ? index - 1 : index);
    }
  };

  const newSlide = () => {
    const next = run([{ op: "insert_slide", index: index + 2, slide: { layout: "bullets" } }]);
    if (next) select(next, index + 1);
  };

  const defaultTable = (): DeckTable => ({
    header: [1, 2, 3].map((number) => t("slides.editor.defaultColumn", { number })),
    rows: [
      ["", "", ""],
      ["", "", ""],
    ],
  });

  const defaultChart = (): DeckChart => ({
    type: "column",
    categories: [1, 2, 3].map((number) => t("slides.editor.defaultItem", { number })),
    series: [{ name: t("slides.editor.defaultSeries", { number: 1 }), values: [3, 5, 4] }],
    prefix: "",
    suffix: "",
  });

  const pickImage = async () => {
    if (!onPickImage) return;
    const image = await onPickImage();
    if (image) updateSlide({ image });
  };

  const renderEmpty = (block: Exclude<SlideBlock, TextBlock>) => {
    if (readOnly) return null;
    if (block.kind === "table") {
      return (
        <button
          className="deck-empty-block"
          style={place(block)}
          onClick={() => updateSlide({ table: defaultTable() })}
        >
          <TableIcon size={40} />
          {t("slides.editor.addTable")}
        </button>
      );
    }
    if (block.kind === "chart") {
      return (
        <button
          className="deck-empty-block"
          style={place(block)}
          onClick={() => updateSlide({ chart: defaultChart() })}
        >
          <ChartBarIcon size={40} />
          {t("slides.editor.addChart")}
        </button>
      );
    }
    if (block.kind === "image") {
      return (
        <button
          className="deck-empty-block"
          style={place(block)}
          disabled={!onPickImage}
          onClick={() => void pickImage()}
        >
          <PictureIcon size={40} />
          {onPickImage ? t("slides.editor.chooseImage") : t("slides.editor.imageSoon")}
        </button>
      );
    }
    return null;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (readOnly || isTyping(event.target)) return;
    const modifier = event.metaKey || event.ctrlKey;
    if (selection.length > 0) {
      const step = event.shiftKey ? 10 : 1;
      const arrows: Record<string, [number, number]> = {
        ArrowLeft: [-step, 0],
        ArrowRight: [step, 0],
        ArrowUp: [0, -step],
        ArrowDown: [0, step],
      };
      const arrow = arrows[event.key];
      if (arrow && !modifier) {
        event.preventDefault();
        applyFrames(
          selection,
          framesOf(selection).map((frame) => moveFrame(frame, arrow[0], arrow[1])),
        );
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setPicked([]);
        return;
      }
      if ((event.key === "Delete" || event.key === "Backspace") && !modifier) {
        event.preventDefault();
        removeSelected();
        return;
      }
      if (modifier && (event.key === "]" || event.key === "}" || event.key === "[" || event.key === "{")) {
        event.preventDefault();
        const up = event.key === "]" || event.key === "}";
        arrange(up ? (event.shiftKey ? "front" : "forward") : event.shiftKey ? "back" : "backward");
        return;
      }
      if (modifier && event.key.toLowerCase() === "d") {
        event.preventDefault();
        duplicateSelected();
        return;
      }
    }
    if (!modifier) return;
    const key = event.key.toLowerCase();
    if (key === "z" && !event.shiftKey) {
      event.preventDefault();
      history.undo();
    } else if ((key === "z" && event.shiftKey) || key === "y") {
      event.preventDefault();
      history.redo();
    }
  };

  const capacity = deckLayoutItemCount[slide.layout];
  const addItemKey = addItemKeys[slide.layout];
  const expanded = mode === "expanded";
  const editing = !readOnly;
  const commentPiece = editing ? (selection.length === 1 ? (selection[0] ?? null) : null) : commentPick;
  const onCommentTarget = comments?.onTarget;
  useEffect(() => {
    onCommentTarget?.({ slideId: slide.id, piece: commentPiece });
  }, [onCommentTarget, slide, commentPiece]);
  const focusedFrame =
    commentFocus && commentFocus.slideId === slide.id && commentFocus.piece ? ownerFrame(commentFocus.piece) : null;

  if (stage && !opened) {
    const open = (at: number) => {
      select(deck, at);
      setOpened(true);
    };
    const acts: SlideListProps["acts"] = {
      ...(onAsk ? { ask: (at) => onAsk({ slideId: deck.slides[at]?.id ?? slide.id, index: at, intent: "edit" }) } : {}),
      ...(editing || comments?.canComment ? { open } : {}),
      ...(editing
        ? {
            add: (at) => {
              const next = run([{ op: "insert_slide", index: at + 2, slide: { layout: "bullets" } }]);
              if (!next) return;
              select(next, at + 1);
              setOpened(true);
            },
            duplicate: (at) => onRailAction(at, "duplicate"),
            up: (at) => onRailAction(at, "up"),
            down: (at) => onRailAction(at, "down"),
            delete: (at) => onRailAction(at, "delete"),
          }
        : {}),
    };
    return (
      <stage.List
        slides={deck.slides.map((item) => ({ id: item.id, title: deckSlideTitle(item), builds: 0 }))}
        shown={index}
        picture={(at) => <SlideThumb deck={deck} index={at} />}
        lifts
        editing={editing}
        people={people}
        comments={comments}
        focus={commentFocus}
        acts={acts}
        notes={
          keptSlides.length > 0 && !importNoticeHidden
            ? { text: t("slides.import.notice"), slides: keptSlides, onHide: () => setImportNoticeHidden(true) }
            : null
        }
        problem={problem ? t(problem) : null}
        onProblemSeen={forgetProblem}
        onUndo={history.undo}
        onSeen={(at) => select(deck, at)}
      />
    );
  }

  const tools = (
    <>
      <LayoutPicker
        value={slide.layout}
        disabled={readOnly}
        onPick={(layout) => {
          if (layout !== slide.layout) updateSlide({ layout });
        }}
        onReset={
          editing && Object.keys(slide.placements).length > 0
            ? () => run([{ op: "reset_layout", index: index + 1 }])
            : undefined
        }
      />
      {expanded ? (
        <ThemePicker
          value={deck.theme}
          disabled={readOnly}
          onPick={(theme) => {
            if (theme !== deck.theme) run([{ op: "set_deck", theme }]);
          }}
        />
      ) : null}
      {expanded ? (
        <TransitionPicker
          value={slide.transition}
          allSame={deck.slides.every((item) => item.transition === slide.transition)}
          disabled={readOnly}
          onPick={(transition) => {
            if (transition !== slide.transition) updateSlide({ transition });
          }}
          onApplyAll={() => run([{ op: "set_deck", transition: slide.transition }])}
        />
      ) : null}
      {editing && slide.layout === "chart" && slide.chart ? (
        <ChartDataButton chart={slide.chart} onChange={(chart) => updateSlide({ chart })} />
      ) : null}
      {editing && slide.layout === "table" && slide.table ? (
        <TableTools table={slide.table} onChange={(table) => updateSlide({ table })} />
      ) : null}
      {editing &&
      capacity !== undefined &&
      addItemKey &&
      slide.layout !== "two_columns" &&
      slide.layout !== "three_columns" ? (
        <>
          <button
            className="chip"
            disabled={slide.items.length >= capacity}
            onClick={() => updateSlide({ items: [...slide.items, { heading: "", body: "", value: "" }] })}
          >
            <PlusIcon size={13} />
            {t(addItemKey)}
          </button>
          {slide.items.length > 1 ? (
            <button
              className="chip"
              aria-label={t("slides.editor.removeLast")}
              title={t("slides.editor.removeLast")}
              onClick={() => updateSlide({ items: slide.items.slice(0, -1) })}
            >
              <MinusIcon size={13} />
            </button>
          ) : null}
        </>
      ) : null}
    </>
  );

  return (
    <div
      className={`deck-editor ${mode}`}
      onKeyDown={onKeyDown}
      aria-label={`${t("slides.editor.label")}, ${title}`}
      role="region"
    >
      {stage ? <stage.Open onDone={() => setOpened(false)} /> : null}
      {expanded ? (
        <SlideRail
          deck={deck}
          selected={index}
          orientation="vertical"
          readOnly={readOnly}
          onSelect={(at) => select(deck, at)}
          onAction={onRailAction}
          onMove={(from, to) => {
            const next = run([{ op: "move_slide", index: from + 1, to: to + 1 }]);
            if (next) select(next, to);
          }}
          onNewSlide={newSlide}
          people={people}
          commentCounts={comments?.counts}
        />
      ) : null}
      <div className="deck-stage">
        <div className="deck-slidebar">
          {tools}
          <span className="sp" />
          {editing ? (
            <InsertBar compact={!expanded} canPickImage={Boolean(onPickImage)} onInsert={(kind) => void insert(kind)} />
          ) : null}
          {expanded && editing ? (
            <>
              <button
                className="ib"
                disabled={!history.canUndo}
                aria-label={t("slides.editor.undo")}
                title={t("slides.editor.undo")}
                onClick={history.undo}
              >
                <ArrowArcLeftIcon size={16} />
              </button>
              <button
                className="ib"
                disabled={!history.canRedo}
                aria-label={t("slides.editor.redo")}
                title={t("slides.editor.redo")}
                onClick={history.redo}
              >
                <ArrowArcRightIcon size={16} />
              </button>
            </>
          ) : null}
          {onAsk ? (
            <button className="chip s" onClick={() => onAsk({ slideId: slide.id, index, intent: "edit" })}>
              <SparkleIcon size={14} />
              {t("slides.editor.ask", { index: index + 1 })}
            </button>
          ) : null}
          {showPresent ? (
            <button className="btn sm" onClick={() => setPresenting(true)}>
              <PlayIcon size={14} />
              <span className="label-wide">{t("slides.editor.present")}</span>
            </button>
          ) : null}
          {actions}
        </div>
        {readOnly ? <p className="deck-readonly">{t("slides.editor.readOnly")}</p> : null}
        {keptSlides.length > 0 && !importNoticeHidden ? (
          <div className="notice deck-import-notice" role="status">
            <PictureIcon size={16} />
            <span>{t("slides.import.notice")}</span>
            {keptSlides.slice(0, 8).map((at) => (
              <button key={at} className="deck-import-slide" onClick={() => select(deck, at)}>
                {t("slides.import.slide", { index: at + 1 })}
              </button>
            ))}
            <span className="sp" />
            <button
              className="ib"
              aria-label={t("slides.import.dismiss")}
              title={t("slides.import.dismiss")}
              onClick={() => setImportNoticeHidden(true)}
            >
              <XIcon size={13} />
            </button>
          </div>
        ) : null}
        <div className="deck-canvas-wrap" ref={stageRef}>
          <SlideCanvas
            key={slide.id}
            className="deck-main-slide"
            deck={deck}
            index={index}
            editing={editing}
            label={t("slides.slideLabel", { index: index + 1, total: deck.slides.length })}
            renderSpan={(span) => <EditableText span={span} readOnly={readOnly} onCommit={commitText} />}
            renderEmpty={renderEmpty}
            onEditCell={(path, text) => {
              commitText(path, text);
            }}
            onOverflowChange={setOverflow}
          >
            {editing ? (
              <ArrangeLayer owners={owners} selection={selection} onSelect={setPicked} onCommit={placeFrames} />
            ) : comments?.canComment ? (
              <CommentPickLayer owners={owners} picked={commentPick} onPick={setCommentPick} />
            ) : null}
          </SlideCanvas>
          <SlidePeople people={peopleHere} scale={scale} frameOf={ownerFrame} />
          {focusedFrame && scale > 0 ? (
            <CommentFocusMark frame={focusedFrame} scale={scale} initials={commentFocus?.initials ?? null} />
          ) : null}
          {editing && selection.length > 0 && scale > 0
            ? (() => {
                const bounds = framesBounds(framesOf(selection));
                const above = bounds.y * scale - toolbarHeight - 8;
                const element = selectedElements.length === 1 && selection.length === 1 ? selectedElements[0] : null;
                const extra =
                  element?.kind === "chart" && element.chart ? (
                    <ChartDataButton chart={element.chart} onChange={(chart) => styleSelected({ chart })} />
                  ) : element?.kind === "table" && element.table ? (
                    <TableTools table={element.table} onChange={(table) => styleSelected({ table })} />
                  ) : null;
                return (
                  <ElementToolbar
                    style={{
                      ...(bounds.x + bounds.w / 2 > slideWidth / 2
                        ? { right: Math.max(0, (slideWidth - bounds.x - bounds.w) * scale) }
                        : { left: Math.max(0, bounds.x * scale) }),
                      top: above >= 0 ? above : (bounds.y + bounds.h) * scale + 8,
                    }}
                    count={selection.length}
                    element={element ?? null}
                    canDelete={onlyElements}
                    theme={theme}
                    extra={extra}
                    onOrder={arrange}
                    onAlign={align}
                    onDistribute={(axis) => applyFrames(selection, distributeDeckFrames(framesOf(selection), axis))}
                    onSameSize={() => applyFrames(selection, sameSizeDeckFrames(framesOf(selection)))}
                    onDuplicate={duplicateSelected}
                    onDelete={removeSelected}
                    onAsk={onAsk ? askAboutSelection : undefined}
                    onStyle={styleSelected}
                  />
                );
              })()
            : null}
        </div>
        {problem ? (
          <div className="notice error deck-notice" role="alert">
            <WarningCircleIcon size={16} />
            <span>{t(problem)}</span>
          </div>
        ) : overflow && editing ? (
          <div className="notice deck-notice" role="status">
            <WarningCircleIcon size={16} />
            <span>{t("slides.editor.overflow")}</span>
            {onAsk ? (
              <button className="btn sm" onClick={() => onAsk({ slideId: slide.id, index, intent: "split" })}>
                <SparkleIcon size={13} />
                {t("slides.editor.split")}
              </button>
            ) : null}
          </div>
        ) : null}
        {expanded ? (
          <NotesField slide={slide} readOnly={readOnly} onCommit={(notes) => updateSlide({ notes })} />
        ) : null}
      </div>
      {expanded ? null : (
        <SlideRail
          deck={deck}
          selected={index}
          orientation="horizontal"
          readOnly={readOnly}
          onSelect={(at) => select(deck, at)}
          onAction={onRailAction}
          onMove={(from, to) => {
            const next = run([{ op: "move_slide", index: from + 1, to: to + 1 }]);
            if (next) select(next, to);
          }}
          onNewSlide={newSlide}
          people={people}
          commentCounts={comments?.counts}
        />
      )}
      {presenting ? (
        <DeckPresenter
          deck={deck}
          startIndex={index}
          onClose={(at) => {
            setPresenting(false);
            select(deck, at);
          }}
        />
      ) : null}
    </div>
  );
}

function TableTools({ table, onChange }: { table: DeckTable; onChange: (table: DeckTable) => void }) {
  const { t } = useI18n();
  const columns = table.header.length;
  return (
    <>
      <button
        className="chip"
        disabled={table.rows.length >= deckLimits.tableRows}
        onClick={() => onChange({ ...table, rows: [...table.rows, Array<string>(columns).fill("")] })}
      >
        <PlusIcon size={13} />
        {t("slides.table.addRow")}
      </button>
      <button
        className="chip"
        disabled={columns >= deckLimits.tableColumns}
        onClick={() =>
          onChange({
            header: [...table.header, t("slides.editor.defaultColumn", { number: columns + 1 })],
            rows: table.rows.map((row) => [...row, ""]),
          })
        }
      >
        <PlusIcon size={13} />
        {t("slides.table.addColumn")}
      </button>
      <button
        className="chip"
        disabled={table.rows.length === 0}
        aria-label={t("slides.table.removeRow")}
        title={t("slides.table.removeRow")}
        onClick={() => onChange({ ...table, rows: table.rows.slice(0, -1) })}
      >
        <MinusIcon size={13} />
      </button>
      <button
        className="chip"
        disabled={columns <= 1}
        aria-label={t("slides.table.removeColumn")}
        title={t("slides.table.removeColumn")}
        onClick={() => onChange({ header: table.header.slice(0, -1), rows: table.rows.map((row) => row.slice(0, -1)) })}
      >
        <TableIcon size={13} />
        <MinusIcon size={11} />
      </button>
    </>
  );
}

export default DeckEditor;
