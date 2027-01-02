import { CloudIcon, FolderPlusIcon, GitBranchIcon, LaptopIcon, SparkleIcon } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import {
  autoSelection,
  isAuto,
  modelDisplayName,
  modelTier,
  thinkingHintKey,
  thinkingLevelKey,
  type ModelOption,
  type ThinkingLevel,
} from "@polen/shared";
import { ProviderLogo } from "../../components/brand.tsx";
import { projectsMatching } from "../../components/conversation-project-dialog.tsx";
import { matchesModelSearch } from "../../components/model-menu.tsx";
import { connectionNote, type PickerValue } from "../../components/model-picker.tsx";
import type { useSkillChoices } from "../../components/skill-menu.tsx";
import { thinkingChoices } from "../../components/thinking-picker.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { useModels } from "../../lib/queries.ts";
import type { MicrophoneState } from "../../lib/use-microphones.ts";
import { codeApi, codeKeys } from "../../screens/code/api.ts";
import { useMacFolders, type FolderChoice } from "../../screens/code/folder-attach.tsx";
import { useProjects } from "../../screens/work/projects/api.ts";
import { connectionName } from "../connection-name.ts";
import { FolderIcon } from "../../components/icons.tsx";
import { PageFailure, PageSearch } from "../page-parts.tsx";
import { ChoiceRow, OpenRow } from "../rows.tsx";
import { PhoneListSkeleton } from "../states.tsx";
import { feel } from "../touch.ts";
import { sameModel, withComparison, withModel } from "./pick-model.ts";

export type ChosenProject = { id: string; name: string };

const searchFrom = 8;

export function ThinkingPage({
  levels,
  value,
  onPick,
}: {
  levels: readonly ThinkingLevel[];
  value: ThinkingLevel | null;
  onPick: (level: ThinkingLevel | null) => void;
}) {
  const { t } = useI18n();
  return (
    <div role="radiogroup" aria-label={t("composer.thinking")}>
      {thinkingChoices(levels).map((choice) => (
        <ChoiceRow
          key={choice ?? "auto"}
          label={t(thinkingLevelKey(choice))}
          line={t(thinkingHintKey(choice))}
          chosen={choice === value}
          onPick={() => onPick(choice)}
        />
      ))}
    </div>
  );
}

export function ModelPage({
  value,
  comparing,
  noAuto = false,
  first,
  offers,
  onPick,
}: {
  value: PickerValue;
  comparing: boolean;
  noAuto?: boolean;
  first?: ReactNode;
  offers?: (option: ModelOption) => boolean;
  onPick: (value: PickerValue) => void;
}) {
  const { t } = useI18n();
  const models = useModels();
  const [query, setQuery] = useState("");
  const listed = models.data?.models ?? [];
  const all = offers ? listed.filter(offers) : listed;
  const found = all.filter(
    (option) => matchesModelSearch(option, query) && !(comparing && sameModel(option, value.model)),
  );
  const groups = (models.data?.connections ?? [])
    .map((connection) => ({ connection, options: found.filter((option) => option.connectionId === connection.id) }))
    .filter((group) => group.options.length > 0);
  const chosen = comparing ? value.compareWith : value.model;
  const auto = !comparing && isAuto(value.model);
  const detail = (option: ModelOption) => {
    const tier = modelTier(option.modelId);
    return tier ? t(`picker.${tier}`) : null;
  };
  if (models.isLoading) return <PhoneListSkeleton label={t("common.loading")} />;
  if (models.isError) return <PageFailure text={t("common.somethingWrong")} onRetry={() => void models.refetch()} />;
  return (
    <>
      {all.length > searchFrom ? <PageSearch label={t("picker.search")} value={query} onChange={setQuery} /> : null}
      <div
        role="radiogroup"
        aria-label={t(comparing ? "phoneScreens.add.compareWith" : "phoneScreens.add.model")}
        className="ph-page-groups"
      >
        {query ? null : first}
        {comparing || noAuto || query || all.length === 0 ? null : (
          <ChoiceRow
            lead={<SparkleIcon size={20} weight="fill" className="ph-item-icon" aria-hidden="true" />}
            label={t("picker.auto")}
            line={t("picker.autoHelp")}
            chosen={auto}
            onPick={() => onPick({ ...value, model: { ...autoSelection }, compareWith: null })}
          />
        )}
        {groups.map(({ connection, options }) => {
          const note = connectionNote(t, connection);
          return (
            <section key={connection.id} aria-labelledby={`ph-ai-${connection.id}`}>
              <h3 id={`ph-ai-${connection.id}`} className="ph-page-group">
                <ProviderLogo provider={connection.provider} size={16} />
                <span className="ph-cut">{connectionName(t, connection)}</span>
                {note ? <span className="ph-page-group-note ph-cut">{note}</span> : null}
              </h3>
              {options.map((option) => (
                <ChoiceRow
                  key={option.modelId}
                  label={modelDisplayName(option.label, option.modelId)}
                  line={detail(option)}
                  chosen={!auto && sameModel(option, chosen)}
                  disabled={connection.status === "limited"}
                  onPick={() => onPick(comparing ? withComparison(value, option) : withModel(value, option))}
                />
              ))}
            </section>
          );
        })}
      </div>
      {groups.length === 0 ? (
        <p className="ph-page-note">{query ? t("phoneScreens.search.nothing", { query }) : t("picker.noModels")}</p>
      ) : null}
      <Link className="ph-bt wide ph-page-more" to="/connect" onClick={() => feel("tap")}>
        {t("picker.manage")}
      </Link>
    </>
  );
}

