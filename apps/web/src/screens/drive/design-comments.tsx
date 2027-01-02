import { ChatCenteredTextIcon, CheckIcon, FunnelSimpleIcon, XIcon } from "@phosphor-icons/react";
import { SearchIcon } from "../../components/icons.tsx";
import { useEffect, useRef, useState, type RefObject } from "react";
import type {
  DriveBlockAnchor,
  DriveBoardAnchor,
  DriveBoardPieceKind,
  DriveCellAnchor,
  DriveComment,
  DriveItem,
  DriveItemKind,
  DriveMe,
  DrivePagePiece,
  DriveSlideAnchor,
  DriveVideoAnchor,
} from "@polen/shared";
import { Loading } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { usePopover } from "../work/shared/hooks.ts";
import type { MessageKey } from "@polen/shared/i18n";
import { useDriveComments } from "./api.ts";
import {
  blockPlaceOf,
  boardPlaceOf,
  cellPlaceOf,
  passageQuoteOf,
  slidePlaceOf,
  quoteOf,
  rowKeyOf,
  threadClosed,
  threadsOf,
  type CommentThread,
  type LiveSlide,
  type PassageTarget,
  type SlidePieceKind,
} from "./comment-threads.ts";
import {
  authorOf,
  CommentFace,
  CommentText,
  Composer,
  Failure,
  useCommentActions,
  type CommentsFocus,
} from "./comments.tsx";
import {
  designThreadsMatching,
  filtersFor,
  waitingOnPerson,
  waitsOnPerson,
  type DesignCommentsFilter,
  type DesignCommentsOnly,
} from "./design-comment-filter.ts";
import { SlideBefore } from "./slide-before.tsx";
import { videoTime } from "../work/editable/video/time.ts";
import { ThreadCard } from "./thread-card.tsx";

export type DesignCommentsView = "open" | "resolved";

export function designThreadsIn(
  threads: readonly CommentThread[],
  view: DesignCommentsView,
  frameNames: ReadonlyMap<string, string>,
): CommentThread[] {
  return threads.filter((thread) => threadClosed(thread, frameNames) === (view === "resolved"));
}

export function threadOnCanvas(thread: CommentThread, frameNames: ReadonlyMap<string, string>): boolean {
  return thread.pin !== null && !!thread.comment.frame && frameNames.has(thread.comment.frame.frame);
}

type Translate = ReturnType<typeof useI18n>["t"];

export type CommentPlaces = {
  design: boolean;
  frameNames: ReadonlyMap<string, string>;
  liveRows: ReadonlySet<string> | null;
  liveBlocks: ReadonlyMap<string, string> | null;
  liveSlides: ReadonlyMap<string, LiveSlide> | null;
  liveBoardPieces: ReadonlyMap<string, DriveBoardPieceKind> | null;
  liveSheets: ReadonlyMap<string, string> | null;
  liveScenes?: ReadonlyMap<string, number> | null;
};

const maxBlockLabelChars = 80;

function shortText(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > maxBlockLabelChars ? `${flat.slice(0, maxBlockLabelChars - 1).trimEnd()}…` : flat;
}

export function blockLabel(
  anchor: DriveBlockAnchor,
  liveBlocks: ReadonlyMap<string, string> | null,
  t: Translate,
): string {
  const kind = t(`drive.comments.blockKind.${anchor.kind}`);
  const place = blockPlaceOf(anchor, liveBlocks);
  if (place === "gone") return t("drive.comments.blockGone");
  if (place === "changed") return t("drive.comments.passageChanged", { kind });
  if (anchor.span === "passage") return t("drive.comments.onPassage", { quote: anchor.quote });
  const text = shortText(liveBlocks?.get(anchor.block) ?? anchor.quote);
  return text ? t("drive.comments.onBlock", { kind, text }) : kind;
}

const layoutPieceKinds: Record<string, SlidePieceKind> = {
  heading: "title",
  cover: "title",
  body: "text",
  quote: "quote",
  image: "image",
  table: "table",
  chart: "chart",
  rule: "line",
};

function layoutPieceKind(piece: string): SlidePieceKind | null {
  if (piece.startsWith("items.")) return "item";
  return layoutPieceKinds[piece] ?? null;
}

