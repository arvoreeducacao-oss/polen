import { HardDrivesIcon, ListMagnifyingGlassIcon, WarningCircleIcon } from "../../components/icons.tsx";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { MessageKey } from "@polen/shared/i18n";
import { SelectMenu } from "../../components/select-menu.tsx";
import { SettingLocked, SettingRow, SettingSection, SettingSwitch } from "../../components/setting-row.tsx";
import { EmptyState, ErrorState } from "../../components/states.tsx";
import { formatClock, useI18n } from "../../lib/i18n.tsx";
import { SettingsPage } from "../personalize/settings-layout.tsx";
import { PersonAvatar } from "../../components/person-avatar.tsx";
import {
  driveAdminApi,
  driveAdminKeys,
  driveAuditActions,
  driveNotConnected,
  isKnownDriveAction,
  offlineDayChoices,
  trashDayChoices,
  useDriveAudit,
  useDrivePolicy,
  withCurrent,
  type DriveAuditEvent,
  type DriveAuditFilter,
  type DrivePolicy,
  type KnownDriveAuditAction,
} from "./drive-admin.ts";
import { useCompanyMe } from "./queries.ts";
import "./company.css";
import { SectionsSkeleton } from "../personalize/settings-skeletons.tsx";
import { TableSkeleton } from "./table-skeleton.tsx";

export function DriveAdminError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { t } = useI18n();
  const me = useCompanyMe();
  if (!driveNotConnected(error)) return <ErrorState error={error} onRetry={onRetry} />;
  return (
    <EmptyState
      icon={<HardDrivesIcon size={24} />}
      title={t("company.drive.notConnectedTitle", { company: me.data?.company.name ?? "" })}
    >
      <p className="sub2">{t("company.drive.notConnectedHelp")}</p>
    </EmptyState>
  );
}

function NotYet() {
  const { t } = useI18n();
  return (
    <span className="tag co-not-yet" title={t("company.drive.notYetHelp")}>
      {t("company.drive.notYet")}
    </span>
  );
}

function useSavePolicy(policy: DrivePolicy) {
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: driveAdminApi.putPolicy,
    onSuccess: (saved) => client.setQueryData(driveAdminKeys.policy, saved),
    onError: () => void client.invalidateQueries({ queryKey: driveAdminKeys.policy }),
  });
  return { save, change: (next: Partial<DrivePolicy>) => save.mutate({ ...policy, ...next }) };
}

function SaveFailed() {
  const { t } = useI18n();
  return (
    <div className="notice error" role="alert">
      <WarningCircleIcon size={18} />
      <div className="nt">{t("prefs.saveFailed")}</div>
    </div>
  );
}

function PolicyPage({
  title,
  help,
  children,
}: {
  title: string;
  help?: ReactNode;
  children: (policy: DrivePolicy) => ReactNode;
}) {
  const { t } = useI18n();
  const policy = useDrivePolicy();
  return (
    <SettingsPage
      title={title}
      help={
        <>
          <p>{t("company.models.applyNote")}</p>
          {help}
        </>
      }
    >
      <div className="co-page">
        {policy.isLoading ? (
          <SectionsSkeleton sections={[1, 1, 1]} />
        ) : policy.error || !policy.data ? (
          <DriveAdminError error={policy.error} onRetry={() => void policy.refetch()} />
        ) : (
          children(policy.data)
        )}
      </div>
    </SettingsPage>
  );
}

function OnlyCompanyHelp() {
  const { t } = useI18n();
  const me = useCompanyMe();
  return (
    <p>
      <strong>{t("company.drive.onlyCompany", { company: me.data?.company.name ?? "" })}</strong>
      {t("company.drive.onlyCompanyHelp")}
    </p>
  );
}