export function SkillsPage({
  skills,
  onPick,
}: {
  skills: ReturnType<typeof useSkillChoices>;
  onPick: (name: string) => void;
}) {
  const { t } = useI18n();
  if (skills.state === "loading") return <PhoneListSkeleton label={t("composer.skills.loading")} />;
  if (skills.state === "error") return <PageFailure text={t("composer.skills.failed")} onRetry={skills.retry} />;
  if (skills.choices.length === 0)
    return (
      <div className="ph-page-note">
        <p>{t("skills.emptyTitle")}</p>
        <Link className="ph-bt" to="/settings/skills" onClick={() => feel("tap")}>
          {t("composer.skills.addInSettings", { settings: t("settings.title"), skills: t("settings.skills") })}
        </Link>
      </div>
    );
  return (
    <ul aria-label={t("composer.skills.list")}>
      {skills.choices.map((skill) => (
        <li key={skill.key} className="ph-page-line">
          <button
            type="button"
            className="ph-item ph-item-slim"
            disabled={skill.alwaysOn}
            onClick={() => {
              feel("pick");
              onPick(skill.name);
            }}
          >
            <span className="ph-grow">
              <span className="ph-item-title ph-cut">{skill.name}</span>
              {skill.description ? <span className="ph-item-line ph-two">{skill.description}</span> : null}
            </span>
            {skill.alwaysOn ? <span className="ph-item-value">{t("skills.alwaysOn")}</span> : null}
          </button>
        </li>
      ))}
    </ul>
  );
}

export function ProjectPage({
  current,
  required = false,
  onPick,
}: {
  current: string | null;
  required?: boolean;
  onPick: (project: ChosenProject | null) => void;
}) {
  const { t } = useI18n();
  const projects = useProjects();
  const [query, setQuery] = useState("");
  const all = projects.data ?? [];
  const shown = projectsMatching(all, query);
  if (projects.isLoading) return <PhoneListSkeleton label={t("common.loading")} />;
  if (projects.isError) return <PageFailure text={t("chat.move.loadFailed")} onRetry={() => void projects.refetch()} />;
  if (all.length === 0) return <p className="ph-page-note">{t("phoneScreens.add.projectsEmpty")}</p>;
  return (
    <>
      {all.length > searchFrom ? (
        <PageSearch label={t("phoneScreens.add.projectSearch")} value={query} onChange={setQuery} />
      ) : null}
      <div role="radiogroup" aria-label={t("phoneScreens.add.project")}>
        {query || required ? null : (
          <ChoiceRow label={t("phoneScreens.add.noProject")} chosen={current === null} onPick={() => onPick(null)} />
        )}
        {shown.map((project) => (
          <ChoiceRow
            key={project.id}
            label={project.name}
            chosen={project.id === current}
            onPick={() => onPick({ id: project.id, name: project.name })}
          />
        ))}
      </div>
      {shown.length === 0 ? <p className="ph-page-note">{t("chat.move.noMatch")}</p> : null}
    </>
  );
}

