import { ArrowUUpLeftIcon, XIcon } from "@phosphor-icons/react";
import { EraserIcon, SparkleIcon } from "../../../../components/icons.tsx";
import type { DriveFilmAnchor, DriveVideoAnchor } from "@polen/shared";
import { brand } from "@polen/shared/brand";
import { useState, type KeyboardEvent } from "react";
import { useI18n } from "../../../../lib/i18n.tsx";
import { Composer, Failure, useCommentActions } from "../../../drive/comments.tsx";
import { ThreadCard } from "../../../drive/thread-card.tsx";
import { videoTime } from "./time.ts";
import type { CommentThread } from "../../../drive/comment-threads.ts";
import type { VideoComments } from "./video-comments.ts";
import "../../../drive/drive.css";

export type MomentPlace = { video: DriveVideoAnchor } | { film: DriveFilmAnchor };

export function DraftDock({
  itemId,
  place,
  hint,
  away,
  onBack,
  onUndo,
  onClear,
  onSent,
  onCancel,
  onAsk,
}: {
  itemId: string;
  place: MomentPlace;
  hint: string;
  away: boolean;
  onBack: () => void;
  onUndo: () => void;
  onClear: () => void;
  onSent: () => void;
  onCancel: () => void;
  onAsk: ((text: string) => void) | null;
}) {
  const { t } = useI18n();
  const { add } = useCommentActions(itemId);
  const [failed, setFailed] = useState(false);
  const anchor = "video" in place ? place.video : place.film;
  const time = videoTime(anchor.at);
  const drawn = anchor.mark.length > 0;

  const send = async (body: string, mentions: string[], files: File[]) => {
    setFailed(false);
    try {
      await add({ body, parentId: null, ...place, mentions, files });
      onSent();
      return true;
    } catch {
      setFailed(true);
      return false;
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    event.stopPropagation();
    if (event.key === "Escape") onCancel();
    const written = event.target instanceof HTMLTextAreaElement && event.target.value !== "";
    if (written || event.shiftKey || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "z") return;
    event.preventDefault();
    onUndo();
  };

  return (
    <section className="video-dock video-draft" aria-label={t("video.commentAt", { time })} onKeyDown={onKeyDown}>
      <header className="video-dock-head">
        {away ? (
          <button type="button" className="video-dock-time back" onClick={onBack}>
            {t("video.backToMoment", { time })}
          </button>
        ) : (
          <span className="video-dock-time">{time}</span>
        )}
        <span className="video-dock-scene">{"video" in place ? place.video.title : null}</span>
        <button
          type="button"
          className="ib"
          aria-label={t("video.undoStroke")}
          title={t("video.undoStroke")}
          disabled={!drawn}
          onClick={onUndo}
        >
          <ArrowUUpLeftIcon size={16} weight="bold" />
        </button>
        <button
          type="button"
          className="ib"
          aria-label={t("video.clearDrawing")}
          title={t("video.clearDrawing")}
          disabled={!drawn}
          onClick={onClear}
        >
          <EraserIcon size={16} weight="bold" />
        </button>
        <button
          type="button"
          className="ib"
          aria-label={t("video.cancelComment")}
          title={t("video.cancelComment")}
          onClick={onCancel}
        >
          <XIcon size={16} weight="bold" />
        </button>
      </header>
      <Composer
        itemId={itemId}
        autoFocus
        attach
        rows={1}
        placeholder={hint}
        sendLabel={t("drive.comments.send")}
        onSend={send}
        {...(onAsk
          ? {
              extra: (text: string) => (
                <button type="button" className="btn sm video-dock-ask" onClick={() => onAsk(text)}>
                  <SparkleIcon size={14} />
                  {t("video.askPolen", { brand: brand.name })}
                </button>
              ),
            }
          : {})}
      />
      {failed ? <Failure message="drive.comments.sendFailed" /> : null}
    </section>
  );
}

export function ThreadDock({
  comments,
  thread,
  label,
  onAsk,
}: {
  comments: Pick<VideoComments, "item" | "me" | "canComment" | "onFocus">;
  thread: CommentThread;
  label: string;
  onAsk: ((text: string) => void) | null;
}) {
  const { t } = useI18n();
  const askLabel = t("video.askPolen", { brand: brand.name });
  return (
    <div className="video-dock video-thread">
      <ThreadCard
        thread={thread}
        item={comments.item}
        me={comments.me}
        canComment={comments.canComment}
        frameLabel={label}
        onClose={() => comments.onFocus(null)}
        actions={
          onAsk && thread.comment.body ? (
            <button
              type="button"
              className="ib"
              aria-label={askLabel}
              title={askLabel}
              onClick={() => onAsk(thread.comment.body ?? "")}
            >
              <SparkleIcon size={16} />
            </button>
          ) : null
        }
      />
    </div>
  );
}
