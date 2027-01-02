import { XIcon } from "@phosphor-icons/react";
import { PaperPlaneTiltIcon, PictureIcon, WarningCircleIcon } from "../../components/icons.tsx";
import { useQueryClient } from "@tanstack/react-query";
import { Fragment, useId, useMemo, useRef, type ReactNode, type RefObject } from "react";
import {
  maxDriveCommentChars,
  type DriveBlockAnchor,
  type DriveSlideAnchor,
  type DriveBoardAnchor,
  type DriveBoardPieceKind,
  type DriveCellAnchor,
  type DriveComment,
  type DriveCommentAnchor,
  type DriveCommentImageRef,
  type DriveCommentList,
  type DriveFilmAnchor,
  type DriveFrameAnchor,
  type DriveMe,
  type DriveMentionablePerson,
  type DrivePagePassage,
  type DrivePagePiece,
  type DriveRowAnchor,
  type DriveVideoAnchor,
} from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { useI18n } from "../../lib/i18n.tsx";
import { driveApi, driveKeys } from "./api.ts";
import { commentImageTypes, useCommentDraft, type PickedImage } from "./comment-draft.ts";
import type { LiveSlide, PassageTarget } from "./comment-threads.ts";
import { bodyParts, type PickedMention } from "./mentions.ts";
import { PersonAvatar } from "../../components/person-avatar.tsx";
import { Rastro } from "../../components/rastro.tsx";

export type CommentsFocus = {
  passage: PassageTarget | null;
  onDropPassage: () => void;
  focused: string | null;
  onFocus: (commentId: string) => void;
  onClearFocus: () => void;
  composerRef: RefObject<HTMLTextAreaElement | null>;
  liveRows?: ReadonlySet<string> | null;
  liveBlocks?: ReadonlyMap<string, string> | null;
  liveSlides?: ReadonlyMap<string, LiveSlide> | null;
  liveBoardPieces?: ReadonlyMap<string, DriveBoardPieceKind> | null;
  liveSheets?: ReadonlyMap<string, string> | null;
  liveScenes?: ReadonlyMap<string, number> | null;
  frameNames?: ReadonlyMap<string, string> | null;
};

export function useCommentActions(itemId: string) {
  const client = useQueryClient();
  const key = driveKeys.comments(itemId);
  const add = async (input: {
    body: string;
    parentId: string | null;
    anchor?: DriveCommentAnchor | null;
    page?: DrivePagePassage;
    pagePiece?: DrivePagePiece;
    row?: DriveRowAnchor;
    frame?: DriveFrameAnchor;
    block?: DriveBlockAnchor;
    slide?: DriveSlideAnchor;
    board?: DriveBoardAnchor;
    cells?: DriveCellAnchor;
    video?: DriveVideoAnchor;
    film?: DriveFilmAnchor;
    mentions: string[];
    files?: readonly File[];
  }) => {
    const { files = [], ...fields } = input;
    const images: DriveCommentImageRef[] = [];
    for (const file of files) images.push(await driveApi.uploadCommentImage(file));
    const created = await driveApi.addComment(itemId, images.length > 0 ? { ...fields, images } : fields);
    client.setQueryData<DriveCommentList>(key, (current) =>
      current ? { ...current, comments: [...current.comments, created] } : current,
    );
    void client.invalidateQueries({ queryKey: key });
    return created;
  };
  const remove = async (commentId: string) => {
    await driveApi.deleteComment(itemId, commentId);
    await client.invalidateQueries({ queryKey: key });
  };
  const replace = (updated: DriveComment) =>
    client.setQueryData<DriveCommentList>(key, (current) =>
      current
        ? { ...current, comments: current.comments.map((comment) => (comment.id === updated.id ? updated : comment)) }
        : current,
    );
  const resolve = async (commentId: string, reopen: boolean) => {
    replace(await driveApi.resolveComment(itemId, commentId, reopen));
    void client.invalidateQueries({ queryKey: key });
  };
  const edit = async (commentId: string, body: string, mentions: string[]) => {
    replace(await driveApi.editComment(itemId, commentId, { body, mentions }));
    void client.invalidateQueries({ queryKey: key });
  };
  return { add, remove, resolve, edit };
}

export function authorOf(comment: DriveComment, me: DriveMe, t: (key: MessageKey) => string): string {
  if (comment.madeBy === "ai") return t("drive.comments.aiAuthor");
  if (!comment.author) return t("drive.owner.someone");
  if (comment.author.id === me.id) return t("drive.owner.you");
  return comment.author.name ?? comment.author.email;
}

export function CommentFace({
  comment,
  className = "av",
}: {
  comment: Pick<DriveComment, "author" | "madeBy">;
  className?: string;
}) {
  if (comment.madeBy === "ai") {
    return (
      <span className={`${className} comment-face-brand`} aria-hidden="true">
        <Rastro size={16} />
      </span>
    );
  }
  if (!comment.author) {
    return (
      <span className={className} aria-hidden="true">
        ?
      </span>
    );
  }
  return (
    <PersonAvatar
      seed={comment.author.id}
      name={comment.author.name ?? comment.author.email}
      picture={comment.author.picture}
      className={className}
    />
  );
}

export function CommentText({
  body,
  mentions,
  me,
}: {
  body: string;
  mentions: NonNullable<DriveComment["mentions"]>;
  me: string;
}) {
  const parts = useMemo(() => bodyParts(body, mentions), [body, mentions]);
  return parts.map((part, index) =>
    "mention" in part ? (
      <span key={index} className={`drive-cm-at${part.mention.id === me ? " me" : ""}`} data-person={part.mention.id}>
        @{part.mention.name}
      </span>
    ) : (
      <Fragment key={index}>{part.text}</Fragment>
    ),
  );
}

