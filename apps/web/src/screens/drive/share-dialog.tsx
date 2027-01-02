import { CheckIcon, XIcon } from "@phosphor-icons/react";
import {
  BuildingsIcon,
  LinkIcon,
  LockSimpleIcon,
  UserPlusIcon,
  UsersThreeIcon,
  WarningCircleIcon,
} from "../../components/icons.tsx";
import { useId, useRef, useState, type KeyboardEvent } from "react";
import { Link } from "react-router";
import type {
  DriveAccessEntry,
  DriveAccessList,
  DriveAccessRequest,
  DriveCompanyAccess,
  DriveItem,
  DrivePrincipalSummary,
  DriveRole,
} from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { Loading } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { useDriveStatus } from "./api.ts";
import { DriveDialog } from "./drive-dialogs.tsx";
import { SelectMenu } from "../../components/select-menu.tsx";
import {
  entryDetail,
  optionDetail,
  principalKey,
  roleChoices,
  roleLabel,
  rolesFor,
  shareLabel,
  useSharing,
} from "./sharing.ts";
import { PersonAvatar } from "../../components/person-avatar.tsx";
import { AgentMark } from "../../phone/agent-mark.tsx";

const removeAccess = "remove";

export function PrincipalAvatar({ summary }: { summary: DrivePrincipalSummary }) {
  if (summary.agent) {
    return (
      <span className="av drive-share-group" aria-hidden="true">
        <AgentMark of="company" size={14} />
      </span>
    );
  }
  if (summary.principal.kind === "group") {
    return (
      <span className="av drive-share-group" aria-hidden="true">
        <UsersThreeIcon size={14} />
      </span>
    );
  }
  return <PersonAvatar seed={summary.principal.id} name={summary.name} picture={summary.picture} />;
}

function EntryRow({
  entry,
  item,
  canShare,
  busy,
  onChange,
}: {
  entry: DriveAccessEntry;
  item: DriveItem;
  canShare: boolean;
  busy: boolean;
  onChange: (entry: DriveAccessEntry, role: DriveRole | null) => void;
}) {
  const words = useI18n();
  const { t } = words;
  return (
    <li className="drive-share-row">
      <PrincipalAvatar summary={entry} />
      <span className="drive-share-who">
        <span className="drive-share-name">{entry.name}</span>
        <span className="sub2">
          {entryDetail(entry, words)}
          {entry.inheritedFrom ? (
            <>
              {" · "}
              {t("drive.share.fromFolder")}{" "}
              <Link to={`/drive/f/${entry.inheritedFrom.id}`} className="drive-share-folder">
                {entry.inheritedFrom.title}
              </Link>
            </>
          ) : null}
        </span>
      </span>
      {entry.inheritedFrom ? (
        <span className="drive-share-role muted" title={t("drive.share.inheritedHelp")}>
          {t(roleLabel[entry.role])}
          <LockSimpleIcon size={12} aria-hidden="true" />
        </span>
      ) : canShare ? (
        <SelectMenu<DriveRole | typeof removeAccess>
          className="drive-share-select"
          label={t("drive.share.roleOf", { name: entry.name })}
          value={entry.role}
          disabled={busy}
          groups={[
            {
              options: roleChoices(item, entry.role).map((role) => ({ value: role, label: t(roleLabel[role]) })),
            },
            { options: [{ value: removeAccess, label: t("drive.share.remove"), danger: true }] },
          ]}
          onChange={(nextRole) => onChange(entry, nextRole === removeAccess ? null : nextRole)}
        />
      ) : (
        <span className="drive-share-role muted">{t(roleLabel[entry.role])}</span>
      )}
    </li>
  );
}

function AccessList({
  item,
  list,
  busy,
  onChange,
}: {
  item: DriveItem;
  list: DriveAccessList;
  busy: boolean;
  onChange: (entry: DriveAccessEntry, role: DriveRole | null) => void;
}) {
  const { t } = useI18n();
  const status = useDriveStatus();
  const meId = status.data?.state === "ready" ? status.data.person.id : null;
  const ownerName = list.owner ? (list.owner.name ?? list.owner.email) : null;
  return (
    <ul className="drive-share-list" aria-label={t("drive.share.withAccess")}>
      <li className="drive-share-row">
        {list.owner && ownerName ? (
          <PersonAvatar seed={list.owner.id} name={ownerName} picture={list.owner.picture} />
        ) : (
          <span className="av drive-share-group" aria-hidden="true">
            <UsersThreeIcon size={14} />
          </span>
        )}
        <span className="drive-share-who">
          <span className="drive-share-name">
            {list.owner
              ? list.owner.id === meId
                ? t("drive.share.you", { name: ownerName ?? "" })
                : ownerName
              : t("drive.owner.company")}
          </span>
          <span className="sub2">{t(list.owner ? "drive.share.ownerHelp" : "drive.share.teamFolderHelp")}</span>
        </span>
        <span className="drive-share-role muted">{t("drive.access.owner")}</span>
      </li>
      {list.entries.map((entry) => (
        <EntryRow
          key={principalKey(entry)}
          entry={entry}
          item={item}
          canShare={list.canShare}
          busy={busy}
          onChange={onChange}
        />
      ))}
    </ul>
  );
}

