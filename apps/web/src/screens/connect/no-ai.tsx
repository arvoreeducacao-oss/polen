import { PlugsConnectedIcon } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import type { MyCompany } from "@polen/shared";
import { Link } from "react-router";
import { api } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { keys } from "../../lib/queries.ts";
import { useCompanyMe } from "../company/queries.ts";
import { useCompanyAccount } from "../welcome/account.ts";

export function aiSetupPath(local: boolean, linked: boolean): "/welcome" | "/connect" {
  return local && !linked ? "/welcome" : "/connect";
}

const readablePaths = ["/c/", "/search", "/files"];
const sectionsWithoutAi = ["/settings", "/agents", "/drive", "/screenbook"];
const setupLaterKey = "polen.aiSetup.later";

export const companyAiSetupPath = "/settings/company/connections";

export function opensWithoutAi(pathname: string, conversations: number): boolean {
  return (
    conversations > 0 ||
    readablePaths.some((path) => pathname.startsWith(path)) ||
    sectionsWithoutAi.some((section) => pathname === section || pathname.startsWith(`${section}/`))
  );
}

export function aiSetupLater(): boolean {
  try {
    return localStorage.getItem(setupLaterKey) === "1";
  } catch {
    return false;
  }
}

export function setUpAiLater(): void {
  try {
    localStorage.setItem(setupLaterKey, "1");
  } catch {
    return;
  }
}

export function noAiRedirect(input: {
  pathname: string;
  conversations: number;
  ownConnections: number;
  companyConnections: number;
  local: boolean;
  linked: boolean;
  setupLater: boolean;
}): "/welcome" | "/connect" | null {
  if (input.ownConnections > 0 || input.companyConnections > 0 || input.setupLater) return null;
  if (input.pathname === "/connect" || opensWithoutAi(input.pathname, input.conversations)) return null;
  return aiSetupPath(input.local, input.linked);
}

export function setsUpCompanyAi(company: Pick<MyCompany, "person" | "connections"> | null | undefined): boolean {
  return company?.person.role === "admin" && company.connections.length === 0;
}

export function useNoAi() {
  const me = useQuery({ queryKey: keys.me, queryFn: api.me, retry: false });
  const local = me.data !== undefined && me.data.mode !== "server";
  const account = useCompanyAccount(local);
  const company = useCompanyMe();
  return {
    none: me.data?.connections === 0 && !company.isLoading && (company.data?.connections.length ?? 0) === 0,
    setupPath: aiSetupPath(local, account.data?.status === "linked"),
    removed: local && account.data?.status === "removed",
  };
}

export function NoAiComposer() {
  const { t } = useI18n();
  const { setupPath, removed } = useNoAi();
  return (
    <div className="composer no-ai-composer" role="status">
      <PlugsConnectedIcon size={18} className="muted" />
      <span className="no-ai-text">{removed ? t("noAi.removed") : t("noAi.reply")}</span>
      <Link className="btn p sm" to={setupPath}>
        {removed ? t("noAi.signInAgain") : t("noAi.connect")}
      </Link>
    </div>
  );
}
