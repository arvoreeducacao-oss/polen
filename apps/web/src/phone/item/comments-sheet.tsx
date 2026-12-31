import { ChatCenteredTextIcon, MagnifyingGlassIcon, XIcon } from "@phosphor-icons/react";
import { useCallback, useEffect, useId, useRef, useState, type FocusEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../../lib/i18n.tsx";
import { useDriveComments } from "../../screens/drive/api.ts";
import { rowKeyOf, threadClosed, threadsOf, type CommentThread } from "../../screens/drive/comment-threads.ts";
import { useCommentActions } from "../../screens/drive/comments.tsx";
import {
  designThreadsMatching,
  filtersFor,
  noDesignCommentsFilter,
  type DesignCommentsOnly,
} from "../../screens/drive/design-comment-filter.ts";
import {
  designConversations,
  designFilterShown,
  designThreadsIn,
  designThreadText,
  dropLabel,
  emptyMessage,
  filterLabel,
  pendingLabel,
  type DesignCommentsView,
} from "../../screens/drive/design-comments.tsx";
import { placesOf, type ItemParts } from "../../screens/drive/item-screen.tsx";
import { useBackCloses } from "../back-guard.tsx";
import { useFocusInside } from "../focus-inside.ts";
import { PageFailure, PageSearch } from "../page-parts.tsx";
import { Segments } from "../segments.tsx";
import { PhoneBlank, PhoneListSkeleton } from "../states.tsx";
import { feel } from "../touch.ts";
import { useStops } from "../use-stops.ts";
import { CommentField } from "./comment-field.tsx";
import { commentLists, onlyOf, viewOf, type CommentChoice } from "./comment-shape.ts";
import { CommentThreadBlock } from "./comment-thread.tsx";

const unsent = "textarea:not(:placeholder-shown), .ph-cm-picked";
const searchFrom = 6;

function useFieldInView(scroller: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      const field = document.activeElement;
      if (field instanceof HTMLTextAreaElement && element.contains(field))
        (field.closest(".ph-cm-field") ?? field).scrollIntoView({ block: "nearest" });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [scroller]);
}

function NewComment({ parts, onSent }: { parts: ItemParts; onSent: (commentId: string) => void }) {
  const { t } = useI18n();
  const { item, comments } = parts;
  const { focus } = comments;
  const { add } = useCommentActions(item.id);
  const places = placesOf(focus);
  const pending = focus.passage;
  const send = async (body: string, mentions: string[], files: File[]) => {
    try {
      const created = await add({ body, parentId: null, ...pending, mentions, files });
      focus.onDropPassage();
      onSent(created.id);
      return true;
    } catch {
      return false;
    }
  };
  return (
    <>
      {pending ? (
        <p className="ph-cm-pending">
          <mark className="ph-cut">{pendingLabel(pending, places, t)}</mark>
          <button
            type="button"
            className="ph-hit"
            aria-label={t(dropLabel(pending, item.kind))}
            onClick={() => {
              feel("tap");
              focus.onDropPassage();
            }}
          >
            <XIcon size={16} weight="bold" aria-hidden="true" />
          </button>
        </p>
      ) : null}
      <CommentField
        itemId={item.id}
        inputRef={focus.composerRef}
        label={t(places.design && !pending ? "drive.comments.placeholderDesign" : "drive.comments.placeholder")}
        failure={t("drive.comments.sendFailed")}
        onSend={send}
      />
    </>
  );
}

