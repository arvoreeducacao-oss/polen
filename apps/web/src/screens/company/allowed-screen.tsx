import {
  CaretDownIcon,
  CheckCircleIcon,
  CircleNotchIcon,
  FileZipIcon,
  LightningIcon,
  PlugsIcon,
  PlusIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import { FolderIcon } from "../../components/icons.tsx";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import {
  maxCompanyNameLength,
  maxCompanySkillBytes,
  type CompanyAudience,
  type CompanyConnector,
  type CompanyConnectorWrites,
  type CompanyConnectors,
  type CompanyCustomConnectors,
  type CompanySkill,
} from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { formatBytes } from "../../components/attachment-refusals.tsx";
import { HelpTip } from "../../components/help-tip.tsx";
import { SelectMenu } from "../../components/select-menu.tsx";
import { EmptyState, ErrorState } from "../../components/states.tsx";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { ConnectorLogo } from "../personalize/connectors/connector-logo.tsx";
import { SettingsPage } from "../personalize/settings-layout.tsx";
import { CompanyPersonAvatar } from "../../components/company-person-avatar.tsx";
import { companyApi, companyKeys, type NewSkill } from "./api.ts";
import { displayName } from "./format.ts";
import { AudiencePicker, audienceIsValid, audienceLabel } from "./audience.tsx";
import { AudienceDialog } from "./audience-dialog.tsx";
import { ManagedConnectorsSection } from "./managed-connectors-section.tsx";
import { SkillPublishKeysSection } from "./skill-publish-keys-section.tsx";
import { useCompanyConnectors, useCompanyMe, useCompanySkills, useConnectorRequests, useGroups } from "./queries.ts";
import {
  pickedFiles,
  readPickedFolder,
  readPickedZip,
  type PickedSkillPackage,
  type SkillPackageProblem,
} from "./skill-package.ts";
import { Dialog, RowMenu } from "./ui.tsx";
import "./company.css";
import { TableSkeleton } from "./table-skeleton.tsx";

const writesText: Record<CompanyConnectorWrites, MessageKey> = {
  ask: "company.allowed.writesAsk",
  allowed: "company.allowed.writesAllowed",
  never: "company.allowed.writesNever",
};

const customText: Record<CompanyCustomConnectors, MessageKey> = {
  allowed: "company.allowed.customAllowed",
  blocked: "company.allowed.customBlocked",
};

function textBytes(value: string): number {
  return new TextEncoder().encode(value).length;
}

const packageRefusals: Record<string, SkillPackageProblem> = {
  package_too_large: "too_large",
  package_unreadable: "unreadable",
  package_no_skill: "no_skill",
  package_many_skills: "many_skills",
  package_bad_frontmatter: "bad_frontmatter",
  package_has_scripts: "has_scripts",
  skill_too_long: "too_long",
};

function packageProblemText(problem: SkillPackageProblem): MessageKey {
  return `company.allowed.skillPackageProblem.${problem}` as MessageKey;
}

export function SkillPackageField({
  skill,
  picked,
  reading,
  onPick,
  onClear,
}: {
  skill?: CompanySkill;
  picked: PickedSkillPackage | null;
  reading: boolean;
  onPick: (read: () => Promise<PickedSkillPackage>) => void;
  onClear: () => void;
}) {
  const { t, plural } = useI18n();
  const folderInput = useRef<HTMLInputElement | null>(null);
  const zipInput = useRef<HTMLInputElement | null>(null);
  return (
    <div className="co-label">
      <span className="lbl">{t("company.allowed.skillPackage")}</span>
      <input
        ref={(element) => {
          folderInput.current = element;
          element?.setAttribute("webkitdirectory", "");
        }}
        type="file"
        multiple
        className="sr-only"
        aria-label={t("company.allowed.skillChooseFolder")}
        onChange={(event) => {
          const files = pickedFiles(event.target.files);
          event.target.value = "";
          if (files.length > 0) onPick(() => readPickedFolder(files));
        }}
      />
      <input
        ref={zipInput}
        type="file"
        accept=".zip,.skill,application/zip"
        className="sr-only"
        aria-label={t("company.allowed.skillChooseZip")}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) onPick(() => readPickedZip(file));
        }}
      />
      <div className="co-file-actions">
        <button type="button" className="btn sm" disabled={reading} onClick={() => folderInput.current?.click()}>
          <FolderIcon size={14} />
          {t("company.allowed.skillChooseFolder")}
        </button>
        <button type="button" className="btn sm" disabled={reading} onClick={() => zipInput.current?.click()}>
          <FileZipIcon size={14} />
          {t("company.allowed.skillChooseZip")}
        </button>
        {picked ? (
          <button type="button" className="btn sm" disabled={reading} onClick={onClear}>
            {t("company.allowed.skillPackageClear")}
          </button>
        ) : null}
      </div>
      {reading ? (
        <span className="help" role="status">
          <CircleNotchIcon size={14} className="spin" />
          {t("company.allowed.skillPackageReading")}
        </span>
      ) : picked?.ok ? (
        <span className="help" role="status">
          <CheckCircleIcon size={14} className="accent" />
          {plural("company.allowed.skillPackagePicked", picked.files, {
            name: picked.name,
            size: formatBytes(picked.bytes),
          })}
        </span>
      ) : picked ? (
        <span className="help err" role="alert">
          <WarningCircleIcon size={14} />
          {t(packageProblemText(picked.problem))}
        </span>
      ) : skill && skill.files.length > 0 ? (
        <span className="help">{plural("company.allowed.skillHasFiles", skill.files.length)}</span>
      ) : (
        <span className="help">{t("company.allowed.skillPackageHelp")}</span>
      )}
    </div>
  );
}

