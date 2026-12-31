import { analysisToolName, bridgeToolName, type ToolPart } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

export function analysisToolTitle(part: ToolPart, t: Translate): { verb: string; detail: string } | null {
  if (bridgeToolName(part.name) !== analysisToolName) return null;
  const verb =
    part.status === "running"
      ? t("analysis.tool.analyzing")
      : part.status === "error"
        ? t("analysis.tool.failed")
        : t("analysis.tool.analyzed");
  return { verb, detail: "" };
}
