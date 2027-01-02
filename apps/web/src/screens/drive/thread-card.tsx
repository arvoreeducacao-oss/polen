import { DotsThreeIcon, XIcon } from "@phosphor-icons/react";
import { ArrowCounterClockwiseIcon, CheckCircleIcon, PencilSimpleIcon, TrashIcon } from "../../components/icons.tsx";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { DriveComment, DriveFrameAnchor, DriveItem, DriveMe } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { useCommentImage } from "./api.ts";
import type { CommentThread } from "./comment-threads.ts";
import { authorOf, CommentFace, CommentText, Composer, Failure, useCommentActions } from "./comments.tsx";

export function useCommentImageUrl(itemId: string, commentId: string, position: number) {
  const image = useCommentImage(itemId, commentId, position);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!image.data) return;
    const next = URL.createObjectURL(image.data);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [image.data]);
  return { url, failed: image.error !== null };
}

export function CommentImage({
  itemId,
  comment,
  position,
}: {
  itemId: string;
  comment: DriveComment;
  position: number;
}) {
  const { t } = useI18n();
  const { url, failed } = useCommentImageUrl(itemId, comment.id, position);
  if (failed) return <span className="drive-card-image failed">{t("drive.comments.imageFailed")}</span>;
  if (!url) return <span className="drive-card-image loading" aria-hidden="true" />;
  return (
    <a className="drive-card-image" href={url} target="_blank" rel="noreferrer">
      <img src={url} alt={t("drive.comments.imageAlt", { number: position + 1 })} />
    </a>
  );
}

type CardMenu = { commentId: string; top: number; canEdit: boolean; canDelete: boolean };

function CardEntry({
  comment,
  item,
  me,
  menuOpen,
  editing,
  asking,
  onMenu,
  onEditDone,
  onAskDone,
}: {
  comment: DriveComment;
  item: DriveItem;
  me: DriveMe;
  menuOpen: boolean;
  editing: boolean;
  asking: boolean;
  onMenu: (button: HTMLElement, canEdit: boolean, canDelete: boolean) => void;
  onEditDone: () => void;
  onAskDone: () => void;
}) {
  const { t, relativeTime } = useI18n();
  const { remove, edit } = useCommentActions(item.id);
  const [failed, setFailed] = useState<"drive.comments.deleteFailed" | "drive.comments.editFailed" | null>(null);
  const canEdit = !comment.deleted && comment.mine;
  const canDelete = !comment.deleted && (comment.mine || item.access.owner);
  const author = authorOf(comment, me, t);
  const erase = async () => {
    setFailed(null);
    try {
      await remove(comment.id);
    } catch {
      setFailed("drive.comments.deleteFailed");
    }
    onAskDone();
  };
  const save = async (body: string, mentions: string[]) => {
    setFailed(null);
    try {
      await edit(comment.id, body, mentions);
      onEditDone();
      return true;
    } catch {
      setFailed("drive.comments.editFailed");
      return false;
    }
  };
  return (
    <div className="drive-card-entry">
      <CommentFace comment={comment} />
      <div className="drive-card-text">
        <div className="drive-card-who">
          <b>{author}</b>
          <span className="sub2">{relativeTime(comment.createdAt)}</span>
          {canEdit || canDelete ? (
            <button
              type="button"
              className={`ib drive-card-more${menuOpen ? " on" : ""}`}
              aria-label={t("drive.comments.more")}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={(event) => onMenu(event.currentTarget, canEdit, canDelete)}
            >
              <DotsThreeIcon size={16} weight="bold" />
            </button>
          ) : null}
        </div>
        {comment.deleted ? (
          <p className="drive-card-body sub2">{t("drive.comments.deleted")}</p>
        ) : editing ? (
          <Composer
            itemId={item.id}
            autoFocus
            rows={1}
            placeholder={t("drive.comments.edit")}
            sendLabel={t("drive.comments.save")}
            initialText={comment.body ?? ""}
            initialMentions={comment.mentions ?? []}
            onSend={save}
            onCancel={onEditDone}
          />
        ) : (
          <p className="drive-card-body">
            <CommentText body={comment.body ?? ""} mentions={comment.mentions ?? []} me={me.id} />
            {comment.edited ? <span className="sub2"> {t("drive.comments.edited")}</span> : null}
          </p>
        )}
        {!comment.deleted && comment.images && comment.images.length > 0 ? (
          <span className="drive-card-images">
            {comment.images.map((image) => (
              <CommentImage key={image.position} itemId={item.id} comment={comment} position={image.position} />
            ))}
          </span>
        ) : null}
        {asking ? (
          <span className="drive-card-ask" role="group" aria-label={t("drive.comments.deleteAsk")}>
            <span className="sub2">{t("drive.comments.deleteAsk")}</span>
            <span className="drive-card-ask-actions">
              <button type="button" className="btn sm g" onClick={onAskDone}>
                {t("drive.comments.cancel")}
              </button>
              <button type="button" className="btn sm danger" onClick={() => void erase()}>
                {t("drive.comments.delete")}
              </button>
            </span>
          </span>
        ) : null}
        {failed ? <Failure message={failed} /> : null}
      </div>
    </div>
  );
}