function slidePieceName(
  anchor: DriveSlideAnchor,
  liveSlides: ReadonlyMap<string, LiveSlide> | null,
  t: Translate,
): string | null {
  const { piece } = anchor;
  if (!piece) return null;
  const kind =
    (piece.id ? liveSlides?.get(anchor.slide)?.pieces.get(piece.id) : undefined) ??
    (piece.id ? layoutPieceKind(piece.id) : null);
  if (kind) return t(`drive.comments.slidePiece.${kind}`);
  return shortText(piece.element?.label || piece.label) || t("drive.comments.slidePiece.element");
}

export function slideLabel(
  anchor: DriveSlideAnchor,
  liveSlides: ReadonlyMap<string, LiveSlide> | null,
  t: Translate,
): string {
  const piece = slidePieceName(anchor, liveSlides, t);
  const place = slidePlaceOf(anchor, liveSlides);
  if (place === "gone") {
    return piece ? t("drive.comments.slideGoneWithPiece", { piece }) : t("drive.comments.slideGone");
  }
  const index = liveSlides?.get(anchor.slide)?.index;
  if (index === undefined) {
    const title = shortText(anchor.title) || t("drive.comments.slideUntitled");
    return piece ? t("drive.comments.onSlideTitledPiece", { title, piece }) : title;
  }
  const number = index + 1;
  if (place === "pieceGone") return t("drive.comments.slidePieceGone", { number });
  return piece ? t("drive.comments.onSlidePiece", { number, piece }) : t("drive.comments.onSlide", { number });
}

export function slideBeforeOf(thread: CommentThread, places: CommentPlaces): DriveSlideAnchor | null {
  const { slide } = thread.comment;
  if (!slide || slidePlaceOf(slide, places.liveSlides) === "live") return null;
  return slide;
}

export function boardLabel(
  anchor: DriveBoardAnchor,
  livePieces: ReadonlyMap<string, DriveBoardPieceKind> | null,
  t: Translate,
): string {
  const kind = t(`drive.comments.boardPiece.${anchor.kind}`);
  if (boardPlaceOf(anchor, livePieces) === "gone") return t("drive.comments.boardPieceGone", { kind });
  const text = shortText(anchor.label);
  return text ? t("drive.comments.onBoardPiece", { kind, text }) : kind;
}

export function cellLabel(
  anchor: DriveCellAnchor,
  liveSheets: ReadonlyMap<string, string> | null,
  t: Translate,
): string {
  const header = shortText(anchor.header);
  const cells = header ? t("drive.comments.onCellsHeader", { range: anchor.range, header }) : anchor.range;
  if (anchor.removed) return t("drive.comments.cellsGone", { cells: anchor.range });
  if (cellPlaceOf(anchor, liveSheets) === "gone") return t("drive.comments.cellsSheetGone", { cells });
  if (!liveSheets || liveSheets.size < 2) return cells;
  return t("drive.comments.onCellsInSheet", { sheet: liveSheets.get(anchor.sheet) ?? anchor.sheetName, cells });
}

export function videoLabel(
  anchor: Pick<DriveVideoAnchor, "scene" | "title" | "seconds" | "at">,
  liveScenes: ReadonlyMap<string, number> | null,
  t: Translate,
): string {
  const start = liveScenes?.get(anchor.scene);
  if (liveScenes && start === undefined) return t("drive.comments.sceneGone");
  const time = videoTime(start === undefined ? anchor.at : start + anchor.seconds);
  const title = shortText(anchor.title);
  return title ? `${time} · ${title}` : time;
}

export function beforeOf(thread: CommentThread, places: CommentPlaces): string | null {
  const { block, board, cells } = thread.comment;
  if (cells) return cells.quote && cellPlaceOf(cells, places.liveSheets) === "gone" ? cells.quote : null;
  if (board) return board.label && boardPlaceOf(board, places.liveBoardPieces) === "gone" ? board.label : null;
  if (!block || !block.quote || blockPlaceOf(block, places.liveBlocks) === "live") return null;
  return block.quote;
}

