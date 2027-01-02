import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { outsideReadsScope, type ApprovalKind, type CommandGrant } from "@polen/shared";
import { SettingRow, SettingSection } from "../../components/setting-row.tsx";
import { ErrorState } from "../../components/states.tsx";
import { request } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { SettingRowsSkeleton } from "../../components/row-skeletons.tsx";

type GrantsResponse = { grants: CommandGrant[] };

export const commandGrantsKey = ["command-grants"] as const;

export const commandGrantsApi = {
  list: () => request<GrantsResponse>("/api/command-grants"),
  forget: (grant: string | null) =>
    request<GrantsResponse>("/api/command-grants", {
      method: "DELETE",
      body: JSON.stringify(grant ? { grant } : { all: true }),
    }),
};

type Translate = ReturnType<typeof useI18n>["t"];

export function grantLabel(grant: string, t: Translate, label?: string, kind?: ApprovalKind): string {
  if (grant === "packages") return t("code.commandGrants.packages");
  if (grant === "code") return t("code.commandGrants.code");
  if (grant.startsWith("site:")) return t("code.commandGrants.site", { site: grant.slice("site:".length) });
  if (grant.startsWith("github_read:"))
    return t("code.commandGrants.githubRead", { repository: grant.slice("github_read:".length) });
  const what = label ?? grant;
  if (grant.startsWith("mcp:") && grant.endsWith(`:${outsideReadsScope}`))
    return t("approval.outsideReads.grant", { app: what });
  return kind ? t(`code.commandGrants.kind.${kind}`, { what }) : what;
}

function chosenText(entry: CommandGrant, locale: string, t: Translate): string {
  const date = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(new Date(entry.at));
  return entry.conversationTitle
    ? t("code.commandGrants.chosenIn", { date, title: entry.conversationTitle })
    : t("code.commandGrants.chosen", { date });
}

export function CommandGrantsSection() {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const grants = useQuery({ queryKey: commandGrantsKey, queryFn: commandGrantsApi.list });
  const forget = useMutation({
    mutationFn: commandGrantsApi.forget,
    onSuccess: (data) => client.setQueryData(commandGrantsKey, data),
  });
  const list = grants.data?.grants ?? [];
  return (
    <SettingSection
      title={t("code.commandGrants.title")}
      help={<p>{t("code.commandGrants.help")}</p>}
      actions={
        list.length > 1 ? (
          <button type="button" className="btn g sm" disabled={forget.isPending} onClick={() => forget.mutate(null)}>
            {t("code.commandGrants.removeAll")}
          </button>
        ) : null
      }
    >
      {grants.isLoading ? <SettingRowsSkeleton rows={2} control="button" /> : null}
      {grants.isError ? <ErrorState error={grants.error} onRetry={() => void grants.refetch()} /> : null}
      {grants.isSuccess && list.length === 0 ? (
        <SettingRow label={t("code.commandGrants.title")} hint={t("code.commandGrants.empty")} />
      ) : null}
      {list.map((entry) => {
        const label = grantLabel(entry.grant, t, entry.label, entry.kind);
        return (
          <SettingRow
            key={entry.grant}
            label={label}
            hint={chosenText(entry, locale, t)}
            control={
              <button
                type="button"
                className="btn g sm"
                aria-label={t("code.commandGrants.removeOne", { what: label })}
                disabled={forget.isPending}
                onClick={() => forget.mutate(entry.grant)}
              >
                {t("code.commandGrants.remove")}
              </button>
            }
          />
        );
      })}
      {forget.isError ? (
        <div className="help err" role="alert">
          {t("code.commandGrants.removeFailed")}
        </div>
      ) : null}
    </SettingSection>
  );
}