function SharingCards({ policy }: { policy: DrivePolicy }) {
  const { t } = useI18n();
  const me = useCompanyMe();
  const company = me.data?.company.name ?? "";
  const { save, change } = useSavePolicy(policy);
  return (
    <>
      {save.isError ? <SaveFailed /> : null}
      <SettingSection title={t("company.drive.shareTitle")} help={<p>{t("company.drive.shareHelp")}</p>}>
        <SettingRow
          label={t("company.drive.editorsShare")}
          hint={t("company.drive.editorsShareHelp")}
          control={
            <SettingSwitch
              label={t("company.drive.editorsShare")}
              checked={policy.sharing === "editors"}
              disabled={save.isPending}
              onChange={(value) => change({ sharing: value ? "editors" : "owners" })}
            />
          }
        />
      </SettingSection>
      <SettingSection title={t("company.drive.teamTitle")} help={<p>{t("company.drive.teamHelp", { company })}</p>}>
        <SettingRow
          label={t("company.drive.teamWho")}
          hint={t("company.drive.teamWhoHelp")}
          badge={<NotYet />}
          control={
            <SelectMenu
              label={t("company.drive.teamWho")}
              value={policy.teamFolders}
              disabled={save.isPending}
              groups={[
                {
                  options: [
                    { value: "admins", label: t("company.drive.teamAdmins") },
                    { value: "everyone", label: t("company.drive.teamEveryone") },
                  ],
                },
              ]}
              onChange={(teamFolders) => change({ teamFolders })}
            />
          }
        />
      </SettingSection>
      <SettingSection>
        <SettingRow
          label={t("company.drive.aiReads")}
          hint={t("company.drive.aiReadsHelp")}
          more={<p>{t("company.drive.aiReadsMore")}</p>}
          control={
            <SettingSwitch
              label={t("company.drive.aiReads")}
              checked={policy.aiReadsDrive}
              disabled={save.isPending}
              onChange={(aiReadsDrive) => change({ aiReadsDrive })}
            />
          }
        />
      </SettingSection>
      <SettingSection>
        <SettingRow
          label={t("company.drive.screensReadOnly")}
          hint={t("company.drive.screensReadOnlyHelp")}
          more={<p>{t("company.drive.screensReadOnlyMore")}</p>}
          control={
            <SettingSwitch
              label={t("company.drive.screensReadOnly")}
              checked={policy.screensReadOnly}
              disabled={save.isPending}
              onChange={(screensReadOnly) => change({ screensReadOnly })}
            />
          }
        />
      </SettingSection>
    </>
  );
}

export function DriveSharingScreen() {
  const { t } = useI18n();
  return (
    <PolicyPage title={t("company.drive.sharingTitle")} help={<OnlyCompanyHelp />}>
      {(policy) => <SharingCards policy={policy} />}
    </PolicyPage>
  );
}

function RetentionCards({ policy }: { policy: DrivePolicy }) {
  const { t, plural } = useI18n();
  const me = useCompanyMe();
  const company = me.data?.company.name ?? "";
  const { save, change } = useSavePolicy(policy);
  return (
    <>
      {save.isError ? <SaveFailed /> : null}
      <SettingSection>
        <SettingRow
          label={t("company.drive.trash")}
          hint={t("company.drive.trashHelp")}
          badge={<NotYet />}
          control={
            <SelectMenu
              label={t("company.drive.trash")}
              value={String(policy.trashDays)}
              disabled={save.isPending}
              groups={[
                {
                  options: withCurrent(trashDayChoices, policy.trashDays).map((days) => ({
                    value: String(days),
                    label: plural("company.policies.days", days),
                  })),
                },
              ]}
              onChange={(days) => change({ trashDays: Number(days) })}
            />
          }
        />
        <SettingRow
          label={t("company.drive.offline")}
          hint={t("company.drive.offlineHelp")}
          badge={<NotYet />}
          control={
            <SelectMenu
              label={t("company.drive.offline")}
              value={policy.offlineCopyDays === null ? "none" : String(policy.offlineCopyDays)}
              disabled={save.isPending}
              groups={[
                {
                  options: [
                    { value: "none", label: t("company.drive.offlineNone") },
                    ...withCurrent(offlineDayChoices, policy.offlineCopyDays).map((days) => ({
                      value: String(days),
                      label: plural("company.policies.days", days),
                    })),
                  ],
                },
              ]}
              onChange={(days) => change({ offlineCopyDays: days === "none" ? null : Number(days) })}
            />
          }
        />
        <SettingRow
          label={t("company.drive.leaves", { company })}
          hint={t("company.drive.leavesHelp")}
          more={<p>{t("company.drive.leavesMore")}</p>}
          control={<SettingLocked label={t("company.drive.leavesFixed")} />}
        />
      </SettingSection>
    </>
  );
}

export function DriveRetentionScreen() {
  const { t } = useI18n();
  return (
    <PolicyPage title={t("company.drive.retentionTitle")}>{(policy) => <RetentionCards policy={policy} />}</PolicyPage>
  );
}

const actionText: Record<KnownDriveAuditAction, MessageKey> = {
  "item.created": "company.driveAudit.created",
  "item.renamed": "company.driveAudit.renamed",
  "item.version_added": "company.driveAudit.versionAdded",
  "item.moved": "company.driveAudit.moved",
  "item.shared": "company.driveAudit.shared",
  "item.unshared": "company.driveAudit.unshared",
  "item.transferred": "company.driveAudit.transferred",
  "access.requested": "company.driveAudit.accessRequested",
  "access.request_dismissed": "company.driveAudit.accessDismissed",
  "group.removed": "company.driveAudit.groupRemoved",
  "device.first_seen": "company.driveAudit.deviceFirstSeen",
  "device.refused": "company.driveAudit.deviceRefused",
  "policy.changed": "company.driveAudit.policyChanged",
  "hold.created": "company.driveAudit.holdCreated",
  "hold.released": "company.driveAudit.holdReleased",
  "comment.added": "company.driveAudit.commentAdded",
  "comment.deleted": "company.driveAudit.commentDeleted",
  "item.status_changed": "company.driveAudit.statusChanged",
};

