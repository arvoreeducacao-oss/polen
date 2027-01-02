import { KeyIcon, LockKeyIcon } from "../../../components/icons.tsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import type { VaultSecret, VaultSecretList } from "@polen/shared";
import { EmptyState, ErrorState } from "../../../components/states.tsx";
import { useI18n } from "../../../lib/i18n.tsx";
import { SettingsPage } from "../settings-layout.tsx";
import { vaultApi, vaultKey } from "./api.ts";
import { SecretField } from "./secret-field.tsx";
import { secretLine } from "./secret-line.ts";
import { SecretsSkeleton } from "../settings-skeletons.tsx";

function SecretRow({ secret }: { secret: VaultSecret }) {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const fieldId = useId();
  const [replacing, setReplacing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [value, setValue] = useState("");
  const keep = (list: VaultSecretList | undefined, next: VaultSecret) =>
    list ? { secrets: list.secrets.map((item) => (item.name === next.name ? next : item)) } : list;
  const replace = useMutation({
    mutationFn: () => vaultApi.replace(secret.name, value),
    onSuccess: (result) => {
      setValue("");
      setReplacing(false);
      client.setQueryData<VaultSecretList>(vaultKey, (list) => keep(list, result.secret));
    },
  });
  const remove = useMutation({
    mutationFn: () => vaultApi.remove(secret.name),
    onSuccess: () =>
      client.setQueryData<VaultSecretList>(vaultKey, (list) =>
        list ? { secrets: list.secrets.filter((item) => item.name !== secret.name) } : list,
      ),
  });
  const line = secretLine(secret, { t, locale, now: new Date() });

  return (
    <div className="li vault-row" data-el={`secret-${secret.name}`}>
      <div className="vault-row-main">
        <span className="vault-row-icon" aria-hidden="true">
          <KeyIcon size={17} weight="fill" />
        </span>
        <div className="vault-row-text">
          <div className="vault-row-name">{secret.name}</div>
          <div className="vault-row-line">{line}</div>
        </div>
        {replacing ? null : (
          <div className="row vault-row-actions">
            <button
              type="button"
              className="btn sm"
              onClick={() => {
                setConfirming(false);
                setReplacing(true);
              }}
              data-el="secret-replace"
            >
              {t("vault.replace")}
            </button>
            <button
              type="button"
              className="btn sm danger"
              disabled={remove.isPending}
              onClick={() => (confirming ? remove.mutate() : setConfirming(true))}
              onBlur={() => setConfirming(false)}
              data-el="secret-delete"
            >
              {confirming ? t("vault.deleteSure") : t("vault.delete")}
            </button>
          </div>
        )}
      </div>
      {replacing ? (
        <div className="vault-row-replace">
          <SecretField
            id={fieldId}
            value={value}
            onChange={setValue}
            onSubmit={() => (value ? replace.mutate() : undefined)}
            placeholder={t("vault.replacePlaceholder")}
            label={t("vault.newValue", { name: secret.name })}
            disabled={replace.isPending}
            autoFocus
          />
          <button
            type="button"
            className="btn g sm"
            onClick={() => {
              setValue("");
              setReplacing(false);
              replace.reset();
            }}
          >
            {t("common.cancel")}
          </button>
          <button
            type="button"
            className="btn p sm"
            disabled={!value || replace.isPending}
            onClick={() => replace.mutate()}
          >
            {t("common.save")}
          </button>
        </div>
      ) : null}
      {replace.isError || remove.isError ? (
        <p className="help err vault-row-error" role="alert">
          {t(replace.isError ? "vault.saveFailed" : "vault.deleteFailed")}
        </p>
      ) : null}
    </div>
  );
}

export function VaultScreen() {
  const { t } = useI18n();
  const vault = useQuery({ queryKey: vaultKey, queryFn: vaultApi.list });
  return (
    <SettingsPage title={t("settings.vault")} help={<p>{t("vault.help")}</p>}>
      {vault.isLoading ? (
        <SecretsSkeleton />
      ) : vault.error || !vault.data ? (
        <ErrorState error={vault.error} onRetry={() => void vault.refetch()} />
      ) : (
        <div className="narrow">
          {vault.data.secrets.length === 0 ? (
            <div className="card list" data-el="secrets-empty">
              <EmptyState icon={<LockKeyIcon size={22} weight="fill" />} title={t("vault.emptyTitle")}>
                <p className="sub2">{t("vault.emptyHelp")}</p>
              </EmptyState>
            </div>
          ) : (
            <div className="card list" data-el="secrets-list">
              {vault.data.secrets.map((secret) => (
                <SecretRow key={secret.name} secret={secret} />
              ))}
            </div>
          )}
        </div>
      )}
    </SettingsPage>
  );
}