function MentionList({
  listId,
  people,
  active,
  onPick,
}: {
  listId: string;
  people: DriveMentionablePerson[];
  active: number;
  onPick: (person: DriveMe) => void;
}) {
  const { t } = useI18n();
  return (
    <ul id={listId} className="drive-cm-mentions" role="listbox" aria-label={t("drive.comments.mentionList")}>
      {people.length === 0 ? (
        <li className="drive-cm-mention-none">{t("drive.comments.mentionNone")}</li>
      ) : (
        people.map((person, index) => (
          <li
            key={person.id}
            id={`${listId}-${index}`}
            role="option"
            aria-selected={index === active}
            className={`drive-cm-mention${index === active ? " on" : ""}`}
            onMouseDown={(event) => {
              event.preventDefault();
              onPick(person);
            }}
          >
            <PersonAvatar
              seed={person.id}
              name={person.name ?? person.email}
              picture={person.picture}
              className="av s"
            />
            <span className="drive-cm-mention-text">
              <span>{person.name ?? person.email}</span>
              {person.name ? <span className="drive-cm-mention-email">{person.email}</span> : null}
            </span>
          </li>
        ))
      )}
    </ul>
  );
}

function ImageStrip({ images, onRemove }: { images: readonly PickedImage[]; onRemove: (index: number) => void }) {
  const { t } = useI18n();
  return (
    <span className="drive-cm-compose-images">
      {images.map((image, index) => (
        <span key={image.url} className="drive-cm-compose-image">
          <img src={image.url} alt={t("drive.comments.imageAlt", { number: index + 1 })} />
          <button
            type="button"
            className="ib"
            aria-label={t("drive.comments.removeImage", { number: index + 1 })}
            title={t("drive.comments.removeImage", { number: index + 1 })}
            onClick={() => onRemove(index)}
          >
            <XIcon size={11} weight="bold" />
          </button>
        </span>
      ))}
    </span>
  );
}

export function Composer({
  itemId,
  placeholder,
  inputRef,
  onSend,
  onCancel,
  autoFocus = false,
  initialText = "",
  initialMentions = [],
  sendLabel,
  rows = 2,
  attach = false,
  extra,
}: {
  itemId: string;
  placeholder: string;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  onSend: (body: string, mentions: string[], images: File[]) => Promise<boolean>;
  onCancel?: () => void;
  autoFocus?: boolean;
  initialText?: string;
  initialMentions?: PickedMention[];
  sendLabel?: string;
  rows?: number;
  attach?: boolean;
  extra?: (text: string) => ReactNode;
}) {
  const { t } = useI18n();
  const listId = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const draft = useCommentDraft({ itemId, inputRef, initialText, initialMentions, attach, onSend, onCancel });
  const { text, images, refused, busy, open, options, active } = draft;
  return (
    <div className={`drive-cm-compose${images.length > 0 || refused ? " with-images" : ""}`}>
      {open ? <MentionList listId={listId} people={options} active={active} onPick={draft.pick} /> : null}
      {images.length > 0 ? <ImageStrip images={images} onRemove={draft.removeImage} /> : null}
      <textarea
        ref={draft.field}
        rows={rows}
        maxLength={maxDriveCommentChars}
        aria-label={placeholder}
        placeholder={placeholder}
        value={text}
        autoFocus={autoFocus}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && options.length > 0 ? `${listId}-${active}` : undefined}
        onChange={(event) => draft.change(event.target.value, event.target.selectionStart)}
        onSelect={(event) => draft.follow(event.currentTarget.value, event.currentTarget.selectionStart)}
        onBlur={draft.stopMention}
        onKeyDown={draft.onKeyDown}
        onPaste={draft.onPaste}
      />
      <div className="drive-cm-compose-actions">
        {attach ? (
          <>
            <input
              ref={fileRef}
              type="file"
              hidden
              multiple
              accept={commentImageTypes.join(",")}
              onChange={(event) => {
                draft.addImages([...(event.currentTarget.files ?? [])]);
                event.currentTarget.value = "";
              }}
            />
            <button
              type="button"
              className="ib drive-cm-attach"
              aria-label={t("drive.comments.attachImage")}
              title={t("drive.comments.attachImage")}
              disabled={busy || draft.full}
              onClick={() => fileRef.current?.click()}
            >
              <PictureIcon size={16} />
            </button>
          </>
        ) : null}
        {onCancel ? (
          <button type="button" className="btn sm g" onClick={onCancel}>
            {t("drive.comments.cancel")}
          </button>
        ) : null}
        {extra?.(text.trim())}
        <button
          type="button"
          className="ib drive-cm-send"
          aria-label={sendLabel ?? t("drive.comments.send")}
          title={sendLabel}
          disabled={busy || draft.empty}
          onClick={() => void draft.send()}
        >
          <PaperPlaneTiltIcon size={16} />
        </button>
      </div>
      {refused ? (
        <p className="help err drive-cm-compose-refused" role="alert">
          <WarningCircleIcon size={14} />
          {t("drive.comments.imageRefused")}
        </p>
      ) : null}
    </div>
  );
}

export function Failure({ message }: { message: MessageKey }) {
  const { t } = useI18n();
  return (
    <p className="help err" role="alert">
      <WarningCircleIcon size={14} />
      {t(message)}
    </p>
  );
}
