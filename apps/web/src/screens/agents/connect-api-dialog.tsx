import { CircleNotchIcon, PlusIcon } from "@phosphor-icons/react";
import { TrashIcon, WarningCircleIcon } from "../../components/icons.tsx";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState, type FormEvent } from "react";
import {
  AddManagedCompanyConnectorBody,
  maxHttpApiOperations,
  type HttpApiMethod,
  type HttpApiStanding,
} from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { SelectMenu } from "../../components/select-menu.tsx";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { companyApi, companyKeys } from "../company/api.ts";
import { Dialog } from "../company/ui.tsx";
import type { AgentView } from "./model.ts";

type AuthKind = "none" | "bearer" | "header";
type OperationDraft = {
  name: string;
  description: string;
  method: HttpApiMethod;
  path: string;
  standing: HttpApiStanding;
};

const methods: readonly HttpApiMethod[] = ["GET", "POST", "PUT", "PATCH", "DELETE"];
const authKinds: readonly AuthKind[] = ["none", "bearer", "header"];

const authLabels: Record<AuthKind, MessageKey> = {
  none: "agents.api.auth.none",
  bearer: "agents.api.auth.bearer",
  header: "agents.api.auth.header",
};

const kindLabels: Record<HttpApiStanding, MessageKey> = {
  read: "agents.api.kind.read",
  write: "agents.api.kind.write",
};

const emptyOperation = (): OperationDraft => ({
  name: "",
  description: "",
  method: "GET",
  path: "/",
  standing: "read",
});

function readsAllowed(method: HttpApiMethod): boolean {
  return method === "GET" || method === "POST";
}

export function connectorBodyOf(
  agent: Pick<AgentView, "id">,
  fields: {
    name: string;
    baseUrl: string;
    authKind: AuthKind;
    token: string;
    headerName: string;
    headerValue: string;
    operations: readonly OperationDraft[];
  },
) {
  const auth =
    fields.authKind === "bearer"
      ? { kind: "bearer" as const, token: fields.token.trim() }
      : fields.authKind === "header"
        ? { kind: "header" as const, header: fields.headerName.trim(), value: fields.headerValue.trim() }
        : { kind: "none" as const };
  return AddManagedCompanyConnectorBody.safeParse({
    source: "http_api",
    name: fields.name.trim(),
    baseUrl: fields.baseUrl.trim(),
    auth,
    operations: fields.operations.map((operation) => ({
      name: operation.name.trim(),
      description: operation.description.trim(),
      method: operation.method,
      path: operation.path.trim(),
      standing: operation.standing,
    })),
    agentIds: [agent.id],
  });
}

