import { ArrowUpIcon, CheckIcon, XIcon } from "@phosphor-icons/react";
import { MicrophoneIcon, MicrophoneSlashIcon, PictureIcon } from "../../components/icons.tsx";
import { useId, useRef, useState, type RefObject } from "react";
import { maxDriveCommentChars, type DriveMentionablePerson } from "@polen/shared";
import { PersonAvatar } from "../../components/person-avatar.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { commentImageTypes, useCommentDraft, type PickedImage } from "../../screens/drive/comment-draft.ts";
import type { PickedMention } from "../../screens/drive/mentions.ts";
import { useDictation } from "../../screens/work/voice/use-dictation.ts";
import { useWriting } from "../composer/composer-open.ts";
import { DictationBar } from "../composer/dictation-bar.tsx";
import { showToast } from "../toast.tsx";
import { feel, touchKeyboard } from "../touch.ts";

const keepFocus = (event: { preventDefault: () => void }) => event.preventDefault();

function Pictures({ images, onRemove }: { images: readonly PickedImage[]; onRemove: (index: number) => void }) {
  const { t } = useI18n();
  return (
    <ul className="ph-cm-pictures">
      {images.map((image, index) => (
        <li key={image.url} className="ph-cm-picked">
          <img src={image.url} alt={t("drive.comments.imageAlt", { number: index + 1 })} />
          <button
            type="button"
            className="ph-hit"
            aria-label={t("drive.comments.removeImage", { number: index + 1 })}
            onMouseDown={keepFocus}
            onClick={() => {
              feel("tap");
              onRemove(index);
            }}
          >
            <span className="ph-cm-off">
              <XIcon size={12} weight="bold" aria-hidden="true" />
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function People({
  listId,
  people,
  active,
  onPick,
}: {
  listId: string;
  people: readonly DriveMentionablePerson[];
  active: number;
  onPick: (person: DriveMentionablePerson) => void;
}) {
  const { t } = useI18n();
  return (
    <ul
      id={listId}
      className="ph-cm-people"
      role="listbox"
      aria-label={t("drive.comments.mentionList")}
      onMouseDown={keepFocus}
    >
      {people.length === 0 ? <li className="ph-cm-nobody">{t("drive.comments.mentionNone")}</li> : null}
      {people.map((person, index) => (
        <li
          key={person.id}
          id={`${listId}-${index}`}
          role="option"
          aria-selected={index === active}
          className="ph-cm-person"
          onClick={() => {
            feel("pick");
            onPick(person);
          }}
        >
          <PersonAvatar seed={person.id} name={person.name ?? person.email} picture={person.picture} className="av" />
          <span className="ph-grow">
            <span className="ph-cut">{person.name ?? person.email}</span>
            {person.name ? <span className="ph-cm-email ph-cut">{person.email}</span> : null}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function CommentField({
  itemId,
  label,
  failure,
  inputRef,
  edits,
  onSend,
  onCancel,
}: {
  itemId: string;
  label: string;
  failure: string;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  edits?: { text: string; mentions: PickedMention[] };
  onSend: (body: string, mentions: string[], images: File[]) => Promise<boolean>;
  onCancel?: () => void;
}) {
  const { t } = useI18n();
  const listId = useId();
  const [breaksLine] = useState(touchKeyboard);
  const [failed, setFailed] = useState(false);
  const pictures = useRef<HTMLInputElement>(null);
  const writing = useWriting();
  const attach = edits === undefined;
  const draft = useCommentDraft({
    itemId,
    inputRef,
    initialText: edits?.text,
    initialMentions: edits?.mentions,
    attach,
    returnBreaksLine: breaksLine,
    onCancel,
    onSend: async (body, mentions, images) => {
      feel("tap");
      setFailed(false);
      const sent = await onSend(body, mentions, images);
      if (!sent) {
        feel("wrong");
        setFailed(true);
      }
      return sent;
    },
  });
  const dictation = useDictation({ onText: draft.append });
  const dictating = dictation.phase !== "idle";
  const open = writing.writing || !draft.empty || draft.refused || !attach;
  const dictate = () => {
    if (!dictation.available) {
      feel("wrong");
      showToast({ text: dictation.label });
      return;
    }
    feel("hold");
    draft.field.current?.blur();
    dictation.toggle();
  };
  return (
    <div className="ph-cm-field" data-open={open} aria-busy={draft.busy}>
      {draft.images.length > 0 ? <Pictures images={draft.images} onRemove={draft.removeImage} /> : null}
      {dictating ? <DictationBar dictation={dictation} /> : null}
      <div className="ph-cm-line" hidden={dictating}>
        <textarea
          ref={draft.field}
          rows={1}
          maxLength={maxDriveCommentChars}
          value={draft.text}
          autoFocus={edits !== undefined}
          enterKeyHint={breaksLine ? "enter" : "send"}
          placeholder={label}
          aria-label={label}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={draft.open}
          aria-controls={draft.open ? listId : undefined}
          aria-activedescendant={draft.open && draft.options.length > 0 ? `${listId}-${draft.active}` : undefined}
          onFocus={writing.onFocus}
          onBlur={() => {
            writing.onBlur();
            draft.stopMention();
          }}
          onChange={(event) => draft.change(event.target.value, event.target.selectionStart)}
          onSelect={(event) => draft.follow(event.currentTarget.value, event.currentTarget.selectionStart)}
          onKeyDown={draft.onKeyDown}
          onPaste={draft.onPaste}
        />
        {draft.open ? (
          <People listId={listId} people={draft.options} active={draft.active} onPick={draft.pick} />
        ) : null}
        <div className="ph-cm-tools">
          {attach && open ? (
            <>
              <input
                ref={pictures}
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
                className="ph-hit"
                aria-label={t("drive.comments.attachImage")}
                disabled={draft.busy || draft.full}
                onMouseDown={keepFocus}
                onClick={() => {
                  feel("tap");
                  pictures.current?.click();
                }}
              >
                <PictureIcon size={22} weight="bold" aria-hidden="true" />
              </button>
            </>
          ) : null}
          {onCancel ? (
            <button type="button" className="ph-cm-act quiet" onMouseDown={keepFocus} onClick={onCancel}>
              {t("drive.comments.cancel")}
            </button>
          ) : null}
          <span className="ph-grow" />
          <button
            type="button"
            className="ph-hit ph-cm-mic"
            aria-label={t("composer.dictate")}
            aria-disabled={!dictation.available}
            onMouseDown={keepFocus}
            onClick={dictate}
          >
            <MicrophoneIcon size={22} weight="bold" aria-hidden="true" />
          </button>
          {open ? (
            <button
              type="button"
              className="ph-send go"
              aria-label={t(edits ? "drive.comments.save" : "drive.comments.send")}
              disabled={draft.busy || draft.empty}
              onMouseDown={keepFocus}
              onClick={() => void draft.send()}
            >
              {edits ? (
                <CheckIcon size={22} weight="bold" aria-hidden="true" />
              ) : (
                <ArrowUpIcon size={22} weight="bold" aria-hidden="true" />
              )}
            </button>
          ) : null}
        </div>
      </div>
      {dictation.problem ? (
        <div className="ph-box-note wrong" role="alert">
          <MicrophoneSlashIcon size={16} weight="bold" aria-hidden="true" />
          <span className="ph-grow">{dictation.label}</span>
          <button type="button" className="ph-hit" aria-label={t("common.close")} onClick={dictation.discard}>
            <XIcon size={16} weight="bold" aria-hidden="true" />
          </button>
        </div>
      ) : null}
      {draft.refused ? (
        <p className="ph-cm-wrong" role="alert">
          {t("drive.comments.imageRefused")}
        </p>
      ) : null}
      {failed ? (
        <p className="ph-cm-wrong" role="alert">
          {failure}
        </p>
      ) : null}
    </div>
  );
}
