import type { Project } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { useSaveProject } from "../../screens/work/projects/project-changes.ts";
import { TextRoom } from "../text-room.tsx";
import { projectPath } from "./paths.ts";
import { ProjectNotReady, useProjectHere } from "./project-here.tsx";
import "./projects.css";

const instructionsLimit = 20_000;

function Instructions({ project }: { project: Project }) {
  const { t } = useI18n();
  const save = useSaveProject(project.id);
  return (
    <TextRoom
      title={t("work.project.instructions")}
      line={t("phoneScreens.projects.instructionsHelp", { name: project.name })}
      text={project.instructions}
      placeholder={t("work.project.instructionsPlaceholder")}
      maxLength={instructionsLimit}
      parent={projectPath(project.id)}
      onSave={async (instructions) => {
        await save({ instructions });
      }}
      failed={() => t("work.project.scopeSaveFailed")}
    />
  );
}

export function PhoneProjectInstructionsScreen() {
  const query = useProjectHere();
  return query.data ? (
    <Instructions key={query.data.project.id} project={query.data.project} />
  ) : (
    <ProjectNotReady query={query} />
  );
}
