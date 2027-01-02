import type { Icon } from "@phosphor-icons/react";
import { useI18n } from "../../lib/i18n.tsx";
import { useAgentAccess } from "../../screens/agents/api.ts";
import { usePersonalAgent } from "../../screens/agents/personal/api.ts";
import { useTasks } from "../../screens/tasks/api.ts";
import { taskList } from "../../screens/tasks/task-list-model.ts";
import { AppsIcon, CompanyAgentsLineIcon, ProjectsIcon, TasksIcon } from "../../components/icons.tsx";
import { MenuGroup, MenuRow } from "./menu-parts.tsx";

const placed = (PlaceIcon: Icon) => <PlaceIcon size={20} aria-hidden="true" />;

function useTasksWaiting(): number {
  const agent = usePersonalAgent().data;
  const tasks = useTasks().data;
  return taskList(agent && agent.status !== "off" ? agent : null, tasks ?? [], new Date()).waiting.length;
}

export function MenuPlaces() {
  const { t, plural } = useI18n();
  const waiting = useTasksWaiting();
  const company = useAgentAccess();
  return (
    <MenuGroup id="more" title={t("phoneScreens.menu.more")}>
      <ul>
        <MenuRow to="/projects" lead={placed(ProjectsIcon)} title={t("nav.projects")} />
        <MenuRow
          to="/tasks"
          lead={placed(TasksIcon)}
          title={t("tasks.nav")}
          end={
            waiting > 0 ? (
              <span className="ph-under-end num">{plural("phoneScreens.menu.tasksWaiting", waiting)}</span>
            ) : null
          }
        />
        <MenuRow to="/apps" lead={placed(AppsIcon)} title={t("nav.apps")} />
        {company.allowed ? (
          <MenuRow to="/agents/company" lead={placed(CompanyAgentsLineIcon)} title={t("personalAgent.companyAgents")} />
        ) : null}
      </ul>
    </MenuGroup>
  );
}
