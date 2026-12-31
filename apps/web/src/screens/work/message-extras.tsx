import { bridgeToolName, type Message, type MessagePart, openSettingsToolName, type ToolPart } from "@polen/shared";
import { ResearchCard, isResearchMessage, workHidesTool as researchHidesTool } from "./research/research-card.tsx";

export function workHidesTool(part: ToolPart, parts: MessagePart[]): boolean {
  return bridgeToolName(part.name) === openSettingsToolName || researchHidesTool(part, parts);
}

export function WorkMessageTop({ message }: { message: Message }) {
  if (!isResearchMessage(message.parts)) return null;
  return <ResearchCard message={message} />;
}