function ConnectorRow({ connector }: { connector: CompanyConnector }) {
  const { t } = useI18n();
  const client = useQueryClient();
  const groups = useGroups();
  const [editing, setEditing] = useState(false);
  const refresh = () => void client.invalidateQueries({ queryKey: companyKeys.connectors });
  const update = useMutation({
    mutationFn: (body: { audience?: CompanyAudience; writes?: CompanyConnectorWrites }) =>
      companyApi.updateConnector(connector.id, body),
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: () => companyApi.removeConnector(connector.id),
    onSettled: refresh,
  });
  const who = audienceLabel(connector.audience, groups.data, {
    everyone: t("company.audience.everyone"),
    nobody: t("company.audience.nobody"),
  });
  const detail = connector.url ?? connector.description;
  return (
    <div className="co-row allowed-grid" role="row">
      <span className="co-who" role="cell">
        <span className="co-logo">
          <ConnectorLogo
            name={connector.name}
            catalogId={connector.url ? null : connector.id}
            url={connector.url}
            size={15}
          />
        </span>
        <span className="co-two">
          {connector.name}
          {detail ? <span className={connector.url ? "co-ellipsis mono" : undefined}>{detail}</span> : null}
        </span>
      </span>
      <span role="cell">
        <button
          className="btn sm co-picker"
          onClick={() => setEditing(true)}
          aria-label={t("company.allowed.whoFor", { name: connector.name, who })}
        >
          <span className="co-ellipsis">{who}</span>
          <CaretDownIcon size={11} />
        </button>
      </span>
      <span role="cell">
        {connector.readOnly ? (
          <span className="tag">{t("company.allowed.readOnly")}</span>
        ) : (
          <SelectMenu<CompanyConnectorWrites>
            className="btn sm co-picker"
            label={t("company.allowed.writesFor", { name: connector.name })}
            value={connector.writes}
            disabled={update.isPending}
            groups={[
              {
                options: (Object.keys(writesText) as CompanyConnectorWrites[]).map((writes) => ({
                  value: writes,
                  label: t(writesText[writes]),
                })),
              },
            ]}
            onChange={(writes) => update.mutate({ writes })}
          />
        )}
      </span>
      {connector.url ? (
        <RowMenu
          label={t("company.allowed.moreFor", { name: connector.name })}
          busy={remove.isPending}
          actions={[
            {
              label: t("company.allowed.removeAddress"),
              confirm: t("company.allowed.removeAddressConfirm", { name: connector.name }),
              danger: true,
              onSelect: () => remove.mutate(),
            },
          ]}
        />
      ) : (
        <span role="cell" />
      )}
      {editing ? (
        <AudienceDialog
          title={t("company.allowed.whoTitle", { name: connector.name })}
          value={connector.audience}
          onClose={() => setEditing(false)}
          onSave={(audience) => update.mutateAsync({ audience })}
        />
      ) : null}
    </div>
  );
}

