import { bridgeToolName, requestSecretToolName, type ToolPart } from "@polen/shared";
import type { MessageKey, Vars } from "@polen/shared/i18n";

type Translate = (key: MessageKey, vars?: Vars) => string;

export function isSecretTool(name: string): boolean {
  return bridgeToolName(name) === requestSecretToolName;
}

export function secretToolTitle(part: ToolPart, t: Translate): { verb: string; detail: string } | null {
  if (!isSecretTool(part.name)) return null;
  const input = (part.input ?? {}) as Record<string, unknown>;
  const name = typeof input.name === "string" ? input.name : "";
  const verb =
    part.status === "done"
      ? t("vault.step.saved")
      : part.status === "running" || part.status === "waiting_approval"
        ? t("vault.step.waiting")
        : t("vault.step.notSaved");
  return { verb, detail: name };
}
