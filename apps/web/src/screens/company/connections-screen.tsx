import { EyeSlashIcon, KeyIcon, LinkIcon, PlusIcon } from "@phosphor-icons/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate } from "react-router";
import type { CompanyConnection } from "@polen/shared";
import { ProviderLogo } from "../../components/brand.tsx";
import { EmptyState, ErrorState } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { SettingsPage } from "../personalize/settings-layout.tsx";
import { companyApi, companyKeys } from "./api.ts";
import { audienceLabel } from "./audience.tsx";
import { AddConnectionDialog, AudienceDialog, keyFailureText } from "./connection-dialogs.tsx";
import { useMoney } from "./money.ts";
import { useCompanyConnections, useCompanyMe, useGroups } from "./queries.ts";
import { SetupGuide } from "./setup-guide.tsx";
import { RowMenu } from "./ui.tsx";
import "./company.css";

function ConnectionRow({
  connection,
  onReplace,
  onAudience,
}: {
  connection: CompanyConnection;
  onReplace: () => void;
  onAudience: () => void;
}) {
  const { t, plural, locale } = useI18n();
  const money = useMoney();
  const groups = useGroups();
  const client = useQueryClient();
  const remove = useMutation({
    mutationFn: () => companyApi.removeConnection(connection.id),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: companyKeys.connections });
      void client.invalidateQueries({ queryKey: companyKeys.models });
    },
  });
  const refresh = useMutation({
    mutationFn: () => companyApi.refreshModels(connection.id),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: companyKeys.connections });
      void client.invalidateQueries({ queryKey: companyKeys.models });
    },
  });
  const failing = connection.status === "failing";
  const audience = audienceLabel(connection.audience, groups.data, {
    everyone: t("company.audience.everyone"),
    nobody: t("company.audience.nobody"),
  });
  const changedAt = connection.keyReplacedAt ?? connection.addedAt;
  const date = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(new Date(changedAt));
  const who = connection.addedBy?.name ?? null;
  return (
    <div className="co-row connections-grid" role="row">
      <div className="co-who" role="cell">
        <span className="co-logo">
          {connection.provider === "custom" ? (
            <LinkIcon size={15} />
          ) : (
            <ProviderLogo provider={connection.provider} size={16} />
          )}
        </span>
        <div className="co-two">
          {connection.label}
          {failing && connection.failure ? (
            <span className="co-bad-text">
              {t(keyFailureText[connection.failure.reason])}
              {" · "}
              <button className="co-link co-accent" onClick={onReplace}>
                {t("company.connections.replace")}
              </button>
            </span>
          ) : refresh.isError ? (
            <span className="co-bad-text">{t("company.connections.refreshFailed")}</span>
          ) : (
            <span className="co-icon-text">
              <EyeSlashIcon size={12} />
              <span className="co-ellipsis">
                {connection.keyReplacedAt
                  ? t("company.connections.replacedOn", { date })
                  : who
                    ? t("company.connections.addedBy", { date, name: who })
                    : t("company.connections.addedOn", { date })}
              </span>
            </span>
          )}
        </div>
      </div>
      <span className="muted co-ellipsis" role="cell">
        {connection.models.length > 0
          ? plural("company.audience.models", connection.models.length, { audience })
          : audience}
      </span>
      <span className="num co-end" role="cell">
        {money(connection.monthSpendMicros)}
      </span>
      <span role="cell">
        <span className={`tag ${failing ? "bad" : "ok"}`}>
          {t(failing ? "company.connections.failing" : "company.connections.working")}
        </span>
      </span>
      <RowMenu
        label={t("company.connections.moreFor", { name: connection.label })}
        busy={remove.isPending || refresh.isPending}
        actions={[
          { label: t("company.connections.replace"), onSelect: onReplace },
          { label: t("company.connections.whoCanUse"), onSelect: onAudience },
          { label: t("company.connections.refreshModels"), onSelect: () => refresh.mutate() },
          {
            label: t("company.connections.remove"),
            confirm: t("company.connections.removeConfirm", { name: connection.label }),
            danger: true,
            onSelect: () => remove.mutate(),
          },
        ]}
      />
    </div>
  );
}

