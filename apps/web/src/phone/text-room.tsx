import { XIcon } from "@phosphor-icons/react";
import { useId, useState } from "react";
import { useI18n } from "../lib/i18n.tsx";
import { PhoneRoom, RoomButton } from "./room.tsx";
import { feel } from "./touch.ts";
import { useUnsaved } from "./unsaved.tsx";

export function TextRoom({
  title,
  line,
  text,
  placeholder,
  maxLength,
  code = false,
  parent,
  onSave,
  failed,
}: {
  title: string;
  line?: string;
  text: string;
  placeholder?: string;
  maxLength?: number;
  code?: boolean;
  parent: string;
  onSave: (text: string) => Promise<void>;
  failed: (error: unknown) => string;
}) {
  const { t } = useI18n();
  const form = useId();
  const [kept] = useState(text);
  const [draft, setDraft] = useState(kept);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed = draft !== kept;
  const { leave, finish, question } = useUnsaved(changed, parent);
  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      await onSave(draft);
      feel("done");
      finish();
    } catch (reason) {
      feel("wrong");
      setError(failed(reason));
      setSaving(false);
    }
  };
  return (
    <PhoneRoom
      className="ph-text-room"
      top={
        <div className="ph-form-top">
          <RoomButton label={t("common.close")} onClick={leave}>
            <XIcon size={20} weight="bold" aria-hidden="true" />
          </RoomButton>
          <button type="submit" form={form} className="ph-bt go" disabled={!changed || saving}>
            {t("common.save")}
          </button>
        </div>
      }
    >
      <h1 className="ph-room-name">{title}</h1>
      {line ? <p className="ph-room-line">{line}</p> : null}
      {error ? (
        <p className="ph-help ph-failed" role="alert">
          {error}
        </p>
      ) : null}
      <form
        id={form}
        className="ph-text-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (changed && !saving) void submit();
        }}
      >
        <textarea
          className={code ? "ph-text mono" : "ph-text"}
          aria-label={title}
          autoFocus={!kept.trim()}
          autoCapitalize={code ? "none" : undefined}
          spellCheck={!code}
          maxLength={maxLength}
          value={draft}
          placeholder={placeholder}
          onChange={(event) => setDraft(event.target.value)}
        />
      </form>
      {question}
    </PhoneRoom>
  );
}
