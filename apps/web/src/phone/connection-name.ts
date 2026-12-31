import { providers, type Connection, type ProviderId } from "@polen/shared";
import type { useI18n } from "../lib/i18n.tsx";

const planMakers: Partial<Record<ProviderId, string>> = {
  claude_code: "Claude",
  codex: "ChatGPT",
  gemini_cli: "Gemini",
};

export function connectionName(
  t: ReturnType<typeof useI18n>["t"],
  { provider, label }: Pick<Connection, "provider" | "label">,
): string {
  const maker = planMakers[provider];
  return maker && label === providers[provider].name ? t("phoneScreens.settings.plan", { app: maker }) : label;
}
