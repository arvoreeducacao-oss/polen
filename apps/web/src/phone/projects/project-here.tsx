import { Link, useParams } from "react-router";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { useProject } from "../../screens/work/projects/api.ts";
import { ProjectsIcon } from "../../components/icons.tsx";
import { PhoneRoom } from "../room.tsx";
import { PhoneBlank, PhoneListError, PhoneListSkeleton } from "../states.tsx";
import { feel } from "../touch.ts";
import { projectsPath } from "./paths.ts";

export function useProjectHere() {
  const { projectId } = useParams();
  return useProject(projectId);
}

export function ProjectNotReady({ query }: { query: ReturnType<typeof useProject> }) {
  const { t } = useI18n();
  const gone = query.error instanceof ApiError && query.error.status === 404;
  return (
    <PhoneRoom parent={projectsPath}>
      {gone ? (
        <PhoneBlank icon={<ProjectsIcon size={30} weight="bold" />} title={t("work.projects.notFound")}>
          <Link className="ph-bt" to={projectsPath} replace onClick={() => feel("tap")}>
            {t("work.projects.backToList")}
          </Link>
        </PhoneBlank>
      ) : query.isLoading ? (
        <PhoneListSkeleton label={t("common.loading")} />
      ) : (
        <PhoneListError
          error={query.error}
          title={t("phoneScreens.projects.oneFailed")}
          text={t("phoneScreens.projects.failedHelp")}
          onRetry={() => query.refetch()}
        />
      )}
    </PhoneRoom>
  );
}
