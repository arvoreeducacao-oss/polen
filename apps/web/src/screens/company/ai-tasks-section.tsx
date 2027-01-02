import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { autoKindKey, type CompanyModelRule, type ModelTier, type TaskKind } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { HelpTip } from "../../components/help-tip.tsx";
import { SelectMenu, type SelectGroup } from "../../components/select-menu.tsx";
import { ErrorState } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { aiTaskRows, automaticChoice, chatModelGroups, choiceModel } from "./ai-tasks.ts";
import { companyApi, companyKeys } from "./api.ts";
import { useAiTasks, useCompanyConnections } from "./queries.ts";
import { TableSkeleton } from "./table-skeleton.tsx";

const tierText: Record<ModelTier, MessageKey> = {
  capable: "company.aiTasks.tier.capable",
  balanced: "company.aiTasks.tier.balanced",
  fast: "company.aiTasks.tier.fast",
};

export function AiTasksSection({ rules, company }: { rules: readonly CompanyModelRule[]; company: string }) {
  const { t } = useI18n();
  const client = useQueryClient();
  const tasks = useAiTasks();
  const connections = useCompanyConnections();
  const [failed, setFailed] = useState<TaskKind | null>(null);
  const save = useMutation({
    mutationFn: ({ kind, value }: { kind: TaskKind; value: string }) => companyApi.setAiTask(kind, choiceModel(value)),
    onMutate: () => setFailed(null),
    onSuccess: (view) => {
      client.setQueryData(companyKeys.aiTasks, view);
      void client.invalidateQueries({ queryKey: companyKeys.me });
    },
    onError: (_error, { kind }) => setFailed(kind),
  });

  const modelGroups = chatModelGroups(rules);
  const groups: SelectGroup<string>[] = [
    { options: [{ value: automaticChoice, label: t("company.aiTasks.auto") }] },
    ...modelGroups.map((group) => ({
      label: connections.data?.connections.find((connection) => connection.id === group.connectionId)?.label,
      options: group.models,
    })),
  ];

  return (
    <>
      <div className="co-section-head">
        <div className="help-head">
          <h2 className="h2">{t("company.aiTasks.title")}</h2>
          <HelpTip label={t("common.helpAbout", { topic: t("company.aiTasks.title") })}>
            <p>{t("company.aiTasks.note")}</p>
          </HelpTip>
        </div>
      </div>
      <p className="sub2">{t("company.aiTasks.help")}</p>
      {tasks.isLoading ? (
        <TableSkeleton grid="ai-tasks-grid" columns={3} rows={5} />
      ) : tasks.error || !tasks.data ? (
        <ErrorState error={tasks.error} onRetry={() => void tasks.refetch()} />
      ) : modelGroups.length === 0 ? (
        <p className="sub2 faint">{t("company.aiTasks.empty")}</p>
      ) : (
        <div className="card co-table" role="table" aria-label={t("company.aiTasks.title")}>
          <div className="co-row co-head ai-tasks-grid" role="row">
            <span role="columnheader">{t("company.aiTasks.colKind")}</span>
            <span role="columnheader">{t("company.aiTasks.colDefault")}</span>
            <span role="columnheader">{t("company.aiTasks.colModel", { company })}</span>
          </div>
          {aiTaskRows(tasks.data.tasks).map((row) => {
            const kind = t(autoKindKey(row.kind));
            return (
              <div key={row.kind} className="co-row ai-tasks-grid ai-tasks-row" role="row">
                <span role="cell" className="ai-task-kind">
                  {kind}
                </span>
                <span role="cell" className="faint">
                  {t(tierText[row.tier])}
                </span>
                <span role="cell" className="ai-task-choice">
                  <SelectMenu
                    label={t("company.aiTasks.choose", { kind })}
                    value={row.value}
                    groups={groups}
                    fill
                    disabled={save.isPending && save.variables?.kind === row.kind}
                    onChange={(value) => save.mutate({ kind: row.kind, value })}
                  />
                  {failed === row.kind ? (
                    <span className="co-ai-failed" role="alert">
                      {t("company.aiTasks.saveFailed", { kind })}
                    </span>
                  ) : null}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
