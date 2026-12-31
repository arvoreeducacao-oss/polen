import {
  BinocularsIcon,
  BrainIcon,
  BriefcaseIcon,
  CameraIcon,
  ColumnsIcon,
  CubeIcon,
  FileTextIcon,
  FolderSimpleIcon,
  GlobeSimpleIcon,
  ImagesIcon,
  LightningIcon,
  MicrophoneIcon,
  type Icon,
} from "@phosphor-icons/react";
import { isAuto, modelDisplayName, thinkingLevelKey } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { microphoneName } from "../../components/microphone-picker.tsx";
import type { PickerValue } from "../../components/model-picker.tsx";
import { useSkillChoices } from "../../components/skill-menu.tsx";
import type { ComposerDraft } from "../../components/use-composer-draft.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { useModels } from "../../lib/queries.ts";
import { useMicrophones } from "../../lib/use-microphones.ts";
import { useFolderAvailability, type FolderChoice } from "../../screens/code/folder-attach.tsx";
import { OpenRow, SwitchRow } from "../rows.tsx";
import { useSheetPages } from "../sheet-pages.tsx";
import { Sheet } from "../sheet.tsx";
import { feel } from "../touch.ts";
import {
  FolderPage,
  MicrophonePage,
  ModelPage,
  ProjectPage,
  SkillsPage,
  ThinkingPage,
  type ChosenProject,
} from "./add-pages.tsx";
import { withSkill } from "./add-text.ts";
import { chosenModel } from "./pick-model.ts";

export type FileSource = "camera" | "photos" | "files";

export type FolderOption = {
  disabled?: boolean;
  onPick: (folder: FolderChoice) => void;
  onAdd: () => void;
};

export type ProjectOption = {
  current: ChosenProject | null;
  onPick: (project: ChosenProject | null) => void;
};

type Page = "all" | "thinking" | "model" | "compare" | "skills" | "project" | "microphone" | "folder";

const pageTitles: Record<Page, MessageKey> = {
  all: "phoneScreens.add.title",
  thinking: "composer.thinking",
  model: "phoneScreens.add.model",
  compare: "phoneScreens.add.compareWith",
  skills: "settings.skills",
  project: "phoneScreens.add.project",
  microphone: "phoneScreens.add.microphone",
  folder: "code.attach.workInFolder",
};

const sources: { id: FileSource; icon: Icon; label: MessageKey }[] = [
  { id: "camera", icon: CameraIcon, label: "phoneScreens.add.camera" },
  { id: "photos", icon: ImagesIcon, label: "phoneScreens.add.photos" },
  { id: "files", icon: FileTextIcon, label: "phoneScreens.add.files" },
];

function FolderRow({ disabled, onOpen }: { disabled?: boolean; onOpen: () => void }) {
  const { t } = useI18n();
  const { available, why } = useFolderAvailability(disabled);
  return (
    <OpenRow
      icon={FolderSimpleIcon}
      label={t("code.attach.workInFolder")}
      line={why}
      disabled={!available}
      onOpen={onOpen}
    />
  );
}

function FolderPlace({ folder, close }: { folder: FolderOption; close: () => void }) {
  const { place } = useFolderAvailability(folder.disabled);
  if (!place) return null;
  return (
    <FolderPage
      place={place}
      onPick={(picked) => {
        folder.onPick(picked);
        close();
      }}
      onAdd={() => {
        folder.onAdd();
        close();
      }}
    />
  );
}