type GeneralScope = "restricted" | "company";

function GeneralAccess({
  item,
  company,
  canShare,
  busy,
  onChange,
}: {
  item: DriveItem;
  company: DriveCompanyAccess | null;
  canShare: boolean;
  busy: boolean;
  onChange: (role: DriveRole | null) => void;
}) {
  const { t, plural } = useI18n();
  const inherited = company?.inheritedFrom ?? null;
  const editable = canShare && inherited === null;
  const scope: GeneralScope = company ? "company" : "restricted";
  const scopeLabel: Record<GeneralScope, MessageKey> = {
    restricted: "drive.share.restricted",
    company: "drive.share.company",
  };
  return (
    <div className="drive-share-general">
      <span className="drive-kind" aria-hidden="true">
        {company ? <BuildingsIcon size={16} /> : <LockSimpleIcon size={16} />}
      </span>
      <span className="drive-share-who">
        {editable ? (
          <SelectMenu<GeneralScope>
            className="drive-share-scope"
            label={t("drive.share.general")}
            value={scope}
            disabled={busy}
            groups={[
              {
                options: [
                  { value: "restricted", label: t("drive.share.restricted") },
                  { value: "company", label: t("drive.share.company") },
                ],
              },
            ]}
            onChange={(next) => {
              if (next !== scope) onChange(next === "company" ? "viewer" : null);
            }}
          />
        ) : (
          <span className="drive-share-name">{t(scopeLabel[scope])}</span>
        )}
        <span className="sub2 drive-share-general-help">
          {company ? t("drive.share.companyHelp") : t("drive.share.restrictedHelp")}
          {company ? ` ${plural("drive.share.companyPeople", company.people)}` : null}
          {inherited ? (
            <>
              {" · "}
              {t("drive.share.fromFolder")}{" "}
              <Link to={`/drive/f/${inherited.id}`} className="drive-share-folder">
                {inherited.title}
              </Link>
            </>
          ) : null}
        </span>
      </span>
      {company ? (
        editable ? (
          <SelectMenu<DriveRole>
            className="drive-share-select"
            label={t("drive.share.companyRole")}
            value={company.role}
            disabled={busy}
            groups={[
              {
                options: roleChoices(item, company.role).map((role) => ({ value: role, label: t(roleLabel[role]) })),
              },
            ]}
            onChange={onChange}
          />
        ) : (
          <span className="drive-share-role muted" title={inherited ? t("drive.share.inheritedHelp") : undefined}>
            {t(roleLabel[company.role])}
            {inherited ? <LockSimpleIcon size={12} aria-hidden="true" /> : null}
          </span>
        )
      ) : null}
    </div>
  );
}