export function rowGoneFrom(thread: CommentThread, liveRows: ReadonlySet<string> | null): boolean {
  return !!thread.comment.row && !!liveRows && !liveRows.has(rowKeyOf(thread.comment.row));
}

export function pagePieceLabel(anchor: DrivePagePiece, t: Translate): string {
  const label = shortText(anchor.element.label);
  return label ? t("drive.comments.onPassage", { quote: label }) : t("drive.comments.onPageSpot");
}

export function placeLabel(thread: CommentThread, places: CommentPlaces, t: Translate): string {
  const { comment } = thread;
  if (comment.frame) return places.frameNames.get(comment.frame.frame) ?? t("drive.comments.frameGone");
  if (comment.block) return blockLabel(comment.block, places.liveBlocks, t);
  if (comment.slide) return slideLabel(comment.slide, places.liveSlides, t);
  if (comment.board) return boardLabel(comment.board, places.liveBoardPieces, t);
  if (comment.cells) return cellLabel(comment.cells, places.liveSheets, t);
  if (comment.video) return videoLabel(comment.video, places.liveScenes ?? null, t);
  if (comment.film) return videoTime(comment.film.at);
  if (comment.row) {
    return rowGoneFrom(thread, places.liveRows)
      ? t("drive.comments.rowGone")
      : t("drive.comments.onRow", { quote: comment.row.quote });
  }
  if (comment.pagePiece) return pagePieceLabel(comment.pagePiece, t);
  const quote = passageQuoteOf(comment);
  if (quote !== null) return t("drive.comments.onPassage", { quote });
  return t(places.design ? "drive.comments.wholeDesign" : "drive.comments.wholeItem");
}

export function designThreadText(thread: CommentThread, places: CommentPlaces, me: DriveMe, t: Translate): string[] {
  return [
    placeLabel(thread, places, t),
    ...[thread.comment, ...thread.replies].flatMap((comment) =>
      comment.deleted ? [] : [comment.body ?? "", authorOf(comment, me, t), comment.author?.name ?? ""],
    ),
  ];
}

export function designFilterActive(filter: DesignCommentsFilter): boolean {
  return filter.only !== null || filter.query.trim().length > 0;
}

export function designConversations(threads: readonly CommentThread[]): CommentThread[] {
  return threads.filter((thread) => thread.comment.kind !== "note");
}

export function designWaitingCount(
  threads: readonly CommentThread[],
  frameNames: ReadonlyMap<string, string>,
  me: DriveMe,
): number {
  return waitingOnPerson(designThreadsIn(designConversations(threads), "open", frameNames), me.id);
}

export function designFilterShown(
  filter: DesignCommentsFilter,
  offered: Record<DesignCommentsOnly, boolean>,
): DesignCommentsFilter {
  return filter.only && !offered[filter.only] ? { ...filter, only: null } : filter;
}

export function designTabCounts(
  conversations: readonly CommentThread[],
  matching: readonly CommentThread[],
  filter: DesignCommentsFilter,
  frameNames: ReadonlyMap<string, string>,
): Record<DesignCommentsView, number> {
  const counted = filter.query.trim() ? matching : conversations;
  return {
    open: designThreadsIn(counted, "open", frameNames).length,
    resolved: designThreadsIn(counted, "resolved", frameNames).length,
  };
}

function firstName(name: string): string {
  return name.split(/\s+/)[0] ?? name;
}

function lastComment(thread: CommentThread): DriveComment {
  return [thread.comment, ...thread.replies].reduce((latest, comment) =>
    comment.createdAt > latest.createdAt ? comment : latest,
  );
}