export function MicrophonePage({ microphones, onPicked }: { microphones: MicrophoneState; onPicked: () => void }) {
  const { t } = useI18n();
  return (
    <>
      {microphones.missing && microphones.saved ? (
        <p className="ph-page-note" role="status">
          {t("work.mic.missing", { name: microphones.saved.label || t("work.mic.saved") })}
        </p>
      ) : null}
      <div role="radiogroup" aria-label={t("work.mic.title")}>
        <ChoiceRow
          label={t("work.mic.default")}
          line={microphones.defaultName || null}
          chosen={microphones.chosenId === null}
          onPick={() => {
            microphones.choose(null);
            onPicked();
          }}
        />
        {microphones.options.map((option, index) => (
          <ChoiceRow
            key={option.deviceId || index}
            label={option.label || t("work.mic.numbered", { number: index + 1 })}
            chosen={!microphones.hidden && option.deviceId === microphones.chosenId}
            disabled={microphones.hidden}
            onPick={() => {
              microphones.choose(option);
              onPicked();
            }}
          />
        ))}
      </div>
      {microphones.hidden ? (
        <div className="ph-page-note">
          <p>{t(microphones.revealFailed ? "work.mic.revealFailed" : "work.mic.hiddenHelp")}</p>
          <button type="button" className="ph-bt" onClick={() => void microphones.reveal()}>
            {t("work.mic.reveal")}
          </button>
        </div>
      ) : null}
    </>
  );
}

function FolderSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <h3 className="ph-page-group">
        <span className="ph-cut">{title}</span>
      </h3>
      {children}
    </section>
  );
}

function FolderLine({ folder, onPick }: { folder: FolderChoice; onPick: (folder: FolderChoice) => void }) {
  return (
    <OpenRow
      icon={folder.device ? LaptopIcon : folder.isGit ? GitBranchIcon : FolderIcon}
      label={folder.name}
      line={folder.branch ? `${folder.path} · ${folder.branch}` : folder.path}
      onOpen={() => onPick(folder)}
    />
  );
}

export function FolderPage({
  place,
  withMacs = true,
  onPick,
  onAdd,
}: {
  place: "this_computer" | "cloud";
  withMacs?: boolean;
  onPick: (folder: FolderChoice) => void;
  onAdd: () => void;
}) {
  const { t } = useI18n();
  const folders = useQuery({ queryKey: codeKeys.folders, queryFn: async () => (await codeApi.folders()).folders });
  const macs = useMacFolders(withMacs && place === "cloud");
  const list = folders.data ?? [];
  if (folders.isLoading) return <PhoneListSkeleton label={t("common.loading")} />;
  if (folders.isError)
    return <PageFailure text={t("code.attach.foldersFailed")} onRetry={() => void folders.refetch()} />;
  const empty = list.length === 0 && macs.length === 0;
  return (
    <>
      {list.length > 0 ? (
        <FolderSection title={t("code.attach.recent")}>
          {list.map((folder) => (
            <FolderLine key={folder.path} folder={folder} onPick={onPick} />
          ))}
        </FolderSection>
      ) : null}
      {macs.map((mac) => (
        <FolderSection key={mac.id} title={t("code.attach.onMac", { name: mac.name })}>
          {mac.folders.map((folder) => (
            <FolderLine key={folder.path} folder={folder} onPick={onPick} />
          ))}
        </FolderSection>
      ))}
      {empty ? (
        <div className="ph-page-note">
          <CloudIcon size={28} weight="fill" aria-hidden="true" />
          <p>{t("code.attach.emptyCloudHelp")}</p>
        </div>
      ) : null}
      <OpenRow
        icon={FolderPlusIcon}
        label={t(place === "cloud" ? "code.attach.addCloudFolder" : "code.attach.chooseFolder")}
        onOpen={onAdd}
      />
      <p className="ph-page-foot">{t("code.attach.branchNote")}</p>
    </>
  );
}