function RequestsSection() {
  const { t, relativeTime } = useI18n();
  const client = useQueryClient();
  const requests = useConnectorRequests();
  const refresh = () => {
    void client.invalidateQueries({ queryKey: companyKeys.connectorRequests });
    void client.invalidateQueries({ queryKey: companyKeys.connectors });
  };
  const approve = useMutation({
    mutationFn: (requestId: string) => companyApi.approveConnectorRequest(requestId),
    onSettled: refresh,
  });
  const decline = useMutation({
    mutationFn: (requestId: string) => companyApi.declineConnectorRequest(requestId),
    onSettled: refresh,
  });
  if (!requests.data || requests.data.length === 0) return null;
  const busy = approve.isPending || decline.isPending;
  return (
    <section className="co-requests" aria-labelledby="co-requests-title">
      <div className="co-requests-head">
        <h2 className="h2" id="co-requests-title">
          {t("company.allowed.requestsTitle")}
        </h2>
        <span className="co-nav-count">{requests.data.length}</span>
      </div>
      <div className="card co-table" role="list">
        {requests.data.map((request) => {
          const who = displayName(request.person);
          return (
            <div key={request.id} className="co-row co-request" role="listitem">
              <CompanyPersonAvatar orgId={request.person.id} name={who} className="av co-av" />
              <span className="co-two co-request-text">
                {t("company.allowed.requestLine", { person: who, name: request.name })}
                <span className="mono co-ellipsis" title={request.url}>
                  {request.url} · {relativeTime(request.createdAt)}
                </span>
              </span>
              <button type="button" className="btn g sm" disabled={busy} onClick={() => decline.mutate(request.id)}>
                {t("company.allowed.requestDecline")}
              </button>
              <button type="button" className="btn p sm" disabled={busy} onClick={() => approve.mutate(request.id)}>
                {t("company.allowed.requestApprove")}
              </button>
            </div>
          );
        })}
      </div>
      {approve.isError || decline.isError ? (
        <div className="help err" role="alert">
          <WarningCircleIcon size={14} />
          {t("company.allowed.requestFailed")}
        </div>
      ) : null}
    </section>
  );
}

