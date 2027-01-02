import { ArrowUpIcon, CircleNotchIcon, PlusIcon, StopIcon } from "@phosphor-icons/react";
import { PaperclipIcon } from "../../components/icons.tsx";
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import type { CodeEngine, ModelSelection } from "@polen/shared";
import { AttachmentChip } from "../../components/attachment-preview.tsx";
import {
  RefusedFiles,
  attachmentRefusal,
  refusalText,
  uploadFailureText,
} from "../../components/attachment-refusals.tsx";
import { hasFiles, type ComposerAttachment } from "../../components/composer.tsx";
import { api } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { DictationButton } from "../work/voice/dictation-button.tsx";
import { appendDictation } from "../work/voice/dictation.ts";
import { CodeModelPicker } from "./engines.tsx";

export type CodeComposerHandle = { focus: (placeholder?: string) => void };

type Props = {
  model: ModelSelection | null;
  engine?: CodeEngine | null;
  onModelChange: (model: ModelSelection, engine: CodeEngine) => void;
  supported: (engine: CodeEngine) => boolean;
  running: boolean;
  onSubmit: (input: { text: string; attachmentIds: string[] }) => Promise<void>;
  onStop: () => void;
  blocked?: string | null;
  tools?: ReactNode;
};

export const CodeComposer = forwardRef<CodeComposerHandle, Props>(function CodeComposer(
  { model, engine = null, onModelChange, supported, running, onSubmit, onStop, blocked = null, tools = null },
  ref,
) {
  const { t } = useI18n();
  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const [uploading, setUploading] = useState(0);
  const [sending, setSending] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [refused, setRefused] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const area = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useImperativeHandle(ref, () => ({
    focus: (placeholder) => {
      setHint(placeholder ?? null);
      area.current?.focus();
    },
  }));

  useEffect(() => {
    const element = area.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, 220)}px`;
  }, [text]);

  const hasContent = text.trim().length > 0 || attachments.length > 0;
  const canSend = !blocked && !sending && uploading === 0 && Boolean(model) && hasContent;

  const submit = async () => {
    if (!canSend) return;
    const payload = { text, attachmentIds: attachments.map((attachment) => attachment.id) };
    setSending(true);
    setFailed(false);
    try {
      await onSubmit(payload);
      setText("");
      setAttachments([]);
      setHint(null);
    } catch {
      setFailed(true);
    } finally {
      setSending(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit();
    }
  };

  const addFiles = async (files: FileList) => {
    setRefused([]);
    for (const file of Array.from(files)) {
      const refusal = await attachmentRefusal(file);
      if (refusal) {
        setRefused((current) => [...current, refusalText(t, file, refusal)]);
        continue;
      }
      setUploading((count) => count + 1);
      try {
        const result = await api.upload(file);
        setAttachments((current) => [...current, result.file]);
      } catch (error) {
        setRefused((current) => [...current, uploadFailureText(t, file, error)]);
      } finally {
        setUploading((count) => count - 1);
      }
    }
  };

  const placeholder = blocked ?? hint ?? (running ? t("code.session.steer") : t("code.session.reply"));

  return (
    <div
      className={`composer code-composer${blocked ? " code-composer-blocked" : ""}`}
      data-el="composer"
      data-drag={dragging}
      onDragEnter={(event) => {
        if (blocked || !hasFiles(event)) return;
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
        if (!blocked && event.dataTransfer.files.length) void addFiles(event.dataTransfer.files);
      }}
    >
      <div className="drop-hint" aria-hidden="true">
        <PaperclipIcon size={18} />
        {t("composer.dropHere")}
      </div>
      {attachments.length > 0 || uploading > 0 ? (
        <div className="attachments">
          {attachments.map((attachment) => (
            <AttachmentChip
              key={attachment.id}
              file={attachment}
              onRemove={() => setAttachments((current) => current.filter((item) => item.id !== attachment.id))}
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
      <textarea
        ref={area}
        rows={1}
        value={text}
        placeholder={placeholder}
        aria-label={placeholder}
        disabled={Boolean(blocked)}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
        onPaste={(event) => {
          if (event.clipboardData.files.length) {
            event.preventDefault();
            void addFiles(event.clipboardData.files);
          }
        }}
      />
      {failed ? (
        <p className="help err" role="alert" style={{ margin: "0 4px 6px" }}>
          {t("code.session.sendFailed")}
        </p>
      ) : null}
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
        <button
          className="cbtn o"
          type="button"
          aria-label={t("composer.attach")}
          disabled={Boolean(blocked)}
          onClick={() => fileInput.current?.click()}
          data-el="attach"
        >
          <PlusIcon size={16} />
        </button>
        {tools}
        <span className="sp" />
        <CodeModelPicker value={model} engine={engine} onChange={onModelChange} supported={supported} />
        {blocked ? null : (
          <DictationButton onText={(spoken) => setText((current) => appendDictation(current, spoken))} />
        )}
        {running && !hasContent ? (
          <button className="send" type="button" aria-label={t("composer.stop")} onClick={onStop}>
            <StopIcon size={14} weight="fill" />
          </button>
        ) : (
          <button
            className="send"
            type="button"
            aria-label={running ? t("code.session.steerSend") : t("composer.send")}
            disabled={!canSend}
            onClick={() => void submit()}
          >
            {sending ? <CircleNotchIcon size={16} className="spin" /> : <ArrowUpIcon size={16} weight="bold" />}
          </button>
        )}
      </div>
    </div>
  );
});
