import type { Connector, ToolRule } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

export const toolRules: ToolRule[] = ["allow", "ask", "never"];

export const toolRuleLabels: Record<ToolRule, MessageKey> = {
  allow: "connectors.ruleAllow",
  ask: "connectors.ruleAsk",
  never: "connectors.ruleNever",
};

export function connectorFails(connector: Pick<Connector, "enabled" | "status" | "companyBlocked">): boolean {
  if (!connector.enabled || connector.companyBlocked) return false;
  return connector.status === "needs_auth" || connector.status === "error";
}

export function connectorState(connector: Connector, t: Translate): string {
  if (connector.companyBlocked) return t("connectors.companyBlockedShort");
  if (!connector.enabled) return t("connectors.off");
  if (connector.status === "checking") return t("connectors.connecting");
  if (connector.status === "needs_auth") return t("connectors.needsSignInShort");
  if (connector.status === "error") return t(`connectors.error.${connector.errorCode ?? "unknown"}` as MessageKey);
  if (connector.transport === "stdio") return connector.command ?? "";
  if (connector.signedIn) return t("connectors.remoteSignedIn");
  if (connector.hasToken) return t("connectors.remoteToken");
  return t("connectors.remote");
}