function RequestList({
  requests,
  busy,
  onGive,
  onDismiss,
}: {
  requests: DriveAccessRequest[];
  busy: boolean;
  onGive: (request: DriveAccessRequest) => void;
  onDismiss: (request: DriveAccessRequest) => void;
}) {
  const { t } = useI18n();
  return (
    <>
      <div className="lbl drive-save-label">{t("drive.share.requests")}</div>
      <ul className="drive-share-list" aria-label={t("drive.share.requests")}>
        {requests.map((request) => (
          <li key={request.person.id} className="drive-share-row">
            <PersonAvatar seed={request.person.id} name={request.person.name} picture={request.person.picture} />
            <span className="drive-share-who">
              <span className="drive-share-name">{request.person.name}</span>
              <span className="sub2">{t("drive.share.asks", { role: t(roleLabel[request.role]) })}</span>
            </span>
            <button type="button" className="btn sm g" disabled={busy} onClick={() => onDismiss(request)}>
              {t("drive.share.dismiss")}
            </button>
            <button type="button" className="btn sm" disabled={busy} onClick={() => onGive(request)}>
              {t("drive.share.give")}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

export function DriveShareDialog({ open, item, onClose }: { open: boolean; item: DriveItem; onClose: () => void }) {
  const words = useI18n();
  const { t } = words;
  const input = useRef<HTMLInputElement>(null);
  const listboxId = useId();
  const [active, setActive] = useState(0);
  const sharing = useSharing(item, open);
  const { access, list, canShare, query, setQuery, options, picked, role, busy, failure, copied } = sharing;
  const showOptions = sharing.typed.length > 0;

  const pick = (option: DrivePrincipalSummary) => {
    sharing.pick(option);
    setActive(0);
    input.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Backspace" && query === "" && picked.length > 0) {
      sharing.unpickLast();
      return;
    }
    if (!showOptions) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((current) => Math.min(current + 1, Math.max(options.length - 1, 0)));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((current) => Math.max(current - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      const option = options[active];
      if (option) pick(option);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.nativeEvent.stopPropagation();
      setQuery("");
    }
  };

  return (
    <DriveDialog
      open={open}
      onClose={onClose}
      title={t("drive.share.title", { title: item.title })}
      initialFocus={input}
    >
      <div className="drive-share-body">
        {canShare || access.isLoading ? (
          <>
            <div className="drive-share-add">
              <div className="field drive-share-field">
                <UserPlusIcon size={16} aria-hidden="true" className="muted" />
                {picked.map((entry) => (
                  <span key={principalKey(entry)} className="drive-share-chip">
                    {entry.name}
                    <button
                      type="button"
                      className="ib"
                      aria-label={t("drive.share.unpick", { name: entry.name })}
                      onClick={() => sharing.unpick(entry)}
                    >
                      <XIcon size={12} />
                    </button>
                  </span>
                ))}
                <input
                  ref={input}
                  role="combobox"
                  aria-expanded={showOptions}
                  aria-controls={listboxId}
                  aria-autocomplete="list"
                  aria-activedescendant={showOptions && options[active] ? `${listboxId}-${active}` : undefined}
                  aria-label={t("drive.share.add")}
                  placeholder={picked.length > 0 ? "" : t("drive.share.add")}
                  value={query}
                  disabled={!canShare}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setActive(0);
                  }}
                  onKeyDown={onKeyDown}
                />
              </div>
              {picked.length > 0 ? (
                <SelectMenu
                  className="drive-share-select"
                  label={t("drive.share.newRole")}
                  value={role}
                  groups={[
                    { options: rolesFor(item).map((option) => ({ value: option, label: t(roleLabel[option]) })) },
                  ]}
                  onChange={sharing.setRole}
                />
              ) : null}
              {showOptions ? (
                <ul id={listboxId} role="listbox" className="drive-share-options">
                  {sharing.searching ? (
                    <li className="drive-share-hint sub2">{t("drive.share.searching")}</li>
                  ) : options.length === 0 ? (
                    <li className="drive-share-hint sub2">{t("drive.share.noMatch", { query: sharing.typed })}</li>
                  ) : (
                    options.map((option, index) => (
                      <li
                        key={principalKey(option)}
                        id={`${listboxId}-${index}`}
                        role="option"
                        aria-selected={index === active}
                        className={`drive-share-option${index === active ? " active" : ""}`}
                        onMouseEnter={() => setActive(index)}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => pick(option)}
                      >
                        <PrincipalAvatar summary={option} />
                        <span className="drive-share-who">
                          <span className="drive-share-name">{option.name}</span>
                          <span className="sub2">{optionDetail(option, words)}</span>
                        </span>
                      </li>
                    ))
                  )}
                </ul>
              ) : null}
            </div>
            <p className="help drive-share-only">{t("drive.share.onlyCompany")}</p>
          </>
        ) : (
          <p className="sub2 drive-share-only">{t("drive.share.cannotShare")}</p>
        )}

        {failure ? (
          <p className="help err" role="alert">
            <WarningCircleIcon size={14} />
            {t(failure)}
          </p>
        ) : null}

        {picked.length > 0 ? (
          <div className="drive-share-invite">
            <span className="sp" />
            <button type="button" className="btn g" disabled={busy} onClick={sharing.unpickAll}>
              {t("common.cancel")}
            </button>
            <button type="button" className="btn p" disabled={busy} onClick={() => void sharing.share()}>
              {shareLabel(picked, words)}
            </button>
          </div>
        ) : (
          <>
            {list?.requests?.length ? (
              <RequestList
                requests={list.requests}
                busy={busy}
                onGive={(request) => void sharing.answer(request, true)}
                onDismiss={(request) => void sharing.answer(request, false)}
              />
            ) : null}
            <div className="lbl drive-save-label">{t("drive.share.withAccess")}</div>
            {access.isLoading ? <Loading /> : null}
            {access.error ? (
              <p className="help err" role="alert">
                <WarningCircleIcon size={14} />
                {t("drive.share.loadFailed")}
              </p>
            ) : null}
            {list ? (
              <AccessList
                item={item}
                list={list}
                busy={busy}
                onChange={(entry, next) => void sharing.change(entry, next)}
              />
            ) : null}
            <div className="lbl drive-save-label">{t("drive.share.general")}</div>
            <GeneralAccess
              item={item}
              company={list?.company ?? null}
              canShare={canShare}
              busy={busy || !list}
              onChange={(next) => void sharing.changeCompany(next)}
            />
          </>
        )}
      </div>
      {picked.length > 0 ? null : (
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={() => void sharing.copyLink()}>
            {copied ? <CheckIcon size={15} /> : <LinkIcon size={15} />}
            {t(copied ? "drive.share.copied" : "drive.share.copyLink")}
          </button>
          <span className="sub2 drive-share-linknote">{t("drive.share.linkNote")}</span>
          <span className="sp" />
          <button type="button" className="btn p" onClick={onClose}>
            {t("drive.share.done")}
          </button>
        </div>
      )}
    </DriveDialog>
  );
}