function SkillDialog({ skill, onClose }: { skill?: CompanySkill; onClose: () => void }) {
  const { t } = useI18n();
  const client = useQueryClient();
  const groups = useGroups();
  const [name, setName] = useState(skill?.name ?? "");
  const [description, setDescription] = useState(skill?.description ?? "");
  const [body, setBody] = useState("");
  const [mode, setMode] = useState<CompanySkill["mode"]>(skill?.mode ?? "optional");
  const [audience, setAudience] = useState<CompanyAudience>(skill?.audience ?? { everyone: true });
  const [picked, setPicked] = useState<PickedSkillPackage | null>(null);
  const [reading, setReading] = useState(false);
  const usable = picked?.ok ? picked : null;
  const pick = (read: () => Promise<PickedSkillPackage>) => {
    setReading(true);
    void read()
      .catch((): PickedSkillPackage => ({ ok: false, problem: "unreadable" }))
      .then((result) => {
        setPicked(result);
        if (result.ok && !name.trim()) setName(result.name);
      })
      .finally(() => setReading(false));
  };
  const save = useMutation({
    mutationFn: async () => {
      if (usable) {
        if (!skill) return companyApi.publishSkillPackage(usable.archive, { name: name.trim(), mode, audience });
        await companyApi.updateSkill(skill.id, { name: name.trim(), mode, audience });
        return companyApi.replaceSkillPackage(skill.id, usable.archive);
      }
      const fields: NewSkill = { name: name.trim(), description: description.trim(), body, mode, audience };
      if (!skill) return companyApi.publishSkill(fields);
      const { body: text, ...rest } = fields;
      return companyApi.updateSkill(skill.id, text.trim() ? fields : rest);
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: companyKeys.skills });
      onClose();
    },
  });
  const tooLong = !usable && textBytes(body) > maxCompanySkillBytes;
  const hasText = usable !== null || skill !== undefined || body.trim().length > 0;
  const ready =
    name.trim().length > 0 &&
    audienceIsValid(audience) &&
    !tooLong &&
    !reading &&
    (picked === null || picked.ok) &&
    hasText;
  const refusal = save.error instanceof ApiError ? packageRefusals[save.error.code] : undefined;
  return (
    <Dialog labelledBy="company-skill-title" onClose={onClose}>
      <h2 className="h2" id="company-skill-title">
        {skill ? t("company.allowed.skillEditTitle", { name: skill.name }) : t("company.allowed.skillNewTitle")}
      </h2>
      <form
        className="co-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (ready && !save.isPending) save.mutate();
        }}
      >
        <label className="co-label">
          <span className="lbl">{t("company.allowed.skillName")}</span>
          <input
            className="field"
            value={name}
            maxLength={maxCompanyNameLength}
            onChange={(event) => setName(event.target.value)}
            placeholder={t("company.allowed.skillNamePlaceholder")}
          />
        </label>
        <label className="co-label">
          <span className="lbl">{t("company.allowed.skillDescription")}</span>
          <input
            className="field"
            value={usable ? usable.description : description}
            maxLength={500}
            disabled={usable !== null}
            onChange={(event) => setDescription(event.target.value)}
            placeholder={t("company.allowed.skillDescriptionPlaceholder")}
          />
        </label>
        <SkillPackageField
          {...(skill ? { skill } : {})}
          picked={picked}
          reading={reading}
          onPick={pick}
          onClear={() => setPicked(null)}
        />
        {usable ? (
          <p className="help">{t("company.allowed.skillFromPackage")}</p>
        ) : (
          <label className="co-label">
            <span className="lbl">
              {skill ? t("company.allowed.skillReplaceBody") : t("company.allowed.skillBody")}
            </span>
            <textarea
              className="field mono co-skill-body"
              value={body}
              onChange={(event) => setBody(event.target.value)}
              placeholder={t("company.allowed.skillBodyPlaceholder")}
              aria-invalid={tooLong}
              rows={6}
            />
            <span className={`help${tooLong ? " err" : ""}`}>
              {tooLong ? t("company.allowed.skillTooLong") : t("company.allowed.skillBodyHelp")}
            </span>
          </label>
        )}
        <div className="co-label">
          <span className="lbl">{t("company.allowed.skillMode")}</span>
          <div className="co-options" role="radiogroup">
            {(["always", "optional"] as const).map((item) => (
              <label key={item} className={`co-option${mode === item ? " on" : ""}`}>
                <input type="radio" name="skill-mode" checked={mode === item} onChange={() => setMode(item)} />
                {t(item === "always" ? "company.allowed.modeAlways" : "company.allowed.modeOptional")}
              </label>
            ))}
          </div>
        </div>
        <div className="co-label">
          <span className="lbl">{t("company.allowed.skillWho")}</span>
          <AudiencePicker value={audience} groups={groups.data ?? []} onChange={setAudience} />
        </div>
        {save.isError ? (
          <div className="help err" role="alert">
            <WarningCircleIcon size={14} />
            {refusal ? t(packageProblemText(refusal)) : t("prefs.saveFailed")}
          </div>
        ) : null}
        <div className="dialog-actions">
          <span className="faint co-grow co-small">{t("company.addKey.audit")}</span>
          <button type="button" className="btn" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="submit" className="btn p" disabled={!ready || save.isPending}>
            {save.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
            {skill ? t("common.save") : t("company.allowed.publish")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function SkillRow({ skill, company, onEdit }: { skill: CompanySkill; company: string; onEdit: () => void }) {
  const { t, plural } = useI18n();
  const client = useQueryClient();
  const groups = useGroups();
  const remove = useMutation({
    mutationFn: () => companyApi.removeSkill(skill.id),
    onSettled: () => void client.invalidateQueries({ queryKey: companyKeys.skills }),
  });
  const who = audienceLabel(skill.audience, groups.data, {
    everyone: t("company.audience.everyone"),
    nobody: t("company.audience.nobody"),
  });
  return (
    <div className="co-row co-skills-grid" role="row">
      <span className="co-who" role="cell">
        <span className="co-logo co-accent">
          <LightningIcon size={15} />
        </span>
        <span className="co-two">
          {skill.name}
          <span>
            {skill.managed
              ? t(
                  skill.mode === "always"
                    ? "company.allowed.skillAutomationOnForEveryone"
                    : "company.allowed.skillAutomationEveryoneCanTurnOn",
                )
              : skill.audience.everyone
                ? t(
                    skill.mode === "always"
                      ? "company.allowed.skillOnForEveryone"
                      : "company.allowed.skillEveryoneCanTurnOn",
                    { company },
                  )
                : t(skill.mode === "always" ? "company.allowed.skillOnFor" : "company.allowed.skillCanTurnOn", {
                    company,
                    who,
                  })}
            {skill.files.length > 0 ? ` · ${plural("company.allowed.skillFileCount", skill.files.length)}` : null}
          </span>
        </span>
      </span>
      <span role="cell">
        <span className={`tag${skill.mode === "always" ? " plan" : ""}`}>
          {t(skill.mode === "always" ? "company.allowed.modeAlways" : "company.allowed.modeOptional")}
        </span>
      </span>
      <RowMenu
        label={t("company.allowed.skillMoreFor", { name: skill.name })}
        busy={remove.isPending}
        actions={[
          ...(skill.managed ? [] : [{ label: t("common.edit"), onSelect: onEdit }]),
          {
            label: t("common.remove"),
            confirm: t(
              skill.managed ? "company.allowed.skillManagedRemoveConfirm" : "company.allowed.skillRemoveConfirm",
              { name: skill.name },
            ),
            danger: true,
            onSelect: () => remove.mutate(),
          },
        ]}
      />
    </div>
  );
}

function SettingsCards({ data }: { data: CompanyConnectors }) {
  const { t } = useI18n();
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: (body: { custom?: CompanyCustomConnectors; ownSkills?: boolean }) =>
      companyApi.updateConnectorSettings(body),
    onSuccess: (result) => client.setQueryData(companyKeys.connectors, result),
  });
  return (
    <div className="card co-custom">
      <div className="co-grow">
        <div className="co-card-title">
          {t("company.allowed.customTitle")}
          <HelpTip label={t("common.helpAbout", { topic: t("company.allowed.customTitle") })}>
            <p>{t("company.allowed.customBlockedHelp")}</p>
          </HelpTip>
        </div>
        <div className="faint co-small">{t("company.allowed.customHelp")}</div>
      </div>
      <div className="seg" role="radiogroup" aria-label={t("company.allowed.customTitle")}>
        {(Object.keys(customText) as CompanyCustomConnectors[]).map((item) => (
          <button
            key={item}
            role="radio"
            aria-checked={data.custom === item}
            className={data.custom === item ? "on" : ""}
            disabled={save.isPending}
            onClick={() => save.mutate({ custom: item })}
          >
            {t(customText[item])}
          </button>
        ))}
      </div>
    </div>
  );
}

