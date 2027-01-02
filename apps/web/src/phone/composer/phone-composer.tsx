import { ArrowUpIcon, CircleNotchIcon, PlusIcon, StopIcon, XIcon } from "@phosphor-icons/react";
import { LightningIcon, MicrophoneIcon, MicrophoneSlashIcon, WaveformIcon } from "../../components/icons.tsx";
import { useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { useNavigate } from "react-router";
import {
  AttachedFileCard,
  AttachedFileWords,
  AttachedPicture,
  attachedFileKind,
  type AttachedFile,
} from "../../components/attachment-preview.tsx";
import { RefusedFiles } from "../../components/attachment-refusals.tsx";
import { Floating } from "../../components/floating.tsx";
import { SkillMenu, skillOptionId } from "../../components/skill-menu.tsx";
import { useComposerDraft, type ComposerDraftInput } from "../../components/use-composer-draft.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { useDictation } from "../../screens/work/voice/use-dictation.ts";
import { useQuietFocus } from "../quiet-focus.ts";
import { showToast } from "../toast.tsx";
import { feel, touchKeyboard } from "../touch.ts";
import { AddSheet, type FileSource, type FolderOption, type ProjectOption } from "./add-sheet.tsx";
import { useWriting } from "./composer-open.ts";
import { DictationBar } from "./dictation-bar.tsx";
import "./phone-composer.css";

export type PhoneComposerProps = Omit<ComposerDraftInput, "returnBreaksLine"> & {
  onStop?: () => void;
  placeholder?: string;
  autoFocus?: boolean;
  quote?: ReactNode;
  leading?: ReactNode;
  hideTools?: boolean;
  hidePicker?: boolean;
  project?: ProjectOption;
  folder?: FolderOption;
  voicePath?: string;
  onVoice?: () => void;
};

function DraftFile({ file, onRemove }: { file: AttachedFile; onRemove: () => void }) {
  const { t } = useI18n();
  const picture = attachedFileKind(file) === "image";
  return (
    <li className="ph-att">
      {picture ? (
        <>
          <AttachedPicture file={file} />
          <AttachedFileWords file={file} />
        </>
      ) : (
        <AttachedFileCard file={file} />
      )}
      <button
        type="button"
        className="ph-hit"
        aria-label={t("attachment.remove", { name: file.name })}
        onClick={() => {
          feel("tap");
          onRemove();
        }}
      >
        <XIcon size={16} weight="bold" aria-hidden="true" />
      </button>
    </li>
  );
}

export function PhoneComposer({
  onStop,
  placeholder,
  autoFocus,
  quote,
  leading,
  hideTools = false,
  hidePicker = false,
  project,
  folder,
  voicePath = "/voice",
  onVoice,
  ...input
}: PhoneComposerProps) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [breaksLine] = useState(touchKeyboard);
  const draft = useComposerDraft({ ...input, returnBreaksLine: breaksLine });
  const { opening = null, picker, onPickerChange } = input;
  const dictation = useDictation({
    onText: draft.takeDictation,
    opening: opening?.dictate ? opening.id : null,
    onRefused: draft.focusField,
  });
  const writing = useWriting();
  useQuietFocus(draft.area);
  const [adding, setAdding] = useState(false);
  const camera = useRef<HTMLInputElement>(null);
  const photos = useRef<HTMLInputElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const dictating = dictation.phase !== "idle";
  const { mode, sendsWhenReady, canSend, canQueue, waitingComputer } = draft;
  const open =
    writing.writing ||
    draft.text !== "" ||
    draft.attachments.length > 0 ||
    draft.uploading > 0 ||
    draft.refused.length > 0 ||
    draft.skillNote !== null ||
    dictation.problem !== null ||
    Boolean(quote || leading);
  const hint = placeholder ?? t("composer.placeholderShort");

  const chooseFrom = (source: FileSource) => {
    const field = source === "camera" ? camera : source === "photos" ? photos : files;
    field.current?.click();
  };
  const fileField = {
    type: "file",
    hidden: true,
    onChange: (event: ChangeEvent<HTMLInputElement>) => {
      if (event.target.files) void draft.addFiles(event.target.files);
      event.target.value = "";
    },
  } as const;

  const startDictation = () => {
    if (!dictation.available) {
      feel("wrong");
      showToast({ text: dictation.label });
      return;
    }
    feel("hold");
    draft.area.current?.blur();
    dictation.toggle();
  };

  const press = () => {
    if (sendsWhenReady) {
      feel("tap");
      draft.setQueued(false);
    } else if (mode === "stop") {
      feel("hold");
      onStop?.();
    } else if (mode === "send") {
      feel("tap");
      void draft.submit();
    } else if (onVoice) {
      onVoice();
    } else {
      feel("tap");
      void navigate(voicePath);
    }
  };
  const pressLabel = sendsWhenReady
    ? t("composer.cancelQueued")
    : mode === "stop"
      ? t("composer.stop")
      : mode === "voice"
        ? t("composer.voice")
        : t(canQueue ? "composer.sendWhenReady" : waitingComputer ? "composer.waitingComputer" : "composer.send");

  return (
    <div
      ref={draft.composerRoot}
      className="ph-box ph-glass"
      data-open={open}
      data-dictating={dictating || undefined}
      onPointerDownCapture={writing.onPress}
    >
      <input ref={camera} {...fileField} accept="image/*" capture="environment" />
      <input ref={photos} {...fileField} accept="image/*" multiple />
      <input ref={files} {...fileField} multiple />
      {quote}
      {leading ? <div className="ph-box-lead">{leading}</div> : null}
      {draft.attachments.length > 0 || draft.uploading > 0 ? (
        <ul className="ph-atts">
          {draft.attachments.map((file) => (
            <DraftFile key={file.id} file={file} onRemove={() => draft.dropLeft(file.id)} />
          ))}
          {draft.uploading > 0 ? (
            <li className="ph-att ph-att-sending" role="status">
              <CircleNotchIcon size={18} weight="bold" className="spin" aria-hidden="true" />
              {t("composer.uploading")}
            </li>
          ) : null}
        </ul>
      ) : null}
      <RefusedFiles notes={draft.refused} onDismiss={() => draft.setRefused([])} />
      {draft.skillNote ? (
        <div className="ph-box-note" role="status">
          <LightningIcon size={16} weight="bold" aria-hidden="true" />
          <span className="ph-grow">{draft.skillNote}</span>
          <button
            type="button"
            className="ph-hit"
            aria-label={t("common.close")}
            onClick={() => draft.setSkillNote(null)}
          >
            <XIcon size={16} weight="bold" aria-hidden="true" />
          </button>
        </div>
      ) : null}
      {dictation.problem ? (
        <div className="ph-box-note wrong" role="alert">
          <MicrophoneSlashIcon size={16} weight="bold" aria-hidden="true" />
          <span className="ph-grow">{dictation.label}</span>
          <button type="button" className="ph-hit" aria-label={t("common.close")} onClick={dictation.discard}>
            <XIcon size={16} weight="bold" aria-hidden="true" />
          </button>
        </div>
      ) : null}
      {draft.skillPresence.mounted && draft.slash ? (
        <Floating
          anchor={draft.composerRoot}
          side="top"
          align="start"
          offset={8}
          className="pop skill-menu ph-skills"
          state={draft.skillPresence.state}
          style={{
            width: "calc(100vw - 16px)",
            maxHeight: "calc(var(--ph-height, 100dvh) * 0.4)",
            overflowY: "auto",
            overscrollBehaviorY: "none",
          }}
        >
          <SkillMenu
            listId={draft.skillListId}
            state={draft.skillMenu.state}
            total={draft.skillMenu.choices.length}
            choices={draft.visibleSkills}
            query={draft.slash.query}
            active={draft.activeSkillIndex}
            onPick={draft.pickSkill}
            onHover={draft.setActiveSkill}
            onRetry={draft.skillMenu.retry}
          />
        </Floating>
      ) : null}
      {dictating ? <DictationBar dictation={dictation} /> : null}
      <div className="ph-box-line" hidden={dictating}>
        <textarea
          ref={draft.area}
          rows={1}
          value={draft.text}
          autoFocus={autoFocus}
          enterKeyHint={breaksLine ? "enter" : "send"}
          placeholder={hint}
          aria-label={hint}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={draft.skillListShown}
          aria-controls={draft.skillListShown ? draft.skillListId : undefined}
          aria-activedescendant={
            draft.skillListShown ? skillOptionId(draft.skillListId, draft.activeSkillIndex) : undefined
          }
          onFocus={writing.onFocus}
          onBlur={writing.onBlur}
          onChange={(event) => draft.changeText(event.target.value, event.target.selectionStart)}
          onSelect={(event) => draft.followSlash(event.currentTarget.value, event.currentTarget.selectionStart)}
          onKeyDown={draft.onKeyDown}
          onPaste={(event) => {
            if (event.clipboardData.files.length) {
              event.preventDefault();
              void draft.addFiles(event.clipboardData.files);
            }
          }}
        />
        <button
          type="button"
          className="ph-hit ph-box-add"
          aria-label={t("phoneScreens.add.title")}
          aria-haspopup="dialog"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            feel("tap");
            setAdding(true);
          }}
        >
          <PlusIcon size={22} weight="bold" aria-hidden="true" />
          {draft.tools.webSearch || draft.tools.research || picker.compareWith || project?.current ? (
            <span className="ph-box-on" aria-hidden="true" />
          ) : null}
        </button>
        {sendsWhenReady || (waitingComputer && mode === "send") ? (
          <span className="ph-box-wait ph-cut" role={sendsWhenReady ? "status" : undefined}>
            {t(sendsWhenReady ? "composer.sendsWhenReady" : "composer.waitingComputerShort")}
          </span>
        ) : null}
        <button
          type="button"
          className="ph-hit ph-box-mic"
          aria-label={t("composer.dictate")}
          aria-disabled={!dictation.available}
          onMouseDown={(event) => event.preventDefault()}
          onClick={startDictation}
        >
          <MicrophoneIcon size={22} weight="bold" aria-hidden="true" />
        </button>
        <button
          type="button"
          className={`ph-send${mode === "send" ? " go" : ""}`}
          data-mode={mode}
          aria-label={pressLabel}
          disabled={mode === "send" && !canSend && !canQueue}
          onMouseDown={(event) => event.preventDefault()}
          onClick={press}
        >
          {mode === "stop" ? (
            <StopIcon size={18} weight="fill" aria-hidden="true" />
          ) : mode === "send" ? (
            <ArrowUpIcon size={22} weight="bold" aria-hidden="true" />
          ) : (
            <WaveformIcon size={22} weight="bold" aria-hidden="true" />
          )}
        </button>
      </div>
      {adding ? (
        <AddSheet
          draft={draft}
          picker={picker}
          onPickerChange={onPickerChange}
          hideTools={hideTools}
          hidePicker={hidePicker}
          project={project}
          folder={folder}
          onSource={chooseFrom}
          onClose={() => setAdding(false)}
        />
      ) : null}
    </div>
  );
}