function ThreadLine({
  thread,
  me,
  frameLabel,
  on,
  onFocus,
}: {
  thread: CommentThread;
  me: DriveMe;
  frameLabel: string;
  on: boolean;
  onFocus: () => void;
}) {
  const { t, relativeTime } = useI18n();
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (on) ref.current?.scrollIntoView({ block: "nearest" });
  }, [on]);
  const { comment } = thread;
  const waiting = waitsOnPerson(thread, me.id);
  return (
    <li ref={ref}>
      <button
        type="button"
        className={`drive-cm-line${on ? " on" : ""}`}
        aria-current={on ? "true" : undefined}
        onClick={onFocus}
      >
        <CommentFace comment={comment} className="av drive-cm-line-face" />
        <span className="drive-cm-line-text">
          <span className="drive-cm-line-head">
            <b title={frameLabel}>{frameLabel}</b>
            {waiting ? (
              <span className="drive-cm-waiting" title={t("drive.comments.waitingOnYou")}>
                <span className="sr-only">{t("drive.comments.waitingOnYou")}</span>
              </span>
            ) : null}
            <span className="sub2">{relativeTime(lastComment(thread).createdAt)}</span>
          </span>
          <span className="drive-cm-line-quote">
            {comment.deleted ? (
              t("drive.comments.deleted")
            ) : (
              <>
                {firstName(authorOf(comment, me, t))}:{" "}
                <CommentText body={comment.body ?? ""} mentions={comment.mentions ?? []} me={me.id} />
              </>
            )}
          </span>
        </span>
      </button>
    </li>
  );
}

export type DesignCommentsFilterState = {
  filter: DesignCommentsFilter;
  onFilter: (filter: DesignCommentsFilter) => void;
};

