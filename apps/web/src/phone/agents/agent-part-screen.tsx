import type { ReactNode } from "react";
import { Navigate } from "react-router";
import { useAgentPage, type AgentPageContext } from "../../screens/agents/agent-frame.tsx";
import { ApiSection } from "../../screens/agents/api-section.tsx";
import { ComputerSection } from "../../screens/agents/computer-section.tsx";
import { ConnectorsSection } from "../../screens/agents/connectors-section.tsx";
import { DriveFolderSection } from "../../screens/agents/drive-folder-section.tsx";
import { PeopleSection } from "../../screens/agents/people-section.tsx";
import { PlacesSection } from "../../screens/agents/places-section.tsx";
import { SkillsSection } from "../../screens/agents/skills-section.tsx";
import { usePhoneScreens } from "../phone-screens.ts";
import { PhoneAgentPart } from "./frame.tsx";
import { agentPath, type AgentPart } from "./parts.ts";

const sections: Record<AgentPart, (context: AgentPageContext) => ReactNode> = {
  where: PlacesSection,
  skills: SkillsSection,
  folder: DriveFolderSection,
  tools: ConnectorsSection,
  computer: ComputerSection,
  api: ApiSection,
  team: PeopleSection,
};

export function AgentPartRoute({ part }: { part: AgentPart }) {
  const context = useAgentPage();
  const Section = sections[part];
  if (!usePhoneScreens()) return <Navigate to={agentPath(context.agent.slug)} replace />;
  return (
    <PhoneAgentPart parent={agentPath(context.agent.slug)}>
      <Section {...context} />
    </PhoneAgentPart>
  );
}