export function ThreadCard({
  thread,
  item,
  me,
  canComment,
  frameLabel,
  before = null,
  actions = null,
  onClose,
}: {
  thread: CommentThread;
  item: DriveItem;
  me: DriveMe;
  canComment: boolean;
  frameLabel: string | null;
  before?: ReactNode;
  actions?: ReactNode;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const { add, resolve } = useCommentActions(item.id);
  const [failed, setFailed] = useState<"drive.comments.sendFailed" | "drive.comments.resolveFailed" | null>(null);
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState<CardMenu | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [askingId, setAskingId] = useState<string | null>(null);
  const cardRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const lastEntry = thread.replies.at(-1)?.id ?? thread.comment.id;
  useLayoutEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [lastEntry]);
  const openMenu = (commentId: string, button: HTMLElement, canEdit: boolean, canDelete: boolean) => {
    if (menu?.commentId === commentId) {
      setMenu(null);
      return;
    }
    const card = cardRef.current?.getBoundingClientRect();
    const top = card ? button.getBoundingClientRect().top - card.top - 4 : 0;
    setMenu({ commentId, top, canEdit, canDelete });
  };
  const resolved = Boolean(thread.comment.resolved);
  const canResolve = canComment && !thread.comment.deleted && thread.comment.kind !== "note";
  const toggle = async () => {
    setBusy(true);
    setFailed(null);
    try {
      await resolve(thread.comment.id, resolved);
      if (!resolved) onClose();
    } catch {
      setFailed("drive.comments.resolveFailed");
    } finally {
      setBusy(false);
    }
  };
  const reply = async (body: string, mentions: string[], files: File[]) => {
    setFailed(null);
    try {
      await add({ body, parentId: thread.comment.id, mentions, files });
      return true;
    } catch {
      setFailed("drive.comments.sendFailed");
      return false;
    }
  };
  return (
    <section
      ref={cardRef}
      className="drive-thread-card"
      aria-label={t("drive.comments.pin", { number: thread.pin ?? 0 })}
      onPointerDown={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key !== "Escape") return;
        if (menu) setMenu(null);
        else onClose();
      }}
    >
      <header className="drive-thread-card-head">
        <span className="drive-card-frame" title={frameLabel ?? t("drive.comments.frameGone")}>
          {frameLabel ?? t("drive.comments.frameGone")}
        </span>
        <span
          className="drive-cm-version num"
          title={t("drive.comments.versionHelp", { number: thread.comment.version })}
        >
          {t("drive.comments.version", { number: thread.comment.version })}
        </span>
        <span className="drive-card-space" />
        {actions}
        {canResolve ? (
          <button
            type="button"
            className={`ib${resolved ? "" : " resolve"}`}
            disabled={busy}
            aria-label={t(resolved ? "drive.comments.reopen" : "drive.comments.resolve")}
            title={t(resolved ? "drive.comments.reopen" : "drive.comments.resolve")}
            onClick={() => void toggle()}
          >
            {resolved ? <ArrowCounterClockwiseIcon size={16} /> : <CheckCircleIcon size={17} />}
          </button>
        ) : null}
        <button
          type="button"
          className="ib"
          aria-label={t("drive.comments.closeThread")}
          title={t("drive.comments.closeThread")}
          onClick={onClose}
        >
          <XIcon size={15} />
        </button>
      </header>
      {resolved && thread.comment.resolved ? (
        <p className="drive-card-resolved sub2">
          {t("drive.comments.resolvedBy", { name: thread.comment.resolved.by.name ?? t("drive.owner.someone") })}
        </p>
      ) : null}
      {before ? (
        <figure className="drive-card-before">
          <figcaption className="sub2">{t("drive.comments.before")}</figcaption>
          {typeof before === "string" ? <blockquote>{before}</blockquote> : before}
        </figure>
      ) : null}
      <div ref={listRef} className="drive-thread-card-body" onScroll={() => setMenu(null)}>
        {[thread.comment, ...thread.replies].map((comment) => (
          <CardEntry
            key={comment.id}
            comment={comment}
            item={item}
            me={me}
            menuOpen={menu?.commentId === comment.id}
            editing={editingId === comment.id}
            asking={askingId === comment.id}
            onMenu={(button, canEdit, canDelete) => openMenu(comment.id, button, canEdit, canDelete)}
            onEditDone={() => setEditingId(null)}
            onAskDone={() => setAskingId(null)}
          />
        ))}
      </div>
      {canComment && !thread.comment.deleted ? (
        <div className="drive-thread-card-reply">
          <Composer
            itemId={item.id}
            rows={1}
            attach
            placeholder={t("drive.comments.replyShort")}
            sendLabel={t("drive.comments.send")}
            onSend={reply}
          />
        </div>
      ) : null}
      {failed ? <Failure message={failed} /> : null}
      {menu ? (
        <span className="drive-card-menu" role="menu" style={{ top: menu.top }}>
          {menu.canEdit ? (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setEditingId(menu.commentId);
                setMenu(null);
              }}
            >
              <PencilSimpleIcon size={14} />
              {t("drive.comments.edit")}
            </button>
          ) : null}
          {menu.canDelete ? (
            <button
              type="button"
              role="menuitem"
              className="del"
              onClick={() => {
                setAskingId(menu.commentId);
                setMenu(null);
              }}
            >
              <TrashIcon size={14} />
              {t("drive.comments.delete")}
            </button>
          ) : null}
        </span>
      ) : null}
    </section>
  );
}

