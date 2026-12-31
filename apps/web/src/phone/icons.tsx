import type { Icon, IconProps } from "@phosphor-icons/react";
import { forwardRef } from "react";
import { iconPaths, type IconPath } from "./app-icons.ts";

function drawnIcon(name: string, resting: IconPath[], filled = resting): Icon {
  const Drawn = forwardRef<SVGSVGElement, IconProps>(({ size = 24, weight, ...rest }, ref) => (
    <svg ref={ref} width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" {...rest}>
      {(weight === "fill" ? filled : resting).map(({ d, line, solid, holes }) => (
        <path
          key={d}
          d={d}
          fill={solid ? "currentColor" : "none"}
          fillRule={holes ? "evenodd" : undefined}
          stroke={line ? "currentColor" : undefined}
          strokeWidth={line}
          strokeLinecap={line ? "round" : undefined}
          strokeLinejoin={line ? "round" : undefined}
        />
      ))}
    </svg>
  ));
  Drawn.displayName = name;
  return Drawn;
}

export const ChatIcon = drawnIcon("ChatIcon", iconPaths.chats, iconPaths.chatsOn);
export const AgentIcon = drawnIcon("AgentIcon", iconPaths.agent, iconPaths.agentOn);
export const CompanyAgentsIcon = drawnIcon("CompanyAgentsIcon", iconPaths.agents);
export const FolderIcon = drawnIcon("FolderIcon", iconPaths.drive, iconPaths.driveOn);
export const ComposeIcon = drawnIcon("ComposeIcon", iconPaths.compose);
export const CompanyAgentsLineIcon = drawnIcon("CompanyAgentsLineIcon", iconPaths.agentsLine);
export const MenuIcon = drawnIcon("MenuIcon", iconPaths.menu);
export const SearchIcon = drawnIcon("SearchIcon", iconPaths.search);
export const SettingsIcon = drawnIcon("SettingsIcon", iconPaths.settings);
export const ProjectsIcon = drawnIcon("ProjectsIcon", iconPaths.projects);
export const TasksIcon = drawnIcon("TasksIcon", iconPaths.tasks);
export const AppsIcon = drawnIcon("AppsIcon", iconPaths.apps);
export const ResearchIcon = drawnIcon("ResearchIcon", iconPaths.research);
export const PictureIcon = drawnIcon("PictureIcon", iconPaths.image);
export const TemporaryIcon = drawnIcon("TemporaryIcon", iconPaths.temporary);
