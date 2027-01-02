import { ArrowClockwiseIcon, CoinsIcon, TrashIcon } from "../../components/icons.tsx";
import { useMutation } from "@tanstack/react-query";
import { formatUsd, type Connection, type UsageReport } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { api } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { useRefreshAi } from "../../lib/queries.ts";
import {
  isToday,
  planApps,
  resetDay,
  resetHour,
  resetTime,
  usedPercent,
  windowLabel,
  type ConnectionUsage,
} from "../../screens/personalize/ai/connection-use.ts";
import { DeleteChoice } from "../chats/chat-actions.tsx";
import { connectionName } from "../connection-name.ts";
import { OpenRow } from "../rows.tsx";
import { useSheetPages } from "../sheet-pages.tsx";
import { Sheet } from "../sheet.tsx";
import { feel } from "../touch.ts";
import { LimitForm } from "./limit-form.tsx";
import { UseCard } from "./use-card.tsx";

export function connectionUsage(report: UsageReport | undefined, id: string): ConnectionUsage | undefined {
  return report?.connections.find(({ connectionId }) => connectionId === id);
}

function useConnectionWords() {
  const { t, plural, locale } = useI18n();
  const through = (connection: Connection) =>
    connection.kind === "plan"
      ? t("usage.through", { app: planApps[connection.provider] ?? connection.label })
      : undefined;
  const back = (connection: Connection) => {
    const at = resetTime(connection);
    if (!at) return null;
    return isToday(at)
      ? t("phoneScreens.settings.backAt", { time: resetHour(locale, at) })
      : t("phoneScreens.settings.backOn", { day: resetDay(locale, at) });
  };
  const line = (connection: Connection, report: UsageReport | undefined, modelCount: number) => {
    if (connection.status === "error") return t(`connectError.${connection.errorCode ?? "unknown"}` as MessageKey);
    if (connection.kind === "api_key") {
      if (!report) return null;
      const usage = connectionUsage(report, connection.id);
      const spent = formatUsd(usage?.costMicros ?? 0);
      return usage && usage.limitMicros !== null
        ? t("usage.keySpend", { spent, limit: formatUsd(usage.limitMicros) })
        : t("usage.keySpendNoLimit", { spent });
    }
    if (connection.kind !== "plan") return plural("usage.localModels", modelCount);
    if (connection.status === "limited") return t("usage.limitedNow");
    const percent = usedPercent(connection, undefined);
    return percent === null
      ? through(connection)
      : t("phoneScreens.settings.windowUsed", { window: t(windowLabel(connection.usageWindow?.window)), percent });
  };
  return { through, back, line };
}

export function ConnectionCard({
  connection,
  report,
  modelCount,
  onOpen,
}: {
  connection: Connection;
  report: UsageReport | undefined;
  modelCount: number;
  onOpen: () => void;
}) {
  const { t } = useI18n();
  const words = useConnectionWords();
  const usage = connectionUsage(report, connection.id);
  const { kind, status } = connection;
  const blocked = usage?.state === "blocked" || (kind === "api_key" && report?.keys.state === "blocked");
  return (
    <UseCard
      name={connectionName(t, connection)}
      kind={t(kind === "plan" ? "phoneScreens.settings.ownAccount" : (`kind.${kind}` as MessageKey))}
      percent={usedPercent(connection, usage)}
      line={words.line(connection, report, modelCount) ?? null}
      end={status === "error" ? null : blocked ? t("usage.blockedTag") : words.back(connection)}
      tone={status === "error" ? "error" : status === "limited" || blocked ? "warning" : undefined}
      onOpen={onOpen}
    />
  );
}

export function ConnectionSheet({
  connection,
  report,
  onClose,
}: {
  connection: Connection;
  report: UsageReport | undefined;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const refresh = useRefreshAi();
  const words = useConnectionWords();
  const { page, open, lead } = useSheetPages<"acts" | "limit" | "remove">("acts");
  const check = useMutation({ mutationFn: () => api.checkConnection(connection.id), onSettled: refresh });
  const remove = useMutation({ mutationFn: () => api.removeConnection(connection.id), onSettled: refresh });
  const name = connectionName(t, connection);
  const limit = connectionUsage(report, connection.id)?.limitMicros ?? null;
  const title = {
    acts: name,
    limit: t("usage.keyLimitTitle", { name }),
    remove: t("phoneScreens.settings.removeQuestion", { name }),
  }[page];
  const sub = { acts: words.through(connection), limit: t("usage.keyLimitHelp"), remove: undefined }[page];
  return (
    <Sheet title={title} sub={sub} lead={lead} onClose={onClose}>
      {(close) =>
        page === "limit" ? (
          <LimitForm
            label={title}
            initialMicros={limit}
            body={(micros) => ({ connection: { connectionId: connection.id, micros } })}
            onDone={close}
          />
        ) : page === "remove" ? (
          <DeleteChoice
            label={t("common.remove")}
            onDone={close}
            onDelete={async () => {
              await remove.mutateAsync();
            }}
          />
        ) : (
          <>
            <OpenRow
              icon={ArrowClockwiseIcon}
              label={t(check.isPending ? "connect.checking" : "connect.checkAgain")}
              line={check.isError ? t("common.somethingWrong") : null}
              acts
              disabled={check.isPending}
              onOpen={() => check.mutate(undefined, { onSuccess: close, onError: () => feel("wrong") })}
            />
            {connection.kind === "api_key" && report ? (
              <OpenRow
                icon={CoinsIcon}
                label={t("usage.setKeyLimit")}
                value={limit === null ? t("usage.noLimit") : formatUsd(limit)}
                onOpen={() => open("limit")}
              />
            ) : null}
            <OpenRow icon={TrashIcon} label={t("common.remove")} acts danger onOpen={() => open("remove")} />
          </>
        )
      }
    </Sheet>
  );
}