function Conversations({
  parts,
  threads,
  canComment,
  onShow,
}: {
  parts: ItemParts;
  threads: readonly CommentThread[];
  canComment: boolean;
  onShow: (commentId: string) => void;
}) {
  const { t, number } = useI18n();
  const { item, me, comments } = parts;
  const { focus, filtering } = comments;
  const places = placesOf(focus);
  const { frameNames } = places;
  const [view, setView] = useState<DesignCommentsView>("open");
  const [allShownFor, setAllShownFor] = useState<string | null>(null);
  const [followed, setFollowed] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const body = useRef<HTMLDivElement>(null);
  useFieldInView(body);
  const conversations = designConversations(threads);
  const focused = conversations.find((thread) => thread.comment.id === focus.focused) ?? null;
  if (focus.focused !== followed) {
    setFollowed(focus.focused);
    if (focused) setView(threadClosed(focused, frameNames) ? "resolved" : "open");
  }
  const offered = filtersFor(conversations, me.id);
  const filter = designFilterShown(filtering.filter, offered);
  const query = filter.query.trim();
  const choice: CommentChoice = filter.only ?? view;
  const row = focus.passage && "row" in focus.passage ? rowKeyOf(focus.passage.row) : null;
  const onRow = (thread: CommentThread) => !!thread.comment.row && rowKeyOf(thread.comment.row) === row;
  const rowScoped = row !== null && allShownFor !== row;
  const matching = (only: DesignCommentsOnly | null) =>
    designThreadsMatching(conversations, { ...filter, only }, me.id, (thread) =>
      designThreadText(thread, places, me, t),
    );
  const found = (only: DesignCommentsOnly | null) => (rowScoped ? matching(only).filter(onRow) : matching(only));
  const all = found(null);
  const shown = new Set(found(filter.only));
  if (focused) shown.add(focused);
  const lists = commentLists(
    conversations.filter((thread) => shown.has(thread)),
    choice,
    frameNames,
  );
  const choices = [
    {
      value: "open" as const,
      label: t("drive.comments.viewOpen"),
      count: number(designThreadsIn(all, "open", frameNames).length),
    },
    {
      value: "resolved" as const,
      label: t("drive.comments.viewResolved"),
      count: number(designThreadsIn(all, "resolved", frameNames).length),
    },
    ...(["mentions", "mine"] as const)
      .filter((only) => offered[only])
      .map((only) => ({ value: only, label: t(filterLabel[only]), count: number(found(only).length) })),
  ];
  const pick = (next: CommentChoice) => {
    setView(viewOf(next) ?? view);
    filtering.onFilter({ ...filter, only: onlyOf(next) });
  };
  const search = (text: string) => filtering.onFilter({ ...filter, query: text });
  const showSent = (commentId: string) => {
    setSent(commentId);
    setView("open");
    filtering.onFilter(noDesignCommentsFilter);
  };
  const emptyText = (): MessageKey => {
    if (query && filter.only) return "phoneScreens.item.comments.noMatch";
    if (rowScoped && !query) return "drive.comments.rowEmpty";
    return emptyMessage(view, filter);
  };
  const block = (thread: CommentThread) => (
    <CommentThreadBlock
      key={thread.comment.id}
      thread={thread}
      places={places}
      item={item}
      me={me}
      canComment={canComment}
      on={thread === focused}
      brought={thread === focused || thread.comment.id === sent}
      onShow={() => onShow(thread.comment.id)}
    />
  );
  return (
    <>
      <div className="ph-cm-filters">
        <div className="ph-cm-choices">
          <Segments label={t("drive.comments.viewLabel")} options={choices} value={choice} onPick={pick} />
        </div>
        {row !== null ? (
          <button
            type="button"
            className="ph-chip"
            aria-pressed={rowScoped}
            onClick={() => {
              feel("pick");
              setAllShownFor(rowScoped ? row : null);
            }}
          >
            {t("drive.comments.scopeRow", { count: number(matching(filter.only).filter(onRow).length) })}
          </button>
        ) : null}
        {conversations.length >= searchFrom || query ? (
          <PageSearch label={t("drive.comments.search")} value={filter.query} onChange={search} />
        ) : null}
      </div>
      <div ref={body} className="ph-sheet-body">
        {lists.open.length + lists.resolved.length === 0 ? (
          <PhoneBlank
            icon={
              query ? <MagnifyingGlassIcon size={30} weight="bold" /> : <ChatCenteredTextIcon size={30} weight="bold" />
            }
            title={t(emptyText(), { query })}
          >
            {query ? (
              <button type="button" className="ph-bt" onClick={() => search("")}>
                {t("drive.comments.clearSearch")}
              </button>
            ) : null}
          </PhoneBlank>
        ) : null}
        {lists.open.length > 0 ? <ol className="ph-cm-list">{lists.open.map(block)}</ol> : null}
        {lists.resolved.length > 0 ? (
          <>
            {filter.only ? <h3 className="ph-cm-group">{t("drive.comments.viewResolved")}</h3> : null}
            <ol className="ph-cm-list">{lists.resolved.map(block)}</ol>
          </>
        ) : null}
      </div>
      <div className="ph-sheet-foot">
        {canComment ? (
          <NewComment parts={parts} onSent={showSent} />
        ) : (
          <p className="ph-cm-note">{t("drive.comments.readOnly")}</p>
        )}
      </div>
    </>
  );
}

