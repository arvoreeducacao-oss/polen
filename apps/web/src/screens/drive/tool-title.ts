import { bridgeToolName, driveToolNames, type ToolPart } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

export function driveToolTitle(part: ToolPart, t: Translate): { verb: string; detail: string } | null {
  const name = bridgeToolName(part.name);
  if (name !== driveToolNames.search && name !== driveToolNames.read) return null;
  const searching = name === driveToolNames.search;
  if (part.status === "error") return { verb: t("drive.tool.failed"), detail: "" };
  const running = part.status === "running";
  const verb = searching
    ? t(running ? "drive.tool.searching" : "drive.tool.searched")
    : t(running ? "drive.tool.reading" : "drive.tool.read");
  const input = (part.input ?? {}) as Record<string, unknown>;
  return { verb, detail: searching && typeof input.query === "string" ? input.query : "" };
}