export function ConnectApiDialog({ agent, onClose }: { agent: AgentView; onClose: () => void }) {
  const { t } = useI18n();
  const client = useQueryClient();
  const titleId = useId();
  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [authKind, setAuthKind] = useState<AuthKind>("none");
  const [token, setToken] = useState("");
  const [headerName, setHeaderName] = useState("");
  const [headerValue, setHeaderValue] = useState("");
  const [operations, setOperations] = useState<OperationDraft[]>([emptyOperation()]);
  const parsed = connectorBodyOf(agent, { name, baseUrl, authKind, token, headerName, headerValue, operations });
  const save = useMutation({
    mutationFn: () => {
      if (!parsed.success) throw new ApiError(400, "invalid");
      return companyApi.addManagedConnector(parsed.data);
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: companyKeys.managedConnectors });
      onClose();
    },
  });

  const change = (index: number, patch: Partial<OperationDraft>) =>
    setOperations((current) =>
      current.map((operation, at) => {
        if (at !== index) return operation;
        const next = { ...operation, ...patch };
        return readsAllowed(next.method) ? next : { ...next, standing: "write" };
      }),
    );

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (parsed.success && !save.isPending) save.mutate();
  };

  return (
    <Dialog labelledBy={titleId} onClose={onClose}>
      <h2 className="h2" id={titleId}>
        {t("agents.api.title", { name: agent.name })}
      </h2>
      <p className="sub2 co-dialog-sub">{t("agents.api.help")}</p>
      <form onSubmit={submit} className="ag-form">
        <div className="co-managed-pair">
          <label className="co-label">
            <span className="lbl">{t("agents.api.name")}</span>
            <input
              className="field"
              value={name}
              maxLength={60}
              autoFocus
              placeholder={t("agents.api.namePlaceholder")}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className="co-label">
            <span className="lbl">{t("agents.api.baseUrl")}</span>
            <input
              className="field mono"
              value={baseUrl}
              inputMode="url"
              spellCheck={false}
              placeholder="https://api.northwind.example.com"
              onChange={(event) => setBaseUrl(event.target.value)}
            />
            <span className="help">{t("agents.api.baseUrlHelp")}</span>
          </label>
        </div>
        <div className="co-label">
          <span className="lbl">{t("agents.api.auth")}</span>
          <SelectMenu<AuthKind>
            fill
            label={t("agents.api.auth")}
            value={authKind}
            groups={[{ options: authKinds.map((kind) => ({ value: kind, label: t(authLabels[kind]) })) }]}
            onChange={setAuthKind}
          />
        </div>
        {authKind === "bearer" ? (
          <label className="co-label">
            <span className="lbl">{t("agents.api.token")}</span>
            <input
              className="field mono"
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={token}
              onChange={(event) => setToken(event.target.value)}
            />
            <span className="help">{t("agents.api.secretHelp")}</span>
          </label>
        ) : null}
        {authKind === "header" ? (
          <div className="co-managed-pair">
            <label className="co-label">
              <span className="lbl">{t("agents.api.headerName")}</span>
              <input
                className="field mono"
                value={headerName}
                spellCheck={false}
                placeholder="x-api-key"
                onChange={(event) => setHeaderName(event.target.value)}
              />
            </label>
            <label className="co-label">
              <span className="lbl">{t("agents.api.headerValue")}</span>
              <input
                className="field mono"
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={headerValue}
                onChange={(event) => setHeaderValue(event.target.value)}
              />
              <span className="help">{t("agents.api.secretHelp")}</span>
            </label>
          </div>
        ) : null}
        <fieldset className="ag-ops">
          <legend className="lbl">{t("agents.api.operations")}</legend>
          <p className="help ag-ops-help">{t("agents.api.operationsHelp")}</p>
          {operations.map((operation, index) => (
            <div key={index} className="card ag-op">
              <div className="co-managed-pair">
                <label className="co-label">
                  <span className="lbl">{t("agents.api.operationName")}</span>
                  <input
                    className="field mono"
                    value={operation.name}
                    spellCheck={false}
                    maxLength={40}
                    placeholder={t("agents.api.operationNamePlaceholder")}
                    onChange={(event) => change(index, { name: event.target.value })}
                  />
                </label>
                <label className="co-label">
                  <span className="lbl">{t("agents.api.operationDescription")}</span>
                  <input
                    className="field"
                    value={operation.description}
                    maxLength={300}
                    placeholder={t("agents.api.operationDescriptionPlaceholder")}
                    onChange={(event) => change(index, { description: event.target.value })}
                  />
                </label>
              </div>
              <div className="ag-op-row">
                <div className="co-label ag-op-method">
                  <span className="lbl">{t("agents.api.operationMethod")}</span>
                  <SelectMenu<HttpApiMethod>
                    fill
                    label={t("agents.api.operationMethod")}
                    value={operation.method}
                    groups={[{ options: methods.map((method) => ({ value: method, label: method })) }]}
                    onChange={(method) => change(index, { method })}
                  />
                </div>
                <label className="co-label ag-grow">
                  <span className="lbl">{t("agents.api.operationPath")}</span>
                  <input
                    className="field mono"
                    value={operation.path}
                    spellCheck={false}
                    maxLength={300}
                    placeholder={t("agents.api.operationPathPlaceholder")}
                    onChange={(event) => change(index, { path: event.target.value })}
                  />
                </label>
                <div className="co-label ag-op-kind">
                  <span className="lbl">{t("agents.api.operationKind")}</span>
                  <SelectMenu<HttpApiStanding>
                    fill
                    label={t("agents.api.operationKind")}
                    value={operation.standing}
                    groups={[
                      {
                        options: (["read", "write"] as const).map((standing) => ({
                          value: standing,
                          label: t(kindLabels[standing]),
                          disabled: standing === "read" && !readsAllowed(operation.method),
                        })),
                      },
                    ]}
                    onChange={(standing) => change(index, { standing })}
                  />
                </div>
                <button
                  type="button"
                  className="ib"
                  aria-label={t("agents.api.operationRemove", { number: index + 1 })}
                  disabled={operations.length === 1}
                  onClick={() => setOperations((current) => current.filter((_, at) => at !== index))}
                >
                  <TrashIcon size={16} />
                </button>
              </div>
            </div>
          ))}
          <button
            type="button"
            className="btn sm"
            disabled={operations.length >= maxHttpApiOperations}
            onClick={() => setOperations((current) => [...current, emptyOperation()])}
          >
            <PlusIcon size={14} />
            {t("agents.api.operationAdd")}
          </button>
        </fieldset>
        {save.isError ? (
          <p className="help err" role="alert">
            <WarningCircleIcon size={14} />
            {save.error instanceof ApiError && save.error.code === "invalid"
              ? t("agents.api.invalid")
              : t("prefs.saveFailed")}
          </p>
        ) : null}
        <div className="dialog-actions">
          <span className="sp" />
          <button type="button" className="btn" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="submit" className="btn p" disabled={!parsed.success || save.isPending}>
            {save.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
            {t("agents.api.confirm")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
