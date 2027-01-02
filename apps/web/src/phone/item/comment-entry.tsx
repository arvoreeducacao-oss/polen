import { DotsThreeIcon, ImageBrokenIcon } from "@phosphor-icons/react";
import { CopyIcon, PencilSimpleIcon, TrashIcon } from "../../components/icons.tsx";
import { useRef, useState, type ReactNode } from "react";
import type { DriveComment, DriveItem, DriveMe } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { authorOf, CommentFace, CommentText, useCommentActions } from "../../screens/drive/comments.tsx";
import { useCommentImageUrl } from "../../screens/drive/thread-card.tsx";
import { heldRowOf, ItemMenu, type HeldRow } from "../item-menu.tsx";
import { useRowTouch } from "../row-touch.ts";
import { Sheet } from "../sheet.tsx";
import { showToast } from "../toast.tsx";
import { feel } from "../touch.ts";
import { CommentField } from "./comment-field.tsx";

function Picture({ itemId, commentId, position }: { itemId: string; commentId: string; position: number }) {
  const { t } = useI18n();
  const { url, failed } = useCommentImageUrl(itemId, commentId, position);
  const [open, setOpen] = useState(false);
  const alt = t("drive.comments.imageAlt", { number: position + 1 });
  if (failed)
    return (
      <span className="ph-cm-picture gone">
        <ImageBrokenIcon size={20} weight="bold" aria-hidden="true" />
        {t("drive.comments.imageFailed")}
      </span>
    );
  if (!url) return <span className="ph-cm-picture skeleton" aria-hidden="true" />;
  return (
    <>
      <button
        type="button"
        className="ph-cm-picture"
        aria-haspopup="dialog"
        onClick={() => {
          feel("tap");
          setOpen(true);
        }}
      >
        <img src={url} alt={alt} />
      </button>
      {open ? (
        <Sheet title={alt} onClose={() => setOpen(false)}>
          <img className="ph-cm-large" src={url} alt="" />
        </Sheet>
      ) : null}
    </>
  );
}

function Pictures({ itemId, comment }: { itemId: string; comment: DriveComment }) {
  if (comment.deleted || !comment.images?.length) return null;
  return (
    <div className="ph-cm-pictures">
      {comment.images.map((image) => (
        <Picture key={image.position} itemId={itemId} commentId={comment.id} position={image.position} />
      ))}
    </div>
  );
}

function Written({
  comment,
  me,
  olderThan,
  end,
  children,
}: {
  comment: DriveComment;
  me: DriveMe;
  olderThan: number;
  end?: ReactNode;
  children?: ReactNode;
}) {
  const { t, relativeTime } = useI18n();
  const older = comment.parentId === null && comment.version < olderThan;
  return (
    <div className="ph-cm-entry">
      <CommentFace comment={comment} className="av" />
      <div className="ph-grow">
        <p className="ph-cm-who">
          <b className="ph-cut">{authorOf(comment, me, t)}</b>
          <span>{relativeTime(comment.createdAt)}</span>
          {older ? (
            <span>
              <span aria-hidden="true">{t("drive.comments.version", { number: comment.version })}</span>
              <span className="sr-only">{t("drive.comments.versionHelp", { number: comment.version })}</span>
            </span>
          ) : null}
        </p>
        {children ??
          (comment.deleted ? (
            <p className="ph-cm-text gone">{t("drive.comments.deleted")}</p>
          ) : (
            <p className="ph-cm-text">
              <CommentText body={comment.body ?? ""} mentions={comment.mentions ?? []} me={me.id} />
              {comment.edited ? <span className="ph-cm-edited"> {t("drive.comments.edited")}</span> : null}
            </p>
          ))}
      </div>
      {end}
    </div>
  );
}