export function DraftCard({
  item,
  anchor,
  frameNumber,
  onSent,
  onCancel,
}: {
  item: DriveItem;
  anchor: DriveFrameAnchor;
  frameNumber: number;
  onSent: (commentId: string) => void;
  onCancel: () => void;
}) {
  const { t, number } = useI18n();
  const { add } = useCommentActions(item.id);
  const [failed, setFailed] = useState(false);
  const send = async (body: string, mentions: string[], files: File[]) => {
    setFailed(false);
    try {
      const created = await add({ body, parentId: null, frame: anchor, mentions, files });
      onSent(created.id);
      return true;
    } catch {
      setFailed(true);
      return false;
    }
  };
  return (
    <section
      className="drive-thread-card drive-draft-card"
      aria-label={t("drive.comments.commentFrame", { number: number(frameNumber) })}
      onPointerDown={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape") onCancel();
      }}
    >
      <Composer
        itemId={item.id}
        autoFocus
        attach
        placeholder={t("drive.comments.commentFrame", { number: number(frameNumber) })}
        sendLabel={t("drive.comments.send")}
        onSend={send}
      />
      {failed ? <Failure message="drive.comments.sendFailed" /> : null}
    </section>
  );
}

export function NoteCard({ note, item, me }: { note: DriveComment; item: DriveItem; me: DriveMe }) {
  const { t, relativeTime } = useI18n();
  const { remove } = useCommentActions(item.id);
  const [menuOpen, setMenuOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const [failed, setFailed] = useState(false);
  const canDelete = note.mine || item.access.owner;
  const [title = "", ...rest] = (note.body ?? "").split("\n");
  const detail = rest.join("\n").trim();
  const category = note.category ?? t("drive.comments.note");
  const erase = async () => {
    setFailed(false);
    try {
      await remove(note.id);
    } catch {
      setFailed(true);
    }
    setAsking(false);
  };
  return (
    <article
      className="design-note"
      aria-label={t("drive.comments.noteLabel", { category })}
      onPointerDown={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === "Escape") setMenuOpen(false);
      }}
    >
      <header className="design-note-head">
        <span className="design-note-category">{category}</span>
        <span className="drive-card-space" />
        {canDelete ? (
          <button
            type="button"
            className={`ib drive-card-more${menuOpen ? " on" : ""}`}
            aria-label={t("drive.comments.more")}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((open) => !open)}
          >
            <DotsThreeIcon size={16} weight="bold" />
          </button>
        ) : null}
      </header>
      {menuOpen ? (
        <span className="drive-card-menu design-note-menu" role="menu">
          <button
            type="button"
            role="menuitem"
            className="del"
            onClick={() => {
              setAsking(true);
              setMenuOpen(false);
            }}
          >
            <TrashIcon size={14} />
            {t("drive.comments.delete")}
          </button>
        </span>
      ) : null}
      <b className="design-note-title">{title}</b>
      {detail ? <p className="design-note-body">{detail}</p> : null}
      {note.images && note.images.length > 0 ? (
        <span className="drive-card-images">
          {note.images.map((image) => (
            <CommentImage key={image.position} itemId={item.id} comment={note} position={image.position} />
          ))}
        </span>
      ) : null}
      <footer className="design-note-by">
        {note.author || note.madeBy === "ai" ? <CommentFace comment={note} /> : null}
        <span>
          {authorOf(note, me, t)} · {relativeTime(note.createdAt)}
        </span>
      </footer>
      {asking ? (
        <span className="drive-card-ask" role="group" aria-label={t("drive.comments.deleteAsk")}>
          <span className="sub2">{t("drive.comments.deleteAsk")}</span>
          <span className="drive-card-ask-actions">
            <button type="button" className="btn sm g" onClick={() => setAsking(false)}>
              {t("drive.comments.cancel")}
            </button>
            <button type="button" className="btn sm danger" onClick={() => void erase()}>
              {t("drive.comments.delete")}
            </button>
          </span>
        </span>
      ) : null}
      {failed ? <Failure message="drive.comments.deleteFailed" /> : null}
    </article>
  );
}
