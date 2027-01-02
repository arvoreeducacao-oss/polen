import { CircleNotchIcon } from "@phosphor-icons/react";
import { WarningCircleIcon } from "../../../components/icons.tsx";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../../lib/i18n.tsx";
import { personalizeApi, useSkillChange } from "../api.ts";
import { SkillDialog } from "./skill-dialog.tsx";
import { saveProblem } from "./skill-words.ts";

type NewSkillProps = { onClose: () => void; onCreated: (id: string) => void };

export function NewSkillForm({ onClose, onCreated }: NewSkillProps) {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const first = useRef<HTMLInputElement>(null);
  const create = useSkillChange((body: { name: string; description: string }) => personalizeApi.createSkill(body));

  useEffect(() => {
    first.current?.focus();
  }, []);

  const submit = (event: { preventDefault: () => void }) => {
    event.preventDefault();
    create.mutate(
      { name: name.trim().toLowerCase(), description: description.trim() },
      { onSuccess: (result) => onCreated(result.skill.id) },
    );
  };
  const validName = /^[a-z0-9][a-z0-9._-]{0,63}$/.test(name.trim().toLowerCase());

  return (
    <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div>
        <label className="lbl" htmlFor="skill-name">
          {t("skills.name")}
        </label>
        <div className={`field mono${name && !validName ? " err" : ""}`}>
          <input
            id="skill-name"
            ref={first}
            maxLength={64}
            spellCheck={false}
            placeholder="renewal-email"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className="help">{t("skills.nameHelp")}</div>
      </div>
      <div>
        <label className="lbl" htmlFor="skill-description">
          {t("skills.description")}
        </label>
        <textarea
          id="skill-description"
          className="settings-textarea"
          style={{ minHeight: 80 }}
          maxLength={1024}
          placeholder={t("skills.descriptionPlaceholder")}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
      </div>
      {create.isError ? (
        <div className="help err" role="alert">
          <WarningCircleIcon size={14} />
          {t(saveProblem(create.error))}
        </div>
      ) : null}
      <div className="dialog-actions">
        <span className="sp" />
        <button type="button" className="btn" onClick={onClose}>
          {t("common.cancel")}
        </button>
        <button type="submit" className="btn p" disabled={!validName || !description.trim() || create.isPending}>
          {create.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
          {t("skills.create")}
        </button>
      </div>
    </form>
  );
}

export function NewSkillDialog({ onClose, onCreated }: NewSkillProps) {
  const { t } = useI18n();
  return (
    <SkillDialog title={t("skills.newTitle")} onClose={onClose}>
      <div style={{ marginTop: 14 }}>
        <NewSkillForm onClose={onClose} onCreated={onCreated} />
      </div>
    </SkillDialog>
  );
}
