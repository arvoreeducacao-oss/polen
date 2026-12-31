import { useEffect, useRef, useState } from "react";
import type { DriveItem, DriveMe } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import type { CommentThread } from "../../screens/drive/comment-threads.ts";
import { useCommentActions } from "../../screens/drive/comments.tsx";
import { waitsOnPerson } from "../../screens/drive/design-comment-filter.ts";
import { beforeOf, placeLabel, slideBeforeOf, type CommentPlaces } from "../../screens/drive/design-comments.tsx";
import { SlideBefore } from "../../screens/drive/slide-before.tsx";
import { feel } from "../touch.ts";
import { CommentEntry } from "./comment-entry.tsx";
import { CommentField } from "./comment-field.tsx";
import { aboutWhole, leadsToPlace, quotedWords } from "./comment-shape.ts";

function usePlaceName(thread: CommentThread, places: CommentPlaces, item: DriveItem): string {
  const { t } = useI18n();
  const words = quotedWords(thread, places);
  if (words !== null) return t("phoneScreens.item.comments.quote", { quote: words });
  if (aboutWhole(thread) && !places.design)
    return t(item.kind === "conversation" ? "phoneScreens.item.comments.onChat" : "phoneScreens.item.comments.onFile");
  return placeLabel(thread, places, t);
}

function Before({ thread, places, item }: { thread: CommentThread; places: CommentPlaces; item: DriveItem }) {
  const { t } = useI18n();
  const words = beforeOf(thread, places);
  const slide = words === null ? slideBeforeOf(thread, places) : null;
  if (words === null && !slide) return null;
  return (
    <figure className="ph-cm-before">
      <figcaption>{t("drive.comments.before")}</figcaption>
      {slide ? (
        <SlideBefore itemId={item.id} version={thread.comment.version} anchor={slide} />
      ) : (
        <blockquote>{words}</blockquote>
      )}
    </figure>
  );
}

export function CommentThreadBlock({
  thread,
  places,
  item,
  me,
  canComment,
  on,
  brought,
  onShow,
}: {
  thread: CommentThread;
  places: CommentPlaces;
  item: DriveItem;
  me: DriveMe;
  canComment: boolean;
  on: boolean;
  brought: boolean;
  onShow: () => void;
}) {
  const { t } = useI18n();
  const { add, resolve } = useCommentActions(item.id);
  const root = useRef<HTMLLIElement>(null);
  const [resolving, setResolving] = useState<"idle" | "busy" | "failed">("idle");
  const { comment } = thread;
  const resolved = comment.resolved ?? null;
  const name = usePlaceName(thread, places, item);
  useEffect(() => {
    if (brought) root.current?.scrollIntoView({ block: "start" });
  }, [brought]);
  const toggle = async () => {
    setResolving("busy");
    try {
      await resolve(comment.id, resolved !== null);
      feel("done");
      setResolving("idle");
    } catch {
      feel("wrong");
      setResolving("failed");
    }
  };
  const reply = async (body: string, mentions: string[], files: File[]) => {
    try {
      await add({ body, parentId: comment.id, mentions, files });
      return true;
    } catch {
      return false;
    }
  };
  return (
    <li ref={root} className="ph-cm-thread" aria-current={on ? "true" : undefined}>
      <div className="ph-cm-head">
        {leadsToPlace(thread, places) ? (
          <button
            type="button"
            className="ph-cm-place"
            onClick={() => {
              feel("tap");
              onShow();
            }}
          >
            <span className="sr-only">{t("phoneScreens.item.comments.show")} </span>
            <mark>{name}</mark>
          </button>
        ) : (
          <span className="ph-cm-place">{name}</span>
        )}
        {waitsOnPerson(thread, me.id) ? (
          <span className="ph-cm-waits" title={t("drive.comments.waitingOnYou")}>
            <span className="sr-only">{t("drive.comments.waitingOnYou")}</span>
          </span>
        ) : null}
        {canComment && !comment.deleted ? (
          <button type="button" className="ph-cm-act" disabled={resolving === "busy"} onClick={() => void toggle()}>
            {t(resolved ? "drive.comments.reopen" : "drive.comments.resolve")}
          </button>
        ) : null}
      </div>
      {resolving === "failed" ? (
        <p className="ph-cm-wrong" role="alert">
          {t("drive.comments.resolveFailed")}
        </p>
      ) : null}
      {resolved ? (
        <p className="ph-cm-resolved">
          {t("drive.comments.resolvedBy", { name: resolved.by.name ?? t("drive.owner.someone") })}
        </p>
      ) : null}
      <Before thread={thread} places={places} item={item} />
      {[comment, ...thread.replies].map((entry) => (
        <CommentEntry key={entry.id} comment={entry} item={item} me={me} />
      ))}
      {canComment && !comment.deleted ? (
        <div className="ph-cm-reply">
          <CommentField
            itemId={item.id}
            label={t("drive.comments.replyShort")}
            failure={t("drive.comments.sendFailed")}
            onSend={reply}
          />
        </div>
      ) : null}
    </li>
  );
}