export function AddSheet({
  draft,
  picker,
  onPickerChange,
  hideTools = false,
  hidePicker = false,
  project,
  folder,
  onSource,
  onClose,
}: {
  draft: ComposerDraft;
  picker: PickerValue;
  onPickerChange: (value: PickerValue) => void;
  hideTools?: boolean;
  hidePicker?: boolean;
  project?: ProjectOption;
  folder?: FolderOption;
  onSource: (source: FileSource) => void;
  onClose: () => void;
}) {
  const { t, plural } = useI18n();
  const { page, open, back, lead } = useSheetPages<Page>("all");
  const models = useModels().data?.models ?? [];
  const skills = useSkillChoices(true);
  const microphones = useMicrophones();
  const model = chosenModel(models, picker.model);
  const compared = chosenModel(models, picker.compareWith);
  const alwaysOn = skills.choices.filter((skill) => skill.alwaysOn).length;
  const pickModel = (value: PickerValue) => {
    onPickerChange(value);
    back();
  };

  return (
    <Sheet title={t(pageTitles[page])} lead={lead} onClose={onClose}>
      {(close) =>
        page === "thinking" ? (
          <ThinkingPage
            levels={draft.levels}
            value={draft.shownLevel}
            onPick={(level) => {
              draft.pickLevel(level);
              back();
            }}
          />
        ) : page === "model" || page === "compare" ? (
          <ModelPage value={picker} comparing={page === "compare"} onPick={pickModel} />
        ) : page === "skills" ? (
          <SkillsPage
            skills={skills}
            onPick={(name) => {
              draft.setText((text) => withSkill(text, name));
              close();
            }}
          />
        ) : page === "project" && project ? (
          <ProjectPage
            current={project.current?.id ?? null}
            onPick={(picked) => {
              project.onPick(picked);
              back();
            }}
          />
        ) : page === "microphone" ? (
          <MicrophonePage microphones={microphones} onPicked={back} />
        ) : page === "folder" && folder ? (
          <FolderPlace folder={folder} close={close} />
        ) : (
          <>
            <div className="ph-sources">
              {sources.map(({ id, icon: SourceIcon, label }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    feel("tap");
                    onSource(id);
                    close();
                  }}
                >
                  <SourceIcon size={24} weight="fill" aria-hidden="true" />
                  {t(label)}
                </button>
              ))}
            </div>
            <div className="ph-sheet-rows">
              {hideTools ? null : (
                <>
                  <SwitchRow
                    icon={GlobeSimpleIcon}
                    label={t("composer.webSearch")}
                    on={draft.tools.webSearch}
                    onChange={() => draft.setTools((tools) => ({ ...tools, webSearch: !tools.webSearch }))}
                  />
                  <SwitchRow
                    icon={BinocularsIcon}
                    label={t("composer.research")}
                    on={draft.tools.research}
                    onChange={() => draft.setTools((tools) => ({ ...tools, research: !tools.research }))}
                  />
                  {draft.thinkingShown ? (
                    <OpenRow
                      icon={BrainIcon}
                      label={t("composer.thinking")}
                      value={t(thinkingLevelKey(draft.shownLevel))}
                      onOpen={() => open("thinking")}
                    />
                  ) : null}
                </>
              )}
              {hidePicker ? null : (
                <>
                  <OpenRow
                    icon={CubeIcon}
                    label={t("phoneScreens.add.model")}
                    value={
                      isAuto(picker.model)
                        ? t("picker.auto")
                        : model
                          ? modelDisplayName(model.label, model.modelId)
                          : null
                    }
                    onOpen={() => open("model")}
                  />
                  {models.length > 1 || picker.compareWith ? (
                    <SwitchRow
                      icon={ColumnsIcon}
                      label={t("phoneScreens.add.compare")}
                      line={compared ? modelDisplayName(compared.label, compared.modelId) : null}
                      on={Boolean(picker.compareWith)}
                      onChange={() => {
                        if (picker.compareWith) onPickerChange({ ...picker, compareWith: null });
                        else open("compare");
                      }}
                    />
                  ) : null}
                </>
              )}
              <OpenRow
                icon={LightningIcon}
                label={t("settings.skills")}
                value={alwaysOn > 0 ? plural("phoneScreens.add.skillsOn", alwaysOn) : null}
                onOpen={() => open("skills")}
              />
              {project ? (
                <OpenRow
                  icon={BriefcaseIcon}
                  label={t("phoneScreens.add.project")}
                  value={project.current?.name ?? null}
                  onOpen={() => open("project")}
                />
              ) : null}
              {folder ? <FolderRow disabled={folder.disabled} onOpen={() => open("folder")} /> : null}
              {microphones.supported ? (
                <OpenRow
                  icon={MicrophoneIcon}
                  label={t("phoneScreens.add.microphone")}
                  value={microphoneName(microphones, t("work.mic.default"))}
                  onOpen={() => open("microphone")}
                />
              ) : null}
            </div>
          </>
        )
      }
    </Sheet>
  );
}
