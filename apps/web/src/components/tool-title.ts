import {
  agentConversationsToolName,
  bridgeToolName,
  nameConversationToolName,
  OpenSettingsInput,
  openSettingsToolName,
  personalizeToolLabels,
  projectToolLabels,
  projectToolNames,
  serviceStep,
  taskToolLabels,
  type ToolPart,
} from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { analysisToolTitle } from "../screens/analysis/tool-title.ts";
import { browserToolTitle } from "../screens/code/browser-tool-title.ts";
import { driveToolTitle } from "../screens/drive/tool-title.ts";
import { settingsPageLabel } from "../screens/personalize/settings-links.tsx";
import { secretToolTitle } from "../screens/personalize/vault/tool-title.ts";
import { videoStepTitle, workToolTitle } from "../screens/work/tool-titles.ts";

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

function movedProjectName(output: string | null): string | null | undefined {
  if (!output) return undefined;
  try {
    const parsed = JSON.parse(output) as { project?: { name?: unknown } | null };
    if (parsed.project === null) return null;
    return typeof parsed.project?.name === "string" ? parsed.project.name : undefined;
  } catch {
    return undefined;
  }
}

function projectToolDetail(part: ToolPart, name: string, t: Translate): string | null {
  const input = (part.input ?? {}) as Record<string, unknown>;
  if (name === projectToolNames.list) return "";
  if (name === projectToolNames.find)
    return typeof input.words === "string" && input.words.trim() ? input.words : t("work.tool.allChats");
  if (name !== projectToolNames.move) return null;
  if (part.status === "running") return t("work.tool.waitingApproval");
  const project = movedProjectName(part.output);
  if (project === undefined) return t("work.tool.nothingMoved");
  return project ?? t("work.tool.outOfProjects");
}

export function toolTitle(
  part: ToolPart,
  t: Translate,
  personOf?: (id: string) => string | null,
): { verb: string; detail: string } {
  const work =
    workToolTitle(part, t) ??
    videoStepTitle(part, t) ??
    analysisToolTitle(part, t) ??
    driveToolTitle(part, t) ??
    browserToolTitle(part, t) ??
    secretToolTitle(part, t);
  if (work) return work;
  const input = (part.input ?? {}) as Record<string, unknown>;
  const query = typeof input.query === "string" ? input.query : typeof input.url === "string" ? input.url : part.title;
  const name = part.name.toLowerCase();
  if (name === "web_search" || name === "websearch" || name === "web_search_call")
    return { verb: t("tool.webSearch"), detail: query ?? "" };
  if (name === "webfetch" || name === "web_fetch") return { verb: t("tool.webFetch"), detail: query ?? "" };
  if (name === "command_execution") return { verb: t("tool.command"), detail: part.title ?? "" };
  if (bridgeToolName(name) === openSettingsToolName) {
    const page = OpenSettingsInput.safeParse(part.input);
    return { verb: t("tool.openSettings"), detail: page.success ? t(settingsPageLabel(page.data.page)) : "" };
  }
  if (name === agentConversationsToolName) {
    const id = typeof input.conversation_id === "string" ? input.conversation_id : "";
    return { verb: t(id ? "tool.agentReadConversation" : "tool.agentListConversations"), detail: "" };
  }
  if (name === nameConversationToolName) {
    return { verb: t("tool.namedChat"), detail: typeof input.title === "string" ? input.title : "" };
  }
  const unprefixed = bridgeToolName(name);
  const areaLabel = personalizeToolLabels[name] ?? taskToolLabels[unprefixed] ?? projectToolLabels[unprefixed];
  const projectDetail = projectToolDetail(part, unprefixed, t);
  if (areaLabel && projectDetail !== null) return { verb: t(areaLabel as MessageKey), detail: projectDetail };
  if (areaLabel) {
    const named = typeof input.name === "string" ? input.name : typeof input.title === "string" ? input.title : query;
    const detail = typeof input.text === "string" ? input.text : named;
    return { verb: t(areaLabel as MessageKey), detail: detail ?? "" };
  }
  const step = serviceStep(part, t, personOf);
  if (step) return step;
  if (part.label) return { verb: part.label, detail: part.title ?? "" };
  return { verb: part.name || t("tool.generic"), detail: part.title ?? "" };
}
