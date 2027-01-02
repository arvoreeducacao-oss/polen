import { CircleNotchIcon, PlusIcon } from "@phosphor-icons/react";
import { KeyIcon } from "../../components/icons.tsx";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState, type FormEvent } from "react";
import { maxCompanyNameLength, maxSkillPublishKeys, type SkillPublishKey } from "@polen/shared";
import { HelpTip } from "../../components/help-tip.tsx";
import { ErrorState } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { sinceText } from "../agents/model.ts";
import { CopyField, SaveFailed } from "../agents/parts.tsx";
import { companyApi, companyKeys } from "./api.ts";
import { Dialog, RowMenu } from "./ui.tsx";
import "../agents/agents.css";
import { TableSkeleton } from "./table-skeleton.tsx";

function publishUrl(): string {
  return `${window.location.origin}/gateway/org/skill-publish/skills/<name>`;
}

function CreateKeyDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const titleId = useId();
  const client = useQueryClient();
  const [name, setName] = useState("");
  const create = useMutation({
    mutationFn: (keyName: string) => companyApi.createSkillPublishKey(keyName),
    onSettled: () => void client.invalidateQueries({ queryKey: companyKeys.skillPublishKeys }),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim() && !create.isPending) create.mutate(name.trim());
  };
  const created = create.data;
  return (
    <Dialog labelledBy={titleId} onClose={onClose}>
      <h2 className="h2" id={titleId}>
        {created ? t("company.allowed.publishKeys.createdTitle") : t("company.allowed.publishKeys.createTitle")}
      </h2>
      {created ? (
        <>
          <p className="sub2 co-dialog-sub">{t("company.allowed.publishKeys.createdHelp")}</p>
          <CopyField value={created.token} copyLabel={t("company.allowed.publishKeys.copy")} />
          <div className="dialog-actions">
            <span className="sp" />
            <button className="btn p" onClick={onClose}>
              {t("common.done")}
            </button>
          </div>
        </>
      ) : (
        <form onSubmit={submit}>
          <label className="co-label">
            <span className="lbl">{t("company.allowed.publishKeys.name")}</span>
            <input
              className="field"
              value={name}
              maxLength={maxCompanyNameLength}
              autoFocus
              placeholder={t("company.allowed.publishKeys.namePlaceholder")}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          {create.isError ? <SaveFailed text={t("prefs.saveFailed")} /> : null}
          <div className="dialog-actions">
            <span className="faint co-grow co-small">{t("company.addKey.audit")}</span>
            <button type="button" className="btn" onClick={onClose}>
              {t("common.cancel")}
            </button>
            <button type="submit" className="btn p" disabled={!name.trim() || create.isPending}>
              {create.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
              {t("company.allowed.publishKeys.create")}
            </button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

function KeyRow({ publishKey }: { publishKey: SkillPublishKey }) {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const revoke = useMutation({
    mutationFn: () => companyApi.revokeSkillPublishKey(publishKey.id),
    onSettled: () => void client.invalidateQueries({ queryKey: companyKeys.skillPublishKeys }),
  });
  const used = publishKey.lastUsedAt
    ? t("company.allowed.publishKeys.used", {
        when: sinceText(publishKey.lastUsedAt, Date.now(), locale, t("time.justNow")),
      })
    : t("company.allowed.publishKeys.neverUsed");
  return (
    <div className="co-row co-skills-grid" role="row">
      <span className="co-who" role="cell">
        <span className="co-logo">
          <KeyIcon size={15} />
        </span>
        <span className="co-two">
          {publishKey.name}
          <span>
            {[
              `${publishKey.prefix}…`,
              publishKey.createdBy.name
                ? t("company.allowed.publishKeys.createdBy", { name: publishKey.createdBy.name })
                : null,
              used,
            ]
              .filter(Boolean)
              .join(" · ")}
            {revoke.isError ? (
              <>
                {" "}
                <SaveFailed text={t("prefs.saveFailed")} />
              </>
            ) : null}
          </span>
        </span>
      </span>
      <span role="cell" />
      <RowMenu
        label={t("company.allowed.publishKeys.menu", { name: publishKey.name })}
        busy={revoke.isPending}
        actions={[
          {
            label: t("company.allowed.publishKeys.revoke"),
            confirm: t("company.allowed.publishKeys.revokeConfirm", { name: publishKey.name }),
            danger: true,
            onSelect: () => revoke.mutate(),
          },
        ]}
      />
    </div>
  );
}

export function SkillPublishKeysSection() {
  const { t } = useI18n();
  const keys = useQuery({ queryKey: companyKeys.skillPublishKeys, queryFn: companyApi.skillPublishKeys });
  const [creating, setCreating] = useState(false);
  const live = (keys.data ?? []).filter((item) => item.revokedAt === null);
  const full = live.length >= maxSkillPublishKeys;
  const title = t("company.allowed.publishKeys.title");
  return (
    <>
      <div className="co-section-head">
        <div className="help-head">
          <h2 className="h2">{title}</h2>
          <HelpTip label={t("common.helpAbout", { topic: title })}>
            <p>{t("company.allowed.publishKeys.help")}</p>
            <CopyField value={publishUrl()} copyLabel={t("common.copy")} />
          </HelpTip>
        </div>
        <button
          className="btn sm"
          disabled={full || !keys.data}
          title={full ? t("company.allowed.publishKeys.full", { count: maxSkillPublishKeys }) : undefined}
          onClick={() => setCreating(true)}
        >
          <PlusIcon size={14} />
          {t("company.allowed.publishKeys.create")}
        </button>
      </div>
      {keys.isLoading ? (
        <TableSkeleton grid="co-own-skills" columns={1} rows={1} head={false} />
      ) : keys.error || !keys.data ? (
        <ErrorState error={keys.error} onRetry={() => void keys.refetch()} />
      ) : (
        <div className="card co-table" role="table">
          {live.length === 0 ? (
            <div className="co-row co-own-skills faint" role="row">
              <span role="cell">{t("company.allowed.publishKeys.empty")}</span>
            </div>
          ) : (
            live.map((publishKey) => <KeyRow key={publishKey.id} publishKey={publishKey} />)
          )}
        </div>
      )}
      {creating ? <CreateKeyDialog onClose={() => setCreating(false)} /> : null}
    </>
  );
}