const companyActionText: Partial<Record<string, MessageKey>> = {
  "item.shared": "company.driveAudit.sharedCompany",
  "item.unshared": "company.driveAudit.unsharedCompany",
};

const actionKind: Record<KnownDriveAuditAction, MessageKey> = {
  "item.created": "company.driveAudit.kindCreated",
  "item.renamed": "company.driveAudit.kindRenamed",
  "item.version_added": "company.driveAudit.kindVersionAdded",
  "item.moved": "company.driveAudit.kindMoved",
  "item.shared": "company.driveAudit.kindShared",
  "item.unshared": "company.driveAudit.kindUnshared",
  "item.transferred": "company.driveAudit.kindTransferred",
  "access.requested": "company.driveAudit.kindAccessRequested",
  "access.request_dismissed": "company.driveAudit.kindAccessDismissed",
  "group.removed": "company.driveAudit.kindGroupRemoved",
  "device.first_seen": "company.driveAudit.kindDeviceFirstSeen",
  "device.refused": "company.driveAudit.kindDeviceRefused",
  "policy.changed": "company.driveAudit.kindPolicyChanged",
  "hold.created": "company.driveAudit.kindHoldCreated",
  "hold.released": "company.driveAudit.kindHoldReleased",
  "comment.added": "company.driveAudit.kindCommentAdded",
  "comment.deleted": "company.driveAudit.kindCommentDeleted",
  "item.status_changed": "company.driveAudit.kindStatusChanged",
};

function DriveEventRow({ event }: { event: DriveAuditEvent }) {
  const { t, locale } = useI18n();
  const who = event.actor?.name || event.actor?.email || t("company.driveAudit.system");
  const item = event.item?.title ?? t("company.driveAudit.noItem");
  const name = typeof event.details.name === "string" ? event.details.name : "";
  const companyText = event.details.principalKind === "company" ? companyActionText[event.action] : undefined;
  return (
    <div className="co-row drive-events-grid" role="row">
      <span className="muted co-small" role="cell">
        {formatClock(locale, event.at)}
      </span>
      <span className="co-who" role="cell">
        {event.actor ? (
          <PersonAvatar seed={event.actor.id} name={who} picture={event.actor.picture} className="av co-av" />
        ) : (
          <span className="av co-av" aria-hidden="true">
            M
          </span>
        )}
        <span className="co-ellipsis">{who}</span>
      </span>
      <span className="co-two co-wrap" role="cell">
        {companyText
          ? t(companyText, { item })
          : isKnownDriveAction(event.action)
            ? t(actionText[event.action], { item, name })
            : t("company.driveAudit.other", { item, action: event.action })}
      </span>
    </div>
  );
}

export function DriveAuditView({ filter }: { filter: DriveAuditFilter }) {
  const { t } = useI18n();
  const audit = useDriveAudit(filter);
  if (audit.isLoading) return <TableSkeleton grid="drive-events-grid" columns={3} rows={6} main={2} />;
  if (audit.error || !audit.data) return <DriveAdminError error={audit.error} onRetry={() => void audit.refetch()} />;
  const events = audit.data.pages.flatMap((page) => page.events);
  return (
    <>
      {events.length === 0 ? (
        <EmptyState icon={<ListMagnifyingGlassIcon size={24} />} title={t("company.driveAudit.empty")} />
      ) : (
        <div className="card co-table" role="table">
          <div className="co-row co-head drive-events-grid" role="row">
            <span role="columnheader">{t("company.audit.colWhen")}</span>
            <span role="columnheader">{t("company.audit.colWho")}</span>
            <span role="columnheader">{t("company.audit.colWhat")}</span>
          </div>
          {events.map((event) => (
            <DriveEventRow key={event.seq} event={event} />
          ))}
        </div>
      )}
      {audit.hasNextPage ? (
        <button
          className="btn sm co-more"
          disabled={audit.isFetchingNextPage}
          onClick={() => void audit.fetchNextPage()}
        >
          {t("company.driveAudit.more")}
        </button>
      ) : null}
    </>
  );
}

export function DriveActionFilter({ value, onChange }: { value: string; onChange: (action: string) => void }) {
  const { t } = useI18n();
  return (
    <SelectMenu
      className="field co-filter"
      label={t("company.driveAudit.filter")}
      value={value}
      groups={[
        {
          options: [
            { value: "", label: t("company.driveAudit.everything") },
            ...driveAuditActions.map((action) => ({ value: action, label: t(actionKind[action]) })),
          ],
        },
      ]}
      onChange={onChange}
    />
  );
}
