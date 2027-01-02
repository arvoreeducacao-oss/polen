import { TrashIcon } from "../../components/icons.tsx";
import { useQueryClient } from "@tanstack/react-query";
import { useId, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { useNavigate } from "react-router";
import { agentThemeLink, maxThemeInstructionsChars, type AgentTheme } from "@polen/shared";
import { EmojiPicker } from "../../components/emoji-picker.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { personalAgentApi, personalAgentKeys } from "../../screens/agents/personal/api.ts";
import type { ThemeFields } from "../../screens/agents/personal/theme-dialog.tsx";
import { newThemeEmoji, useThemeActions } from "../../screens/agents/personal/themes.tsx";
import { useSheetPages } from "../sheet-pages.tsx";
import { Sheet } from "../sheet.tsx";
import { feel } from "../touch.ts";

const maxThemeNameChars = 60;

function sameFields(a: ThemeFields, b: ThemeFields): boolean {
  return a.name === b.name && a.emoji === b.emoji && a.instructions === b.instructions;
}

function ThemeForm({
  fields,
  saved,
  onChange,
  onEmoji,
  onSave,
  onRemove,
}: {
  fields: ThemeFields;
  saved: ThemeFields;
  onChange: (change: Partial<ThemeFields>) => void;
  onEmoji: () => void;
  onSave: (fields: ThemeFields) => Promise<void>;
  onRemove?: () => Promise<void>;
}) {
  const { t } = useI18n();
  const instructionsId = useId();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const name = fields.name.trim();
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setFailed(false);
    try {
      await action();
      feel("done");
    } catch {
      feel("wrong");
      setFailed(true);
      setBusy(false);
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!name || busy) return;
    void run(() => onSave({ ...fields, name, instructions: fields.instructions.trim() }));
  };
  return (
    <form onSubmit={submit}>
      <div className="ph-theme-name">
        <button
          type="button"
          className="ph-theme-emoji pa-emoji"
          aria-label={t("personalAgent.theme.emoji", { emoji: fields.emoji })}
          onClick={() => {
            feel("tap");
            onEmoji();
          }}
        >
          {fields.emoji}
        </button>
        <input
          className="ph-field"
          data-first-focus
          value={fields.name}
          maxLength={maxThemeNameChars}
          enterKeyHint="done"
          aria-label={t("personalAgent.theme.name")}
          placeholder={t("personalAgent.theme.name")}
          onChange={(event) => onChange({ name: event.target.value })}
        />
      </div>
      <label className="ph-page-group" htmlFor={instructionsId}>
        {t("personalAgent.theme.instructions")}
      </label>
      <textarea
        id={instructionsId}
        className="ph-field ph-field-tall"
        value={fields.instructions}
        maxLength={maxThemeInstructionsChars}
        rows={5}
        placeholder={t("personalAgent.theme.instructionsHint")}
        onChange={(event) => onChange({ instructions: event.target.value })}
      />
      {failed ? (
        <p className="ph-error" role="alert">
          {t("personalAgent.theme.failed")}
        </p>
      ) : null}
      <button
        type="submit"
        className="ph-bt go full"
        disabled={busy || !name || (onRemove !== undefined && sameFields(fields, saved))}
        data-el="theme-save"
      >
        {t("common.save")}
      </button>
      {onRemove ? (
        <button
          type="button"
          className="ph-item ph-item-slim danger ph-theme-remove"
          disabled={busy}
          onClick={() => void run(onRemove)}
          data-el="theme-remove"
        >
          <TrashIcon size={22} weight="bold" className="ph-item-icon" aria-hidden="true" />
          <span className="ph-grow ph-item-title">{t("personalAgent.theme.remove")}</span>
        </button>
      ) : null}
    </form>
  );
}

export function ThemeSheet({
  theme,
  title,
  onSave,
  onRemove,
  onClose,
}: {
  theme: ThemeFields;
  title: string;
  onSave: (fields: ThemeFields) => Promise<void>;
  onRemove?: () => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [saved] = useState<ThemeFields>({ name: theme.name, emoji: theme.emoji, instructions: theme.instructions });
  const [fields, setFields] = useState(saved);
  const pages = useSheetPages<"form" | "emoji">("form");
  const change = (next: Partial<ThemeFields>) => setFields((current) => ({ ...current, ...next }));
  const picking = pages.page === "emoji";
  return (
    <Sheet
      title={picking ? t("personalAgent.theme.emoji", { emoji: fields.emoji }) : title}
      lead={pages.lead}
      className={picking ? "ph-emoji-sheet" : undefined}
      keeps={!sameFields(fields, saved)}
      onClose={onClose}
    >
      {picking ? (
        <EmojiPicker
          value={fields.emoji}
          onPick={(emoji) => {
            feel("pick");
            change({ emoji });
            pages.back();
          }}
        />
      ) : (
        <ThemeForm
          fields={fields}
          saved={saved}
          onChange={change}
          onEmoji={() => pages.open("emoji")}
          onSave={onSave}
          onRemove={onRemove}
        />
      )}
    </Sheet>
  );
}

export function EditThemeSheet({ theme, onClose }: { theme: AgentTheme; onClose: () => void }) {
  const { t } = useI18n();
  const actions = useThemeActions(theme);
  return (
    <ThemeSheet
      theme={theme}
      title={t("personalAgent.theme.edit")}
      onSave={async (fields) => {
        await actions.save(fields);
        onClose();
      }}
      onRemove={async () => {
        await personalAgentApi.removeTheme(theme.id);
        flushSync(onClose);
        await actions.leave();
      }}
      onClose={onClose}
    />
  );
}

export function NewThemeSheet({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const client = useQueryClient();
  const navigate = useNavigate();
  return (
    <ThemeSheet
      theme={{ name: "", emoji: newThemeEmoji, instructions: "" }}
      title={t("personalAgent.theme.new")}
      onSave={async (fields) => {
        const theme = await personalAgentApi.createTheme({ ...fields, subjectIds: [] });
        await client.invalidateQueries({ queryKey: personalAgentKeys.all });
        flushSync(onClose);
        void navigate(agentThemeLink(theme.id));
      }}
      onClose={onClose}
    />
  );
}
