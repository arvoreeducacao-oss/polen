import { StackIcon } from "@phosphor-icons/react";
import { useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { useNavigate } from "react-router";
import { agentSubjectLink } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { personalAgentApi, useAgentMutation } from "../../screens/agents/personal/api.ts";
import { FolderIcon } from "../../components/icons.tsx";
import { OpenRow } from "../rows.tsx";
import { Sheet } from "../sheet.tsx";
import { feel } from "../touch.ts";
import { NewThemeSheet } from "./theme-sheet.tsx";

const maxSubjectTitleChars = 120;

export function NewSubjectSheet({ themeId = null, onClose }: { themeId?: string | null; onClose: () => void }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const create = useAgentMutation(personalAgentApi.createSubject);
  const [title, setTitle] = useState("");
  const name = title.trim();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!name || create.isPending) return;
    create.mutate(
      { title: name, themeId },
      {
        onSuccess: (subject) => {
          feel("done");
          flushSync(onClose);
          void navigate(agentSubjectLink(subject.id));
        },
        onError: () => feel("wrong"),
      },
    );
  };
  return (
    <Sheet title={t("personalAgent.newSubject")} onClose={onClose}>
      <form onSubmit={submit}>
        <input
          className="ph-field"
          data-first-focus
          value={title}
          maxLength={maxSubjectTitleChars}
          enterKeyHint="done"
          aria-label={t("personalAgent.newSubjectName")}
          placeholder={t("personalAgent.newSubjectName")}
          onChange={(event) => setTitle(event.target.value)}
        />
        {create.isError ? (
          <p className="ph-error" role="alert">
            {t("personalAgent.newSubjectFailed")}
          </p>
        ) : null}
        <button type="submit" className="ph-bt go full" disabled={!name || create.isPending} data-el="subject-create">
          {t("personalAgent.newSubjectCreate")}
        </button>
      </form>
    </Sheet>
  );
}

export function NewInAgent({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const [making, setMaking] = useState<"subject" | "theme" | null>(null);
  if (making === "subject") return <NewSubjectSheet onClose={onClose} />;
  if (making === "theme") return <NewThemeSheet onClose={onClose} />;
  return (
    <Sheet title={t("personalAgent.newSubjectCreate")} onClose={onClose}>
      <div className="ph-sheet-rows">
        <OpenRow icon={StackIcon} label={t("personalAgent.newSubject")} onOpen={() => setMaking("subject")} />
        <OpenRow icon={FolderIcon} label={t("personalAgent.theme.new")} onOpen={() => setMaking("theme")} />
      </div>
    </Sheet>
  );
}