function DeleteComment({ onDelete, onDone }: { onDelete: () => Promise<void>; onDone: () => void }) {
  const { t } = useI18n();
  const [state, setState] = useState<"idle" | "deleting" | "failed">("idle");
  const erase = async () => {
    setState("deleting");
    try {
      await onDelete();
      feel("done");
      onDone();
    } catch {
      feel("wrong");
      setState("failed");
    }
  };
  return (
    <>
      {state === "failed" ? (
        <p className="ph-error" role="alert">
          {t("drive.comments.deleteFailed")}
        </p>
      ) : null}
      <div className="ph-pair">
        <button type="button" className="ph-bt wide" data-first-focus onClick={onDone}>
          {t("drive.comments.cancel")}
        </button>
        <button
          type="button"
          className="ph-bt danger wide"
          disabled={state === "deleting"}
          onClick={() => void erase()}
        >
          {t("drive.comments.delete")}
        </button>
      </div>
    </>
  );
}

export function CommentEntry({ comment, item, me }: { comment: DriveComment; item: DriveItem; me: DriveMe }) {
  const { t } = useI18n();
  const { remove, edit } = useCommentActions(item.id);
  const row = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState<HeldRow | null>(null);
  const [step, setStep] = useState<"edit" | "delete" | null>(null);
  const canEdit = !comment.deleted && comment.mine;
  const canDelete = !comment.deleted && (comment.mine || item.access.owner);
  const body = comment.deleted ? "" : (comment.body ?? "");
  const hold = (element: Element) => setHeld(heldRowOf(element));
  const touch = useRowTouch({ onHold: comment.deleted ? undefined : hold });
  const save = async (text: string, mentions: string[]) => {
    try {
      await edit(comment.id, text, mentions);
      setStep(null);
      return true;
    } catch {
      return false;
    }
  };
  const copy = () => {
    void navigator.clipboard.writeText(body).then(
      () => {
        feel("done");
        showToast({ text: t("common.copied") });
      },
      () => feel("wrong"),
    );
  };
  if (step === "edit")
    return (
      <Written comment={comment} me={me} olderThan={item.currentVersion}>
        <CommentField
          itemId={item.id}
          label={t("drive.comments.edit")}
          failure={t("drive.comments.editFailed")}
          edits={{ text: body, mentions: comment.mentions ?? [] }}
          onSend={save}
          onCancel={() => setStep(null)}
        />
      </Written>
    );
  return (
    <div className="ph-cm-said">
      <div ref={row} {...touch}>
        <Written
          comment={comment}
          me={me}
          olderThan={item.currentVersion}
          end={
            canEdit || canDelete ? (
              <button
                type="button"
                className="ph-hit ph-cm-more"
                aria-label={t("drive.comments.more")}
                aria-haspopup="menu"
                onClick={() => {
                  feel("tap");
                  if (row.current) hold(row.current);
                }}
              >
                <DotsThreeIcon size={20} weight="bold" aria-hidden="true" />
              </button>
            ) : null
          }
        />
      </div>
      <Pictures itemId={item.id} comment={comment} />
      {held ? (
        <ItemMenu
          label={t("drive.comments.more")}
          row={held}
          className="ph-cm-lifted"
          side="end"
          lifted={<Written comment={comment} me={me} olderThan={item.currentVersion} />}
          entries={[
            { id: "copy", icon: CopyIcon, label: t("chat.copy"), disabled: !body.trim(), onSelect: copy },
            ...(canEdit
              ? [
                  {
                    id: "edit",
                    icon: PencilSimpleIcon,
                    label: t("drive.comments.edit"),
                    onSelect: () => setStep("edit"),
                  },
                ]
              : []),
            ...(canDelete
              ? [
                  {
                    id: "delete",
                    icon: TrashIcon,
                    label: t("drive.comments.delete"),
                    danger: true,
                    apart: true,
                    onSelect: () => setStep("delete"),
                  },
                ]
              : []),
          ]}
          onClose={() => setHeld(null)}
        />
      ) : null}
      {step === "delete" ? (
        <Sheet
          title={t("phoneScreens.item.comments.deleteTitle")}
          sub={t("phoneScreens.item.comments.deleteHelp")}
          onClose={() => setStep(null)}
        >
          {(close) => <DeleteComment onDelete={() => remove(comment.id)} onDone={close} />}
        </Sheet>
      ) : null}
    </div>
  );
}
