import {
  ArrowUpIcon,
  CircleNotchIcon,
  GlobeHemisphereWestIcon,
  LightningIcon,
  PaperclipIcon,
  PlusIcon,
  SlidersHorizontalIcon,
  StopIcon,
  WaveformIcon,
  XIcon,
} from "@phosphor-icons/react";
import { ResearchIcon } from "./icons.tsx";
import { useCallback, useRef, useState, type DragEvent, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { useI18n } from "../lib/i18n.tsx";
import { usePhoneWidth } from "../lib/layout.tsx";
import { RefusedFiles } from "./attachment-refusals.tsx";
import { AttachmentChip } from "./attachment-preview.tsx";
import { DictationButton } from "../screens/work/voice/dictation-button.tsx";
import { ModelPicker } from "./model-picker.tsx";
import { releasePollen } from "./pollen-burst.tsx";
import { useDismiss, usePresence } from "./presence.ts";
import { Floating } from "./floating.tsx";
import { ThinkingChip, ThinkingTrack } from "./thinking-picker.tsx";
import { SkillMenu, skillOptionId } from "./skill-menu.tsx";
import { useComposerDraft, type ComposerDraftInput } from "./use-composer-draft.ts";

export type {
  ComposerAttachment,
  ComposerOpening,
  ComposerShared,
  ComposerSubmit,
  ComposerTools,
} from "./use-composer-draft.ts";
export { withInserted } from "./use-composer-draft.ts";

export type ComposerPlusControls = { close: () => void; addFiles: () => void; side: "top" | "bottom" };

type Props = Omit<ComposerDraftInput, "returnBreaksLine"> & {
  onStop?: () => void;
  placeholder?: string;
  autoFocus?: boolean;
  extra?: ReactNode;
  quote?: ReactNode;
  plusMenu?: (controls: ComposerPlusControls) => ReactNode;
  leading?: ReactNode;
  hideTools?: boolean;
  pickerSlot?: ReactNode;
  hidePicker?: boolean;
  popSide?: "top" | "bottom";
  variant?: "home";
  voicePath?: string;
};

export function hasFiles(event: DragEvent<HTMLElement>): boolean {
  return Array.from(event.dataTransfer.types).includes("Files");
}

export { formatBytes } from "./attachment-refusals.tsx";

export function Composer({
  picker,
  onPickerChange,
  onSubmit,
  running = false,
  queuesWhileRunning = false,
  onStop,
  placeholder,
  autoFocus,
  initialText,
  insert = null,
  opening = null,
  shared = null,
  extra,
  quote,
  plusMenu,
  leading,
  hideTools = false,
  pickerSlot,
  hidePicker = false,
  ready,
  popSide = "top",
  variant,
  voicePath = "/voice",
}: Props) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const {
    text,
    changeText,
    followSlash,
    onKeyDown,
    area,
    focusField,
    takeDictation,
    composerRoot,
    attachments,
    uploading,
    leaving,
    removeAttachment,
    dropLeft,
    addFiles,
    refused,
    setRefused,
    tools,
    setTools,
    thinkingShown,
    levels,
    shownLevel,
    pickLevel,
    skillListId,
    slash,
    skillMenu,
    visibleSkills,
    skillPresence,
    activeSkillIndex,
    setActiveSkill,
    skillListShown,
    skillNote,
    setSkillNote,
    pickSkill,
    waitingComputer,
    setQueued,
    canSend,
    canQueue,
    sendsWhenReady,
    mode,
    submit,
  } = useComposerDraft({
    picker,
    onPickerChange,
    onSubmit,
    running,
    queuesWhileRunning,
    initialText,
    insert,
    opening,
    shared,
    ready,
  });
  const [toolsOpen, setToolsOpen] = useState(false);
  const phone = usePhoneWidth();
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const toolsRoot = useRef<HTMLDivElement>(null);
  const toolsMenu = usePresence(toolsOpen);
  const closeTools = useCallback(() => setToolsOpen(false), []);
  useDismiss(toolsOpen, toolsRoot, closeTools);
  const [plusOpen, setPlusOpen] = useState(false);
  const plusRoot = useRef<HTMLDivElement>(null);
  const plusPresence = usePresence(plusOpen);
  const closePlus = useCallback(() => setPlusOpen(false), []);
  useDismiss(plusOpen, plusRoot, closePlus);

  const toolRows = (
    <>
      <button
        className="menu-row"
        style={{ paddingLeft: 8 }}
        role="menuitemcheckbox"
        aria-checked={tools.webSearch}
        onClick={() => setTools((current) => ({ ...current, webSearch: !current.webSearch }))}
      >
        <GlobeHemisphereWestIcon size={16} />
        {t("composer.webSearch")}
        <span className="sp" />
        <span className="tog" aria-checked={tools.webSearch} role="presentation" />
      </button>
      <button
        className="menu-row"
        style={{ paddingLeft: 8 }}
        role="menuitemcheckbox"
        aria-checked={tools.research}
        onClick={() => setTools((current) => ({ ...current, research: !current.research }))}
      >
        <ResearchIcon size={16} />
        {t("composer.research")}
        <span className="sp" />
        <span className="tog" aria-checked={tools.research} role="presentation" />
      </button>
      {phone && thinkingShown ? (
        <>
          <div className="divider" />
          <div className="thinking-menu-block">
            <ThinkingTrack levels={levels} value={shownLevel} onChange={pickLevel} heading />
          </div>
        </>
      ) : null}
    </>
  );
  const phoneMenuExtras = phone ? (
    <>
      {hideTools ? null : toolRows}
      {hidePicker ? null : (
        <div className="composer-plus-model">
          {pickerSlot ?? <ModelPicker value={picker} onChange={onPickerChange} />}
        </div>
      )}
    </>
  ) : null;
  const composerPlaceholder = placeholder ?? t(phone ? "composer.placeholderShort" : "composer.placeholder");
  const attachIcon = variant === "home" ? <PaperclipIcon size={18} weight="bold" /> : <PlusIcon size={16} />;

  return (
    <div
      ref={composerRoot}
      className={variant === "home" ? "composer composer-home" : "composer"}
      data-drag={dragging}
      onDragEnter={(event) => {
        if (!hasFiles(event)) return;
        dragDepth.current += 1;
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!hasFiles(event)) return;
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDragging(false);
      }}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        dragDepth.current = 0;
        setDragging(false);
        if (event.dataTransfer.files.length) void addFiles(event.dataTransfer.files);
      }}
    >
      <div className="drop-hint" aria-hidden="true">
        <PaperclipIcon size={18} />
        {t("composer.dropHere")}
      </div>
      {extra}
      {quote}
      {attachments.length > 0 || uploading > 0 ? (
        <div className="attachments">
          {attachments.map((attachment) => (
            <AttachmentChip
              key={attachment.id}
              file={attachment}
              leaving={leaving.has(attachment.id)}
              onRemove={() => removeAttachment(attachment.id)}
              onLeft={() => dropLeft(attachment.id)}
            />
          ))}
          {uploading > 0 ? (
            <span className="att-tile att-chip uploading" role="status" aria-label={t("composer.uploading")}>
              <CircleNotchIcon size={18} className="spin" />
            </span>
          ) : null}
        </div>
      ) : null}
      <RefusedFiles notes={refused} onDismiss={() => setRefused([])} />
      {skillNote ? (
        <div className="skill-note" role="status">
          <LightningIcon size={14} className="accent skill-note-icon" aria-hidden="true" />
          <span className="skill-note-text">{skillNote}</span>
          <button
            type="button"
            className="ib skill-note-close"
            aria-label={t("common.close")}
            onClick={() => setSkillNote(null)}
          >
            <XIcon size={13} />
          </button>
        </div>
      ) : null}
      {skillPresence.mounted && slash ? (
        <Floating
          anchor={composerRoot}
          side={popSide}
          align="start"
          offset={6}
          className="pop skill-menu"
          state={skillPresence.state}
          style={{
            width: 340,
            maxWidth: "calc(100vw - 24px)",
            maxHeight: 320,
            overflowY: "auto",
            overscrollBehaviorY: "none",
            padding: 6,
          }}
        >
          <SkillMenu
            listId={skillListId}
            state={skillMenu.state}
            total={skillMenu.choices.length}
            choices={visibleSkills}
            query={slash.query}
            active={activeSkillIndex}
            onPick={pickSkill}
            onHover={setActiveSkill}
            onRetry={skillMenu.retry}
          />
        </Floating>
      ) : null}
      <textarea
        ref={area}
        rows={1}
        value={text}
        autoFocus={autoFocus}
        placeholder={composerPlaceholder}
        aria-label={composerPlaceholder}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={skillListShown}
        aria-controls={skillListShown ? skillListId : undefined}
        aria-activedescendant={skillListShown ? skillOptionId(skillListId, activeSkillIndex) : undefined}
        onChange={(event) => changeText(event.target.value, event.target.selectionStart)}
        onSelect={(event) => followSlash(event.currentTarget.value, event.currentTarget.selectionStart)}
        onKeyDown={onKeyDown}
        onPaste={(event) => {
          if (event.clipboardData.files.length) {
            event.preventDefault();
            void addFiles(event.clipboardData.files);
          }
        }}
      />
      <div className="ctools">
        <input
          ref={fileInput}
          type="file"
          multiple
          hidden
          onChange={(event) => {
            if (event.target.files) void addFiles(event.target.files);
            event.target.value = "";
          }}
        />
        {plusMenu || (phone && !(hideTools && hidePicker)) ? (
          <div ref={plusRoot} style={{ position: "relative" }}>
            <button
              className={`cbtn o${plusOpen ? " on" : ""}`}
              type="button"
              aria-label={t("composer.attach")}
              aria-haspopup="menu"
              aria-expanded={plusOpen}
              onClick={() => setPlusOpen((open) => !open)}
            >
              {attachIcon}
            </button>
            {plusPresence.mounted ? (
              <Floating
                anchor={plusRoot}
                side={popSide === "top" ? "top" : "bottom"}
                align="start"
                offset={6}
                className="pop composer-plus-menu"
                role="menu"
                state={plusPresence.state}
                style={{ width: phone && !hideTools ? 300 : 240, padding: 6 }}
              >
                {plusMenu ? (
                  plusMenu({
                    close: closePlus,
                    addFiles: () => {
                      closePlus();
                      fileInput.current?.click();
                    },
                    side: popSide,
                  })
                ) : (
                  <button
                    className="menu-row"
                    role="menuitem"
                    onClick={() => {
                      closePlus();
                      fileInput.current?.click();
                    }}
                  >
                    <PaperclipIcon size={16} />
                    {t("composer.attach")}
                  </button>
                )}
                {phoneMenuExtras}
              </Floating>
            ) : null}
          </div>
        ) : (
          <button
            className="cbtn o"
            type="button"
            aria-label={t("composer.attach")}
            onClick={() => fileInput.current?.click()}
          >
            {attachIcon}
          </button>
        )}
        {leading}
        <div ref={toolsRoot} style={{ position: "relative" }} hidden={hideTools || phone}>
          <button
            className={`cbtn${tools.webSearch || tools.research ? " on" : ""}`}
            type="button"
            aria-expanded={toolsOpen}
            onClick={() => setToolsOpen((open) => !open)}
          >
            <SlidersHorizontalIcon size={16} weight={variant === "home" ? "bold" : "regular"} />
            <span className="wide-only">{t("composer.tools")}</span>
          </button>
          {toolsMenu.mounted ? (
            <Floating
              anchor={toolsRoot}
              side="top"
              align="start"
              offset={6}
              className="pop"
              state={toolsMenu.state}
              style={{ width: 300, padding: 6 }}
            >
              {toolRows}
            </Floating>
          ) : null}
        </div>
        {!phone && !hideTools && thinkingShown ? (
          <ThinkingChip levels={levels} value={shownLevel} onChange={pickLevel} />
        ) : null}
        <span className="sp" />
        {phone || hidePicker ? null : (pickerSlot ?? <ModelPicker value={picker} onChange={onPickerChange} />)}
        <DictationButton opening={opening?.dictate ? opening.id : null} onRefused={focusField} onText={takeDictation} />
        {sendsWhenReady ? (
          <span className="composer-waiting queued" role="status">
            {t("composer.sendsWhenReady")}
          </span>
        ) : waitingComputer && mode === "send" ? (
          <span className="composer-waiting" aria-hidden="true">
            {t("composer.waitingComputerShort")}
          </span>
        ) : null}
        <button
          className="send"
          type="button"
          data-mode={mode}
          aria-label={
            sendsWhenReady
              ? t("composer.cancelQueued")
              : mode === "stop"
                ? t("composer.stop")
                : mode === "send"
                  ? t(
                      canQueue
                        ? "composer.sendWhenReady"
                        : waitingComputer
                          ? "composer.waitingComputer"
                          : "composer.send",
                    )
                  : t("composer.voice")
          }
          title={
            sendsWhenReady
              ? t("composer.cancelQueued")
              : mode === "send" && waitingComputer
                ? t(canQueue ? "composer.sendWhenReady" : "composer.waitingComputer")
                : undefined
          }
          disabled={mode === "send" && !canSend && !canQueue}
          onClick={(event) => {
            if (sendsWhenReady) setQueued(false);
            else if (mode === "stop") onStop?.();
            else if (mode === "send") {
              releasePollen(event.currentTarget);
              void submit();
            } else navigate(voicePath);
          }}
        >
          <span className="send-icon" data-icon="send">
            <ArrowUpIcon size={16} weight="bold" />
          </span>
          <span className="send-icon" data-icon="stop">
            <StopIcon size={14} weight="fill" />
          </span>
          <span className="send-icon" data-icon="voice">
            <WaveformIcon size={16} weight={variant === "home" ? "bold" : "regular"} />
          </span>
        </button>
      </div>
    </div>
  );
}