function ConnectionsHelp({ company }: { company: string }) {
  const { t } = useI18n();
  return (
    <>
      <p>
        <strong>{t("company.connections.noKeyTitle")}</strong>
        {t("company.connections.noKeyHelp")}
      </p>
      <p>
        <strong>{t("company.connections.modelsTitle")}</strong>
        {t("company.connections.modelsHelp")}
      </p>
      <p>
        <strong>{t("company.connections.agentsTitle")}</strong>
        {t("company.connections.agentsHelp", { company })}
      </p>
      <p>
        <strong>{t("company.connections.providersTitle")}</strong>
        {t("company.connections.emptyProviders")}
      </p>
    </>
  );
}

function ConnectionsSkeleton() {
  const { t } = useI18n();
  return (
    <div className="card co-table" role="status">
      <span className="sr-only">{t("common.loading")}</span>
      {["44%", "38%", "50%"].map((width, index) => (
        <div key={index} className="co-row connections-grid" aria-hidden="true">
          <div className="co-who">
            <span className="co-logo skeleton" />
            <span className="skeleton" style={{ width }} />
          </div>
          <span className="skeleton" style={{ width: "60%" }} />
          <span className="skeleton" style={{ width: 48, justifySelf: "end" }} />
          <span className="skeleton" style={{ width: 64 }} />
          <span />
        </div>
      ))}
    </div>
  );
}

export function ConnectionsScreen() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const me = useCompanyMe();
  const connections = useCompanyConnections();
  const [adding, setAdding] = useState(false);
  const [replacing, setReplacing] = useState<CompanyConnection | null>(null);
  const [audienceFor, setAudienceFor] = useState<CompanyConnection | null>(null);
  const company = me.data?.company.name ?? "";
  const list = connections.data?.connections ?? [];
  const empty = connections.data !== undefined && list.length === 0;

  return (
    <SettingsPage
      width="wide"
      title={t("company.connections.title")}
      help={<ConnectionsHelp company={company} />}
      actions={
        empty ? null : (
          <button className="btn p sm" onClick={() => setAdding(true)}>
            <PlusIcon size={14} />
            {t("company.connections.add")}
          </button>
        )
      }
    >
      <div className="co-page">
        <SetupGuide />
        {connections.isLoading ? (
          <ConnectionsSkeleton />
        ) : connections.error || !connections.data ? (
          <ErrorState error={connections.error} onRetry={() => void connections.refetch()} />
        ) : empty ? (
          <EmptyState art={<ConnectionsEmptyArt />} title={t("company.connections.emptyTitle")}>
            <p className="sub2">{t("company.connections.emptyHelp", { company })}</p>
            <button className="btn p" onClick={() => setAdding(true)}>
              <PlusIcon size={14} />
              {t("company.connections.add")}
            </button>
          </EmptyState>
        ) : (
          <>
            <p className="sub2 co-intro">{t("company.connections.intro", { company })}</p>
            <div className="card co-table" role="table">
              <div className="co-row co-head connections-grid" role="row">
                <span role="columnheader">{t("company.connections.colProvider")}</span>
                <span role="columnheader">{t("company.connections.colUsedBy")}</span>
                <span role="columnheader" className="co-end">
                  {t("company.connections.colMonth")}
                </span>
                <span role="columnheader">{t("company.connections.colStatus")}</span>
                <span role="columnheader" />
              </div>
              {list.map((connection) => (
                <ConnectionRow
                  key={connection.id}
                  connection={connection}
                  onReplace={() => setReplacing(connection)}
                  onAudience={() => setAudienceFor(connection)}
                />
              ))}
            </div>
          </>
        )}
      </div>
      {adding ? (
        <AddConnectionDialog onClose={() => setAdding(false)} onCreated={() => navigate("/settings/company/models")} />
      ) : null}
      {replacing ? <AddConnectionDialog replacing={replacing} onClose={() => setReplacing(null)} /> : null}
      {audienceFor ? <AudienceDialog connection={audienceFor} onClose={() => setAudienceFor(null)} /> : null}
    </SettingsPage>
  );
}

const emptyArtProviders = ["anthropic", "openai", "google"] as const;

function ConnectionsEmptyArt() {
  return (
    <span className="co-empty-art">
      {emptyArtProviders.map((provider) => (
        <span key={provider} className="co-empty-tile">
          <ProviderLogo provider={provider} size={22} />
        </span>
      ))}
      <span className="co-empty-key">
        <KeyIcon size={12} weight="fill" />
      </span>
    </span>
  );
}
