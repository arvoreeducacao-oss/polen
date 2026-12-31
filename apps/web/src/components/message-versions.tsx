import { CaretLeftIcon, CaretRightIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import type { MessageVersions } from "@polen/shared";
import { useI18n } from "../lib/i18n.tsx";
import "./message-versions.css";

export function VersionNav({
  versions,
  onSelect,
  disabled = false,
}: {
  versions: MessageVersions;
  onSelect: (index: number) => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const position = versions.index + 1;
  return (
    <div
      className="version-nav"
      role="group"
      aria-label={t("chat.versionOf", { index: position, count: versions.count })}
    >
      <button
        className="ib"
        aria-label={t("chat.versionPrevious")}
        disabled={disabled || versions.index === 0}
        onClick={() => onSelect(versions.index - 1)}
      >
        <CaretLeftIcon size={13} />
      </button>
      <span className="mono" aria-hidden="true">
        {position}/{versions.count}
      </span>
      <button
        className="ib"
        aria-label={t("chat.versionNext")}
        disabled={disabled || position >= versions.count}
        onClick={() => onSelect(versions.index + 1)}
      >
        <CaretRightIcon size={13} />
      </button>
    </div>
  );
}

export function MessageEditor({
  initial,
  onCancel,
  onSave,
}: {
  initial: string;
  onCancel: () => void;
  onSave: (text: string) => Promise<void>;
}) {
  const { t } = useI18n();
  const [text, setText] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const element = field.current;
    if (!element) return;
    element.focus();
    element.setSelectionRange(element.value.length, element.value.length);
  }, []);

  const save = async () => {
    if (!text.trim() || saving) return;
    setSaving(true);
    setFailed(false);
    try {
      await onSave(text);
    } catch {
      setFailed(true);
      setSaving(false);
    }
  };

  return (
    <div className="msg-edit">
      <textarea
        ref={field}
        value={text}
        rows={Math.min(10, Math.max(2, text.split("\n").length))}
        aria-label={t("chat.edit")}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") onCancel();
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void save();
          }
        }}
      />
      <div className="msg-edit-bar">
        {failed ? (
          <span className="help err" role="alert">
            {t("chat.editFailed")}
          </span>
        ) : null}
        <span className="sp" />
        <button className="btn sm" onClick={onCancel} disabled={saving}>
          {t("common.cancel")}
        </button>
        <button className="btn p sm" onClick={() => void save()} disabled={saving || !text.trim()}>
          {t("chat.editSend")}
        </button>
      </div>
    </div>
  );
}
