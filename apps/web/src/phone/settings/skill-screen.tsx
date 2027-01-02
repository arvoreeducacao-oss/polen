import { FileCodeIcon, PencilSimpleIcon, TerminalIcon, TrashIcon } from "@phosphor-icons/react";
import { useCallback, useState } from "react";
import type { SkillDetail } from "@polen/shared";
import { Markdown } from "../../components/markdown.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { personalizeApi, useSkill, useSkillChange } from "../../screens/personalize/api.ts";
import { saveProblem, skillBody, sourceLabels } from "../../screens/personalize/skills/skill-words.ts";
import { DeleteChoice } from "../chats/chat-actions.tsx";
import { FolderIcon } from "../../components/icons.tsx";
import { useLeave } from "../leave.ts";
import { PhoneRoom } from "../room.tsx";
import { GoRow, OpenRow, SwitchRow } from "../rows.tsx";
import { Sheet } from "../sheet.tsx";
import { PhoneListError, PhoneListSkeleton } from "../states.tsx";
import { TextRoom } from "../text-room.tsx";
import { feel } from "../touch.ts";
import "./settings.css";

export const skillsPath = "/settings/skills";
const shownFiles = 12;

export function skillPath(id: string, edits = false): string {
  return `${skillsPath}?selected=${encodeURIComponent(id)}${edits ? "&edit=1" : ""}`;
}

function Removing({ skill, onClose }: { skill: SkillDetail; onClose: () => void }) {
  const { t } = useI18n();
  const leave = useLeave(skillsPath);
  const remove = useSkillChange(() => personalizeApi.removeSkill(skill.id));
  return (
    <Sheet title={t("phoneScreens.settings.removeQuestion", { name: skill.name })} onClose={onClose}>
      {(close) => (
        <DeleteChoice
          label={t("common.remove")}
          onDone={close}
          onDelete={async () => {
            await remove.mutateAsync(undefined);
            leave();
          }}
        />
      )}
    </Sheet>
  );
}

function Files({ files }: { files: string[] }) {
  const { t } = useI18n();
  if (files.length === 0) return null;
  return (
    <ul className="ph-skill-files">
      {files.slice(0, shownFiles).map((file) => {
        const FileIcon = file.includes("/") ? FolderIcon : FileCodeIcon;
        return (
          <li key={file}>
            <FileIcon size={16} weight="bold" aria-hidden="true" />
            <span className="ph-cut">{file}</span>
          </li>
        );
      })}
      {files.length > shownFiles ? <li>{t("skills.moreFiles", { count: files.length - shownFiles })}</li> : null}
    </ul>
  );
}

export function SkillPage({ skill, offAt }: { skill: SkillDetail; offAt: string | null }) {
  const { t } = useI18n();
  const [removing, setRemoving] = useState(false);
  const stop = useCallback(() => setRemoving(false), []);
  const toggle = useSkillChange((enabled: boolean) => personalizeApi.updateSkill(skill.id, { enabled }));
  const on = toggle.isPending ? toggle.variables : skill.enabled;
  return (
    <PhoneRoom key={skill.id} parent={skillsPath}>
      <h1 className="ph-room-name ph-skill-name mono">{skill.name}</h1>
      <p className="ph-room-line">{skill.description}</p>
      <div className="ph-group">
        <SwitchRow
          label={t("skills.enabled", { name: skill.name })}
          line={toggle.isError ? t("prefs.saveFailed") : null}
          on={on && !offAt}
          disabled={toggle.isPending || offAt !== null}
          onChange={() => toggle.mutate(!skill.enabled, { onError: () => feel("wrong") })}
        />
        <GoRow icon={PencilSimpleIcon} label={t("common.edit")} value="SKILL.md" to={skillPath(skill.id, true)} />
      </div>
      {offAt ? <p className="ph-help">{t("skills.ownOffHelp", { company: offAt })}</p> : null}
      <div className="ph-skill-body">
        <Markdown text={skillBody(skill.content)} />
        <Files files={skill.files} />
      </div>
      {skill.hasScripts ? (
        <p className="ph-help ph-skill-note">
          <TerminalIcon size={18} weight="bold" aria-hidden="true" />
          {t("skills.scriptsNote")}
        </p>
      ) : null}
      <p className="ph-help">
        {skill.sourceRef ? t("skills.from", { source: skill.sourceRef }) : t(sourceLabels[skill.source])}
      </p>
      <div className="ph-group ph-connector-acts">
        <OpenRow icon={TrashIcon} label={t("common.remove")} acts danger onOpen={() => setRemoving(true)} />
      </div>
      {removing ? <Removing skill={skill} onClose={stop} /> : null}
    </PhoneRoom>
  );
}

function SkillText({ skill }: { skill: SkillDetail }) {
  const { t } = useI18n();
  const save = useSkillChange((content: string) => personalizeApi.updateSkill(skill.id, { content }));
  return (
    <TextRoom
      code
      title={t("skills.editLabel", { name: skill.name })}
      text={skill.content}
      parent={skillPath(skill.id)}
      onSave={async (content) => {
        await save.mutateAsync(content);
      }}
      failed={(error) => t(saveProblem(error))}
    />
  );
}

export function PhoneSkillScreen({ id, edits, offAt }: { id: string; edits: boolean; offAt: string | null }) {
  const { t } = useI18n();
  const skill = useSkill(id);
  if (skill.data) return edits ? <SkillText skill={skill.data} /> : <SkillPage skill={skill.data} offAt={offAt} />;
  return (
    <PhoneRoom parent={skillsPath}>
      {skill.isLoading ? (
        <PhoneListSkeleton label={t("common.loading")} />
      ) : (
        <PhoneListError
          error={skill.error}
          title={t("phoneScreens.settings.skillsFailed")}
          text={t("phoneScreens.agents.failedHelp")}
          onRetry={() => skill.refetch()}
        />
      )}
    </PhoneRoom>
  );
}
