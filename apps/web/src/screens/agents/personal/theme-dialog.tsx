import { XIcon } from "@phosphor-icons/react";
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { maxThemeInstructionsChars } from "@polen/shared";
import { EmojiPicker } from "../../../components/emoji-picker.tsx";
import { useDismiss } from "../../../components/presence.ts";
import { useI18n } from "../../../lib/i18n.tsx";

export type ThemeFields = { name: string; emoji: string; instructions: string };

export function ThemeDialog({
  theme,
  title,
  removeLabel,
  onSave,
  onRemove,
  onClose,
}: {
  theme: ThemeFields;
  title?: string;
  removeLabel?: string;
  onSave: (fields: ThemeFields) => Promise<void>;
  onRemove?: () => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const titleId = useId();
  const instructionsId = useId();
  const panel = useRef<HTMLFormElement>(null);
  const [fields, setFields] = useState<ThemeFields>({
    name: theme.name,
    emoji: theme.emoji,
    instructions: theme.instructions,
  });
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const dirty =
    fields.name !== theme.name || fields.emoji !== theme.emoji || fields.instructions !== theme.instructions;
  const dismiss = useCallback(() => {
    if (!dirty) onClose();
  }, [dirty, onClose]);
  useDismiss(true, panel, dismiss);

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panel.current?.querySelector<HTMLInputElement>(".pa-theme-name")?.focus();
    return () => opener?.focus();
  }, []);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setFailed(false);
    try {
      await action();
    } catch {
      setFailed(true);
      setBusy(false);
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const name = fields.name.trim();
    if (!name || busy) return;
    void run(() => onSave({ ...fields, name, instructions: fields.instructions.trim() }));
  };
  return (
    <div className="dialog-scrim pa-theme-scrim" data-state="open">
      <form
        ref={panel}
        className="dialog pa-theme-dialog"
        data-state="open"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onSubmit={submit}
        data-el="theme-dialog"
      >
        <div className="pa-theme-dialog-head">
          <h2 id={titleId}>{title ?? t("personalAgent.theme.edit")}</h2>
          <button type="button" className="ib" aria-label={t("common.close")} onClick={onClose}>
            <XIcon size={18} weight="bold" />
          </button>
        </div>
        <div className="pa-theme-fields">
          <button
            type="button"
            className="pa-theme-emoji-button pa-emoji"
            aria-label={t("personalAgent.theme.emoji", { emoji: fields.emoji })}
            aria-expanded={picking}
            onClick={() => setPicking((open) => !open)}
            data-el="theme-emoji"
          >
            {fields.emoji}
          </button>
          <input
            className="field pa-theme-name"
            value={fields.name}
            maxLength={60}
            required
            aria-label={t("personalAgent.theme.name")}
            placeholder={t("personalAgent.theme.name")}
            onChange={(event) => setFields((current) => ({ ...current, name: event.target.value }))}
          />
        </div>
        {picking ? (
          <EmojiPicker
            value={fields.emoji}
            autoFocus
            onPick={(emoji) => {
              setFields((current) => ({ ...current, emoji }));
              setPicking(false);
            }}
          />
        ) : null}
        <label className="pa-theme-label" htmlFor={instructionsId}>
          {t("personalAgent.theme.instructions")}
        </label>
        <textarea
          id={instructionsId}
          className="field pa-theme-instructions"
          value={fields.instructions}
          maxLength={maxThemeInstructionsChars}
          rows={4}
          placeholder={t("personalAgent.theme.instructionsHint")}
          onChange={(event) => setFields((current) => ({ ...current, instructions: event.target.value }))}
        />
        {failed ? (
          <p className="help err" role="alert">
            {t("personalAgent.theme.failed")}
          </p>
        ) : null}
        <div className="pa-theme-dialog-foot">
          {onRemove && removeLabel ? (
            <button
              type="button"
              className="pa-theme-remove"
              disabled={busy}
              onClick={() => void run(onRemove)}
              data-el="theme-remove"
            >
              {removeLabel}
            </button>
          ) : (
            <span className="sp" />
          )}
          <button type="button" className="btn pa-theme-cancel" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="submit" className="btn p" disabled={busy || !fields.name.trim()} data-el="theme-save">
            {t("common.save")}
          </button>
        </div>
      </form>
    </div>
  );
}