export function CommentsBar({
  item,
  me,
  places,
  focus,
  filtering,
  onClose,
}: {
  item: DriveItem;
  me: DriveMe;
  places: CommentPlaces;
  focus: CommentsFocus;
  filtering: DesignCommentsFilterState;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const comments = useDriveComments(item.id, true);
  if (comments.isLoading) return <Loading />;
  if (comments.error || !comments.data) {
    return (
      <div className="drive-cm-panel">
        <Failure message="drive.comments.loadFailed" />
        <button type="button" className="btn sm" onClick={() => void comments.refetch()}>
          {t("drive.comments.retry")}
        </button>
      </div>
    );
  }
  return (
    <BarThreads
      item={item}
      me={me}
      threads={threadsOf(comments.data.comments)}
      canComment={comments.data.canComment}
      places={places}
      focus={focus}
      filtering={filtering}
      onClose={onClose}
    />
  );
}

export const filterLabel: Record<DesignCommentsOnly | "all", MessageKey> = {
  all: "drive.comments.everyone",
  mentions: "drive.comments.onlyMentions",
  mine: "drive.comments.onlyMine",
};

function FilterMenu({
  button,
  only,
  options,
  countOf,
  onOnly,
}: {
  button: RefObject<HTMLButtonElement | null>;
  only: DesignCommentsOnly | null;
  options: readonly DesignCommentsOnly[];
  countOf: (only: DesignCommentsOnly | null) => number;
  onOnly: (only: DesignCommentsOnly | null) => void;
}) {
  const { t, number } = useI18n();
  const { open, setOpen, ref } = usePopover<HTMLDivElement>();
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) menu.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
  }, [open]);
  const close = () => {
    setOpen(false);
    button.current?.focus();
  };
  const step = (by: number) => {
    const rows = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? [])];
    const at = rows.findIndex((row) => row === document.activeElement);
    rows[(at + by + rows.length) % rows.length]?.focus();
  };
  const label = only ? t("drive.comments.filterOn", { name: t(filterLabel[only]) }) : t("drive.comments.filtersLabel");
  return (
    <div
      className="pop-anchor drive-cm-filter-anchor"
      ref={ref}
      onKeyDown={(event) => {
        if (!open) return;
        if (event.key === "Escape") {
          event.stopPropagation();
          close();
        } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          step(event.key === "ArrowDown" ? 1 : -1);
        } else if (event.key === "Tab") setOpen(false);
      }}
    >
      <button
        ref={button}
        type="button"
        className={`ib drive-cm-filter-button${only ? " on" : ""}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={label}
        onClick={() => setOpen((current) => !current)}
      >
        <FunnelSimpleIcon size={16} weight="bold" />
      </button>
      {open ? (
        <div className="pop drive-cm-filter-menu" ref={menu} role="menu" aria-label={t("drive.comments.filtersLabel")}>
          {[null, ...options].map((option) => {
            const on = option === only;
            return (
              <button
                key={option ?? "all"}
                type="button"
                className={`menu-row${on ? " on" : ""}`}
                role="menuitemradio"
                aria-checked={on}
                onClick={() => {
                  close();
                  onOnly(option);
                }}
              >
                <span className="menu-title">{t(filterLabel[option ?? "all"])}</span>
                {on ? (
                  <CheckIcon size={14} weight="bold" aria-hidden="true" />
                ) : (
                  <span className="muted num">{number(countOf(option))}</span>
                )}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function DesignFilters({
  filter,
  offered,
  countOf,
  onFilter,
}: {
  filter: DesignCommentsFilter;
  offered: Record<DesignCommentsOnly, boolean>;
  countOf: (only: DesignCommentsOnly | null) => number;
  onFilter: (filter: DesignCommentsFilter) => void;
}) {
  const { t, number } = useI18n();
  const button = useRef<HTMLButtonElement>(null);
  const options = (["mentions", "mine"] as const).filter((option) => offered[option]);
  const { only } = filter;
  const total = only ? countOf(null) : 0;
  return (
    <>
      <div className="drive-cm-find">
        <label className="field drive-cm-search">
          <SearchIcon size={15} className="muted" aria-hidden="true" />
          <input
            type="search"
            value={filter.query}
            maxLength={200}
            placeholder={t("drive.comments.search")}
            aria-label={t("drive.comments.search")}
            onChange={(event) => onFilter({ ...filter, query: event.target.value })}
            onKeyDown={(event) => {
              if (event.key === "Escape" && filter.query) {
                event.stopPropagation();
                onFilter({ ...filter, query: "" });
              }
            }}
          />
          {filter.query ? (
            <button
              type="button"
              className="ib drive-cm-search-clear"
              aria-label={t("drive.comments.clearSearch")}
              title={t("drive.comments.clearSearch")}
              onClick={() => onFilter({ ...filter, query: "" })}
            >
              <XIcon size={14} />
            </button>
          ) : null}
        </label>
        {options.length > 0 ? (
          <FilterMenu
            button={button}
            only={only}
            options={options}
            countOf={countOf}
            onOnly={(chosen) => onFilter({ ...filter, only: chosen })}
          />
        ) : null}
      </div>
      {only ? (
        <div className="drive-cm-filtered">
          <span className="drive-cm-filtered-by" role="status">
            {t(filterLabel[only])}
            {total > 0 ? (
              <span className="num">
                {t("drive.comments.filterCount", { count: number(countOf(only)), total: number(total) })}
              </span>
            ) : null}
          </span>
          <button
            type="button"
            className="drive-cm-show-all"
            onClick={() => {
              button.current?.focus();
              onFilter({ ...filter, only: null });
            }}
          >
            {t("drive.comments.showAll")}
          </button>
        </div>
      ) : null}
    </>
  );
}

export function emptyMessage(view: DesignCommentsView, filter: DesignCommentsFilter): MessageKey {
  if (filter.query.trim()) return view === "open" ? "drive.comments.noMatchOpen" : "drive.comments.noMatchResolved";
  if (filter.only === "mentions")
    return view === "open" ? "drive.comments.noMentionsOpen" : "drive.comments.noMentionsResolved";
  if (filter.only === "mine") return view === "open" ? "drive.comments.noMineOpen" : "drive.comments.noMineResolved";
  return view === "open" ? "drive.comments.noneOpen" : "drive.comments.noneResolved";
}

export const selectHelpOf: Partial<Record<DriveItemKind, { empty: MessageKey; hint: MessageKey }>> = {
  conversation: { empty: "drive.comments.emptyChat", hint: "drive.comments.selectHelp" },
  page: { empty: "drive.comments.emptyPage", hint: "drive.comments.selectHelpPage" },
};

export function pendingLabel(passage: PassageTarget, places: CommentPlaces, t: Translate): string {
  if ("frame" in passage) {
    const name = places.frameNames.get(passage.frame.frame);
    return name === undefined ? t("drive.comments.frameGone") : t("drive.comments.onFrame", { name });
  }
  if ("block" in passage) return blockLabel(passage.block, places.liveBlocks, t);
  if ("slide" in passage) return slideLabel(passage.slide, places.liveSlides, t);
  if ("board" in passage) return boardLabel(passage.board, places.liveBoardPieces, t);
  if ("cells" in passage) return cellLabel(passage.cells, places.liveSheets, t);
  if ("row" in passage) return t("drive.comments.onRow", { quote: passage.row.quote });
  if ("pagePiece" in passage) return pagePieceLabel(passage.pagePiece, t);
  return t("drive.comments.onPassage", { quote: quoteOf(passage) });
}

export function dropLabel(passage: PassageTarget, kind: DriveItemKind): MessageKey {
  if ("frame" in passage) return "drive.comments.dropFrame";
  if ("slide" in passage) return "drive.comments.dropSlide";
  if ("board" in passage) return "drive.comments.dropBoard";
  if ("cells" in passage) return "drive.comments.dropCells";
  if ("row" in passage || "block" in passage) return "drive.comments.dropRow";
  return kind === "page" || "pagePiece" in passage ? "drive.comments.dropPassagePage" : "drive.comments.dropPassage";
}

function BarThreads({
  item,
  me,
  threads,
  canComment,
  places,
  focus,
  filtering,
  onClose,
}: {
  item: DriveItem;
  me: DriveMe;
  threads: readonly CommentThread[];
  canComment: boolean;
  places: CommentPlaces;
  focus: CommentsFocus;
  filtering: DesignCommentsFilterState;
  onClose: () => void;
}) {
  const { t, number } = useI18n();
  const { add } = useCommentActions(item.id);
  const slideBefore = (thread: CommentThread) => {
    const anchor = slideBeforeOf(thread, places);
    return anchor ? <SlideBefore itemId={item.id} version={thread.comment.version} anchor={anchor} /> : null;
  };
  const [view, setView] = useState<DesignCommentsView>("open");
  const [failed, setFailed] = useState(false);
  const [allShownFor, setAllShownFor] = useState<string | null>(null);
  const { frameNames } = places;
  const conversations = designConversations(threads);
  const offered = filtersFor(conversations, me.id);
  const filter = designFilterShown(filtering.filter, offered);
  const matchingOnly = (only: DesignCommentsOnly | null) =>
    designThreadsMatching(conversations, { ...filter, only }, me.id, (thread) =>
      designThreadText(thread, places, me, t),
    );
  const matching = matchingOnly(filter.only);
  const focusedRow = focus.passage && "row" in focus.passage ? rowKeyOf(focus.passage.row) : null;
  const onFocusedRow = (thread: CommentThread) => !!thread.comment.row && rowKeyOf(thread.comment.row) === focusedRow;
  const rowScoped = focusedRow !== null && allShownFor !== focusedRow;
  const inScope = (found: CommentThread[]) => (rowScoped ? found.filter(onFocusedRow) : found);
  const scoped = inScope(matching);
  const listed = designThreadsIn(scoped, view, frameNames);
  const searching = filter.query.trim().length > 0;
  const counts = designTabCounts(inScope(conversations), scoped, filter, frameNames);
  const countOf = (only: DesignCommentsOnly | null) =>
    designThreadsIn(inScope(matchingOnly(only)), view, frameNames).length;
  const tabs = [
    { option: "open", label: t("drive.comments.viewOpen"), count: counts.open },
    {
      option: "resolved",
      label: t("drive.comments.viewResolved"),
      count: counts.resolved,
    },
  ] as const;
  const selectHelp = places.design ? undefined : selectHelpOf[item.kind];
  const send = async (body: string, mentions: string[], files: File[]) => {
    setFailed(false);
    try {
      await add({ body, parentId: null, ...focus.passage, mentions, files });
      focus.onDropPassage();
      return true;
    } catch {
      setFailed(true);
      return false;
    }
  };
  const pending = focus.passage;
  const emptyHint = (): MessageKey | null => {
    if (filter.only !== null || view !== "open" || !canComment || rowScoped) return null;
    if (places.design) return "drive.comments.emptyDesign";
    return selectHelp?.empty ?? null;
  };
  const hint = emptyHint();
  return (
    <div className="drive-cm-panel design">
      <div className="drive-cm-design-head">
        <div className="seg drive-cm-view" role="radiogroup" aria-label={t("drive.comments.viewLabel")}>
          {tabs.map(({ option, label, count }) => (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={view === option}
              className={view === option ? "on" : ""}
              onClick={() => setView(option)}
            >
              {label}
              {count > 0 ? <span className="drive-tab-count num">{number(count)}</span> : null}
            </button>
          ))}
        </div>
        <button type="button" className="ib drive-side-close" aria-label={t("drive.comments.close")} onClick={onClose}>
          <XIcon size={18} weight="bold" />
        </button>
      </div>
      {conversations.length > 0 ? (
        <DesignFilters filter={filter} offered={offered} countOf={countOf} onFilter={filtering.onFilter} />
      ) : null}
      {focusedRow !== null ? (
        <div className="drive-cm-filters" role="group" aria-label={t("drive.comments.scopeLabel")}>
          <button
            type="button"
            className={`drive-cm-filter${rowScoped ? " on" : ""}`}
            aria-pressed={rowScoped}
            onClick={() => setAllShownFor(rowScoped ? focusedRow : null)}
          >
            {t("drive.comments.scopeRow", { count: number(matching.filter(onFocusedRow).length) })}
          </button>
        </div>
      ) : null}
      {listed.length === 0 ? (
        <div className="drive-cm-empty">
          {searching ? (
            <SearchIcon size={22} aria-hidden="true" />
          ) : (
            <ChatCenteredTextIcon size={22} aria-hidden="true" />
          )}
          <p className="nt">
            {t(rowScoped && !searching ? "drive.comments.rowEmpty" : emptyMessage(view, filter), {
              query: filter.query.trim(),
            })}
          </p>
          {searching ? (
            <>
              <p className="sub2">{t(places.design ? "drive.comments.searchHint" : "drive.comments.searchHintItem")}</p>
              <button type="button" className="btn sm" onClick={() => filtering.onFilter({ ...filter, query: "" })}>
                {t("drive.comments.clearSearch")}
              </button>
            </>
          ) : hint ? (
            <p className="sub2">{t(hint)}</p>
          ) : null}
        </div>
      ) : (
        <ol className="drive-cm-list drive-cm-lines">
          {listed.map((thread) =>
            focus.focused === thread.comment.id && !threadOnCanvas(thread, frameNames) ? (
              <li key={thread.comment.id} className="drive-cm-inline-card">
                <ThreadCard
                  thread={thread}
                  item={item}
                  me={me}
                  canComment={canComment}
                  frameLabel={placeLabel(thread, places, t)}
                  before={beforeOf(thread, places) ?? slideBefore(thread)}
                  onClose={focus.onClearFocus}
                />
              </li>
            ) : (
              <ThreadLine
                key={thread.comment.id}
                thread={thread}
                me={me}
                frameLabel={placeLabel(thread, places, t)}
                on={focus.focused === thread.comment.id}
                onFocus={() => focus.onFocus(thread.comment.id)}
              />
            ),
          )}
        </ol>
      )}
      <div className="drive-cm-foot">
        {canComment ? (
          <>
            {pending ? (
              <p className="drive-cm-passage">
                <span>{pendingLabel(pending, places, t)}</span>
                <button
                  type="button"
                  className="ib"
                  aria-label={t(dropLabel(pending, item.kind))}
                  title={t(dropLabel(pending, item.kind))}
                  onClick={focus.onDropPassage}
                >
                  <XIcon size={14} />
                </button>
              </p>
            ) : null}
            <Composer
              itemId={item.id}
              inputRef={focus.composerRef}
              rows={1}
              attach
              placeholder={t(
                places.design && !pending ? "drive.comments.placeholderDesign" : "drive.comments.placeholder",
              )}
              onSend={send}
            />
            {failed ? <Failure message="drive.comments.sendFailed" /> : null}
            {selectHelp && !pending ? <p className="help">{t(selectHelp.hint)}</p> : null}
          </>
        ) : (
          <p className="sub2">{t("drive.comments.readOnly")}</p>
        )}
      </div>
    </div>
  );
}