function OwnSkillsRow({ data }: { data: CompanyConnectors }) {
  const { t } = useI18n();
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: (ownSkills: boolean) => companyApi.updateConnectorSettings({ ownSkills }),
    onSuccess: (result) => client.setQueryData(companyKeys.connectors, result),
  });
  return (
    <div className="co-row co-own-skills" role="row">
      <span role="cell">{t("company.allowed.ownSkills")}</span>
      <button
        className="tog"
        role="switch"
        aria-label={t("company.allowed.ownSkills")}
        aria-checked={data.ownSkills}
        disabled={save.isPending}
        onClick={() => save.mutate(!data.ownSkills)}
      />
    </div>
  );
}

export function AllowedScreen() {
  const { t } = useI18n();
  const me = useCompanyMe();
  const connectors = useCompanyConnectors();
  const skills = useCompanySkills();
  const [publishing, setPublishing] = useState(false);
  const [editing, setEditing] = useState<CompanySkill | null>(null);
  const company = me.data?.company.name ?? "";

  return (
    <SettingsPage title={t("company.allowed.title")} help={<p>{t("company.allowed.intro")}</p>}>
      <div className="co-page">
        <ManagedConnectorsSection />
        {connectors.isLoading ? (
          <TableSkeleton grid="allowed-grid" columns={4} lead="logo" actions />
        ) : connectors.error || !connectors.data ? (
          <ErrorState error={connectors.error} onRetry={() => void connectors.refetch()} />
        ) : (
          <>
            <RequestsSection />
            {connectors.data.connectors.length === 0 ? (
              <EmptyState icon={<PlugsIcon size={24} />} title={t("company.allowed.emptyConnectors")} />
            ) : (
              <div className="card co-table" role="table">
                <div className="co-row co-head allowed-grid" role="row">
                  <span role="columnheader">{t("company.allowed.colConnector")}</span>
                  <span role="columnheader">{t("company.allowed.colWho")}</span>
                  <span role="columnheader">{t("company.allowed.colWrites")}</span>
                  <span role="columnheader">
                    <span className="sr-only">{t("company.models.colActions")}</span>
                  </span>
                </div>
                {connectors.data.connectors.map((connector) => (
                  <ConnectorRow key={connector.id} connector={connector} />
                ))}
              </div>
            )}
            <SettingsCards data={connectors.data} />
          </>
        )}

        <div className="co-section-head">
          <h2 className="h2">{t("company.allowed.skillsTitle")}</h2>
          <button className="btn sm" onClick={() => setPublishing(true)}>
            <PlusIcon size={14} />
            {t("company.allowed.publishSkill")}
          </button>
        </div>
        {skills.isLoading ? (
          <TableSkeleton grid="co-own-skills" columns={1} head={false} />
        ) : skills.error || !skills.data ? (
          <ErrorState error={skills.error} onRetry={() => void skills.refetch()} />
        ) : (
          <div className="card co-table" role="table">
            {skills.data.length === 0 ? (
              <div className="co-row co-own-skills faint" role="row">
                <span role="cell">{t("company.allowed.emptySkills", { company })}</span>
              </div>
            ) : (
              skills.data.map((skill) => (
                <SkillRow key={skill.id} skill={skill} company={company} onEdit={() => setEditing(skill)} />
              ))
            )}
            {connectors.data ? <OwnSkillsRow data={connectors.data} /> : null}
          </div>
        )}
        <SkillPublishKeysSection />
      </div>
      {publishing ? <SkillDialog onClose={() => setPublishing(false)} /> : null}
      {editing ? <SkillDialog skill={editing} onClose={() => setEditing(null)} /> : null}
    </SettingsPage>
  );
}
