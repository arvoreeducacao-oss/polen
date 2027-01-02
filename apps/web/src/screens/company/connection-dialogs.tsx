import { CircleNotchIcon } from "@phosphor-icons/react";
import { EyeSlashIcon, KeyIcon, LinkIcon, WarningCircleIcon } from "../../components/icons.tsx";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import {
  companyProviders,
  maxCompanyNameLength,
  providers,
  type CompanyAudience,
  type CompanyConnection,
  type CompanyKeyCheck,
  type CompanyProvider,
} from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { ProviderLogo } from "../../components/brand.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { companyApi, companyKeys } from "./api.ts";
import { AudiencePicker, audienceIsValid } from "./audience.tsx";
import { useCompanyMe, useGroups } from "./queries.ts";
import { Dialog } from "./ui.tsx";

type KeyFailure = Extract<CompanyKeyCheck, { ok: false }>["reason"];

class KeyRefusedError extends Error {
  readonly reason: KeyFailure;
  constructor(reason: KeyFailure) {
    super(reason);
    this.reason = reason;
  }
}

export const keyFailureText: Record<KeyFailure, MessageKey> = {
  key_refused: "company.keyFailure.key_refused",
  quota: "company.keyFailure.quota",
  unreachable: "company.keyFailure.unreachable",
  unknown: "company.keyFailure.unknown",
};

export function useProviderName() {
  const { t } = useI18n();
  return (provider: CompanyProvider) =>
    provider === "custom" ? t("company.addKey.compatible") : providers[provider].name;
}

function useRefreshAi() {
  const client = useQueryClient();
  return () => {
    void client.invalidateQueries({ queryKey: companyKeys.connections });
    void client.invalidateQueries({ queryKey: companyKeys.models });
  };
}