export function CommentsSheet({ parts, onClose }: { parts: ItemParts; onClose: () => void }) {
  const { t } = useI18n();
  const { item, comments: held } = parts;
  const { focus } = held;
  const root = useRef<HTMLElement>(null);
  const titleId = useId();
  const comments = useDriveComments(item.id, true);
  const holds = useCallback(() => Boolean(root.current?.querySelector(unsent)), []);
  const stops = useStops({ root, first: focus.focused && !focus.passage ? "half" : "full", holds, onClose });
  const { stop, leaving, close, turn, settleAt, drag } = stops;
  const letGo = useCallback(() => {
    if (!holds()) close();
  }, [holds, close]);
  useBackCloses(!leaving, close);
  useFocusInside(!leaving, root, letGo);
  const growToWrite = (event: FocusEvent<HTMLElement>) => {
    if (event.target instanceof HTMLTextAreaElement && event.currentTarget.contains(event.target)) settleAt("full");
  };
  return createPortal(
    <div className="ph-layer ph-cm-layer" data-state={leaving ? "closed" : "open"} data-stop={stop}>
      <div className="ph-dim" aria-hidden="true" onClick={letGo} />
      <section
        ref={root}
        className="ph-sheet ph-cm"
        data-stop={stop}
        role="dialog"
        aria-modal={stop === "full"}
        aria-labelledby={titleId}
        tabIndex={-1}
        onFocus={growToWrite}
      >
        <div className="ph-sheet-head" {...drag}>
          <button
            type="button"
            className="ph-grab-bar"
            aria-expanded={stop === "full"}
            aria-label={t("phoneScreens.item.comments.whole")}
            onClick={turn}
          >
            <span className="ph-grab" aria-hidden="true" />
          </button>
          <div className="ph-sheet-title">
            <h2 id={titleId} className="ph-grow">
              {t("drive.comments.tab")}
            </h2>
            <button type="button" className="ph-hit" aria-label={t("drive.comments.close")} onClick={close}>
              <span className="ph-round">
                <XIcon size={18} weight="bold" aria-hidden="true" />
              </span>
            </button>
          </div>
        </div>
        {comments.data ? (
          <Conversations
            parts={parts}
            threads={threadsOf(comments.data.comments)}
            canComment={comments.data.canComment}
            onShow={(commentId) => {
              settleAt("half");
              focus.onFocus(commentId);
            }}
          />
        ) : (
          <div className="ph-sheet-body">
            {comments.error ? (
              <PageFailure text={t("drive.comments.loadFailed")} onRetry={() => void comments.refetch()} />
            ) : (
              <PhoneListSkeleton label={t("phoneScreens.item.comments.loading")} count={3} />
            )}
          </div>
        )}
      </section>
    </div>,
    document.body,
  );
}