export function AddConnectionDialog({
  replacing,
  onClose,
  onCreated,
}: {
  replacing?: CompanyConnection;
  onClose: () => void;
  onCreated?: () => void;
}) {
  const { t } = useI18n();
  const providerName = useProviderName();
  const me = useCompanyMe();
  const groups = useGroups();
  const refresh = useRefreshAi();
  const [provider, setProvider] = useState<CompanyProvider>(replacing?.provider ?? "anthropic");
  const [key, setKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [label, setLabel] = useState("");
  const [audience, setAudience] = useState<CompanyAudience>({ everyone: true });
  const input = useRef<HTMLInputElement>(null);
  const company = me.data?.company.name ?? "";
  const address = replacing?.baseUrl ?? baseUrl.trim();

  useEffect(() => {
    input.current?.focus();
  }, [provider]);

  const save = useMutation({
    mutationFn: async () => {
      const secret = key.trim();
      const check = await companyApi.checkKey({
        provider,
        key: secret,
        ...(provider === "custom" ? { baseUrl: address } : {}),
      });
      if (!check.ok) throw new KeyRefusedError(check.reason);
      if (replacing) return companyApi.replaceKey(replacing.id, secret);
      return companyApi.createConnection({
        provider,
        key: secret,
        audience,
        ...(provider === "custom" ? { baseUrl: address } : {}),
        ...(label.trim() ? { label: label.trim() } : {}),
      });
    },
    onSuccess: () => {
      refresh();
      onClose();
      if (!replacing) onCreated?.();
    },
  });

  const failure = save.error instanceof KeyRefusedError ? keyFailureText[save.error.reason] : null;
  const ready =
    key.trim().length >= 8 &&
    (provider !== "custom" || address.startsWith("https://")) &&
    (replacing !== undefined || audienceIsValid(audience));

  return (
    <Dialog labelledBy="company-key-title" onClose={onClose}>
      <h2 className="h2" id="company-key-title">
        {replacing ? t("company.addKey.replaceTitle", { name: replacing.label }) : t("company.addKey.title")}
      </h2>
      <p className="sub2 co-dialog-sub">{t("company.addKey.subtitle", { company })}</p>
      <form
        className="co-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (ready && !save.isPending) save.mutate();
        }}
      >
        {replacing ? null : (
          <fieldset className="co-fieldset">
            <legend className="lbl">{t("company.addKey.provider")}</legend>
            <div className="co-provider-grid">
              {companyProviders.map((item) => (
                <label
                  key={item}
                  className={`co-option${provider === item ? " on" : ""}${item === "custom" ? " wide" : ""}`}
                >
                  <input
                    type="radio"
                    name="provider"
                    checked={provider === item}
                    onChange={() => {
                      setProvider(item);
                      save.reset();
                    }}
                  />
                  {item === "custom" ? <LinkIcon size={14} /> : <ProviderLogo provider={item} size={15} />}
                  {providerName(item)}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {provider === "custom" && !replacing ? (
          <>
            <label className="co-label">
              <span className="lbl">{t("company.addKey.address")}</span>
              <span className="field">
                <LinkIcon size={14} className="muted" />
                <input
                  value={baseUrl}
                  onChange={(event) => setBaseUrl(event.target.value)}
                  placeholder="https://models.northwind.example.com/v1"
                  inputMode="url"
                />
              </span>
            </label>
            <label className="co-label">
              <span className="lbl">{t("company.addKey.label")}</span>
              <input
                className="field"
                value={label}
                maxLength={maxCompanyNameLength}
                onChange={(event) => setLabel(event.target.value)}
                placeholder={t("company.addKey.labelPlaceholder", { company })}
              />
            </label>
          </>
        ) : null}
        <label className="co-label">
          <span className="lbl">{t("company.addKey.key")}</span>
          <span className={`field mono${failure ? " err" : ""}`}>
            <KeyIcon size={14} className="muted" />
            <input
              ref={input}
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={key}
              aria-invalid={failure !== null}
              onChange={(event) => {
                setKey(event.target.value);
                save.reset();
              }}
            />
          </span>
          {save.isError ? (
            <span className="help err" role="alert">
              <WarningCircleIcon size={14} />
              {t(failure ?? "prefs.saveFailed")}
            </span>
          ) : (
            <span className="help co-help-row">
              <EyeSlashIcon size={13} />
              {t("company.addKey.keyHelp")}
            </span>
          )}
        </label>
        {replacing ? null : (
          <div className="co-label">
            <span className="lbl">{t("company.addKey.who")}</span>
            <AudiencePicker value={audience} groups={groups.data ?? []} onChange={setAudience} />
            <span className="help">{t("company.addKey.groupsHelp")}</span>
          </div>
        )}
        <div className="dialog-actions">
          <span className="faint co-grow co-small">{t("company.addKey.audit")}</span>
          <button type="button" className="btn" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="submit" className="btn p" disabled={!ready || save.isPending}>
            {save.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
            {save.isPending
              ? t("company.addKey.checking")
              : replacing
                ? t("company.addKey.replaceSave")
                : t("company.addKey.save")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export function AudienceDialog({ connection, onClose }: { connection: CompanyConnection; onClose: () => void }) {
  const { t } = useI18n();
  const groups = useGroups();
  const refresh = useRefreshAi();
  const [audience, setAudience] = useState<CompanyAudience>(connection.audience);
  const save = useMutation({
    mutationFn: () => companyApi.updateConnection(connection.id, { audience }),
    onSuccess: () => {
      refresh();
      onClose();
    },
  });
  return (
    <Dialog labelledBy="company-audience-title" onClose={onClose}>
      <h2 className="h2" id="company-audience-title">
        {t("company.audienceDialog.title", { name: connection.label })}
      </h2>
      <p className="sub2 co-dialog-sub">{t("company.audienceDialog.help")}</p>
      <div className="co-label">
        <AudiencePicker value={audience} groups={groups.data ?? []} onChange={setAudience} />
      </div>
      {save.isError ? (
        <div className="help err" role="alert">
          <WarningCircleIcon size={14} />
          {t("prefs.saveFailed")}
        </div>
      ) : null}
      <div className="dialog-actions">
        <span className="sp" />
        <button type="button" className="btn" onClick={onClose}>
          {t("common.cancel")}
        </button>
        <button
          type="button"
          className="btn p"
          disabled={save.isPending || !audienceIsValid(audience)}
          onClick={() => save.mutate()}
        >
          {save.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
          {t("common.save")}
        </button>
      </div>
    </Dialog>
  );
}
