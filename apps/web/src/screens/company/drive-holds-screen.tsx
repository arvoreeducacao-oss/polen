import {
  CircleNotchIcon,
  ListMagnifyingGlassIcon,
  LockKeyIcon,
  PlusIcon,
  UserIcon,
  WarningCircleIcon,
  XIcon,
} from "@phosphor-icons/react";
import { FolderIcon } from "../../components/icons.tsx";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useDeferredValue, useState } from "react";
import { EmptyState } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { SettingsPage } from "../personalize/settings-layout.tsx";
import { PersonAvatar } from "../../components/person-avatar.tsx";
import {
  driveAdminApi,
  driveAdminKeys,
  driveNotConnected,
  useDriveHolds,
  useHoldPreview,
  useHoldTargets,
  type DriveAdminFolder,
  type DriveAdminPerson,
  type DriveHold,
  type DriveHoldKind,
} from "./drive-admin.ts";
import { DriveAdminError } from "./drive-admin-screens.tsx";
import { holdTargetName, folderPath } from "./holds.ts";
import { Dialog } from "./ui.tsx";
import "./company.css";

type Target = { kind: "person"; person: DriveAdminPerson } | { kind: "folder"; folder: DriveAdminFolder };

function HoldRow({ hold, onRelease }: { hold: DriveHold; onRelease: () => void }) {
  const { t, number, locale } = useI18n();
  const name = holdTargetName(hold.target);
  const since = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(new Date(hold.createdAt));
  return (
    <div className="co-row holds-grid" role="row">
      <span className="co-two" role="cell">
        {hold.name}
        {hold.note ? <span>{hold.note}</span> : null}
      </span>
      <span className="co-who" role="cell">
        {hold.target.kind === "person" ? (
          <PersonAvatar
            seed={hold.target.person.id}
            name={name}
            picture={hold.target.person.picture}
            className="av co-av"
          />
        ) : (
          <span className="co-logo" aria-hidden="true">
            <FolderIcon size={15} />
          </span>
        )}
        <span className="co-two">
          {name}
          <span>{t(hold.target.kind === "person" ? "company.holds.kindPerson" : "company.holds.kindFolder")}</span>
        </span>
      </span>
      <span className="co-two" role="cell">
        <span className="num">{number(hold.items)}</span>
        {hold.inTrash > 0 ? <span>{t("company.holds.inTrash", { count: number(hold.inTrash) })}</span> : null}
      </span>
      <span className="muted" role="cell">
        {since}
      </span>
      <span className="muted co-ellipsis" role="cell">
        {hold.createdBy.name ?? ""}
      </span>
      <span className="co-end" role="cell">
        <button className="btn sm" aria-label={t("company.holds.releaseFor", { name: hold.name })} onClick={onRelease}>
          {t("company.holds.release")}
        </button>
      </span>
    </div>
  );
}

function TargetResults({
  kind,
  query,
  onPick,
}: {
  kind: DriveHoldKind;
  query: string;
  onPick: (target: Target) => void;
}) {
  const { t, locale } = useI18n();
  const { people, folders } = useHoldTargets(kind, query);
  const loading = kind === "person" ? people.isLoading : folders.isLoading;
  const date = (value: string) =>
    new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(new Date(value));
  if (!query) return null;
  const empty = kind === "person" ? (people.data ?? []).length === 0 : (folders.data ?? []).length === 0;
  return (
    <span className="co-suggest">
      {empty && !loading ? <span className="faint co-small">{t("company.holds.noMatch", { query })}</span> : null}
      {kind === "person"
        ? (people.data ?? []).map((person) => (
            <button
              key={person.id}
              type="button"
              className="menu-row"
              onClick={() => onPick({ kind: "person", person })}
            >
              <span className="co-two">
                {person.name ?? person.email}
                <span>{person.email}</span>
              </span>
              {person.inactiveSince ? (
                <span className="tag">{t("company.holds.left", { date: date(person.inactiveSince) })}</span>
              ) : null}
            </button>
          ))
        : (folders.data ?? []).map((folder) => (
            <button
              key={folder.id}
              type="button"
              className="menu-row"
              onClick={() => onPick({ kind: "folder", folder })}
            >
              <span className="co-two">
                {folderPath(folder)}
                <span>
                  {folder.teamFolder
                    ? t("company.holds.teamFolder")
                    : t("company.holds.ownedBy", { name: folder.ownerName ?? "" })}
                </span>
              </span>
            </button>
          ))}
    </span>
  );
}

function Picked({ target, onClear }: { target: Target; onClear: () => void }) {
  const { t, locale } = useI18n();
  return (
    <span className="field co-picked">
      {target.kind === "person" ? (
        <>
          <PersonAvatar
            seed={target.person.id}
            name={target.person.name ?? target.person.email}
            picture={target.person.picture}
            className="av co-av"
          />
          <span className="co-two co-grow">
            {target.person.name ?? target.person.email}
            <span>{target.person.email}</span>
          </span>
          {target.person.inactiveSince ? (
            <span className="tag">
              {t("company.holds.left", {
                date: new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(
                  new Date(target.person.inactiveSince),
                ),
              })}
            </span>
          ) : null}
        </>
      ) : (
        <>
          <FolderIcon size={16} className="muted" />
          <span className="co-grow">{folderPath(target.folder)}</span>
        </>
      )}
      <button type="button" className="ib" aria-label={t("company.holds.clear")} onClick={onClear}>
        <XIcon size={14} />
      </button>
    </span>
  );
}

function NewHoldDialog({ onClose }: { onClose: () => void }) {
  const { t, plural, number } = useI18n();
  const client = useQueryClient();
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [kind, setKind] = useState<DriveHoldKind>("person");
  const [text, setText] = useState("");
  const query = useDeferredValue(text.trim());
  const [target, setTarget] = useState<Target | null>(null);
  const targetId = target ? (target.kind === "person" ? target.person.id : target.folder.id) : null;
  const preview = useHoldPreview(target && targetId ? { kind: target.kind, id: targetId } : null);
  const create = useMutation({
    mutationFn: () =>
      driveAdminApi.createHold({
        name: name.trim(),
        note: note.trim() ? note.trim() : null,
        target: { kind: target?.kind ?? kind, id: targetId ?? "" },
      }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: driveAdminKeys.holds });
      onClose();
    },
  });
  const ready = name.trim().length > 0 && target !== null && preview.data !== undefined && !create.isPending;
  const targetName = target
    ? target.kind === "person"
      ? (target.person.name ?? target.person.email)
      : folderPath(target.folder)
    : "";
  return (
    <Dialog labelledBy="new-hold-title" onClose={onClose}>
      <h2 className="h2" id="new-hold-title">
        {t("company.holds.dialogTitle")}
      </h2>
      <p className="sub2">{t("company.holds.dialogHelp")}</p>
      <form
        className="co-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (ready) create.mutate();
        }}
      >
        <label className="co-label">
          <span className="lbl">{t("company.holds.name")}</span>
          <input
            className="field"
            value={name}
            maxLength={120}
            onChange={(event) => setName(event.target.value)}
            placeholder={t("company.holds.namePlaceholder")}
            autoFocus
          />
        </label>
        <div className="co-label">
          <span className="lbl">{t("company.holds.target")}</span>
          <span className="seg co-seg" role="radiogroup" aria-label={t("company.holds.target")}>
            {(["person", "folder"] as const).map((option) => (
              <button
                key={option}
                type="button"
                role="radio"
                aria-checked={kind === option}
                className={kind === option ? "on" : ""}
                onClick={() => {
                  setKind(option);
                  setTarget(null);
                  setText("");
                }}
              >
                {option === "person" ? <UserIcon size={14} /> : <FolderIcon size={14} />}
                {t(option === "person" ? "company.holds.targetPerson" : "company.holds.targetFolder")}
              </button>
            ))}
          </span>
          {target ? (
            <Picked target={target} onClear={() => setTarget(null)} />
          ) : (
            <>
              <input
                className="field"
                value={text}
                onChange={(event) => setText(event.target.value)}
                placeholder={t(kind === "person" ? "company.holds.findPerson" : "company.holds.findFolder")}
                aria-label={t(kind === "person" ? "company.holds.findPerson" : "company.holds.findFolder")}
              />
              <TargetResults
                kind={kind}
                query={query}
                onPick={(next) => {
                  setTarget(next);
                  setText("");
                }}
              />
            </>
          )}
        </div>
        {target ? (
          <div className="co-hold-preview" role="status">
            <LockKeyIcon size={17} />
            {preview.data ? (
              <span>
                {t(target.kind === "person" ? "company.holds.previewPerson" : "company.holds.previewFolder", {
                  items: number(preview.data.items),
                  name: targetName,
                  trash: plural("company.holds.trashCount", preview.data.inTrash, {
                    count: number(preview.data.inTrash),
                  }),
                })}
              </span>
            ) : preview.isError ? (
              <span>{t("prefs.saveFailed")}</span>
            ) : (
              <span className="faint">{t("company.holds.counting")}</span>
            )}
          </div>
        ) : null}
        <label className="co-label">
          <span className="lbl">
            {t("company.holds.note")} <span className="faint">{t("company.holds.optional")}</span>
          </span>
          <input className="field" value={note} maxLength={2000} onChange={(event) => setNote(event.target.value)} />
        </label>
        {create.isError ? (
          <div className="help err" role="alert">
            <WarningCircleIcon size={14} />
            {t("company.holds.createFailed")}
          </div>
        ) : null}
        <div className="dialog-actions">
          <span className="faint co-small co-icon-text">
            <ListMagnifyingGlassIcon size={14} />
            {t("company.holds.audit")}
          </span>
          <span className="sp" />
          <button type="button" className="btn" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="submit" className="btn p" disabled={!ready}>
            {create.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
            {preview.data
              ? plural("company.holds.create", preview.data.items, { count: number(preview.data.items) })
              : t("company.holds.createPending")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function ReleaseDialog({ hold, onClose }: { hold: DriveHold; onClose: () => void }) {
  const { t, plural, number } = useI18n();
  const client = useQueryClient();
  const release = useMutation({
    mutationFn: () => driveAdminApi.releaseHold(hold.id),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: driveAdminKeys.holds });
      onClose();
    },
  });
  return (
    <Dialog labelledBy="release-hold-title" onClose={onClose}>
      <h2 className="h2" id="release-hold-title">
        {t("company.holds.releaseTitle", { name: hold.name })}
      </h2>
      <p className="sub2">{plural("company.holds.releaseHelp", hold.items, { count: number(hold.items) })}</p>
      <ul className="co-release-list">
        <li>{t("company.holds.releaseOwners")}</li>
        <li>{t("company.holds.releaseTrash")}</li>
        <li>{t("company.holds.releaseOthers")}</li>
      </ul>
      {release.isError ? (
        <div className="help err" role="alert">
          <WarningCircleIcon size={14} />
          {t("company.holds.releaseFailed")}
        </div>
      ) : null}
      <div className="dialog-actions">
        <span className="faint co-small co-icon-text">
          <ListMagnifyingGlassIcon size={14} />
          {t("company.holds.audit")}
        </span>
        <span className="sp" />
        <button type="button" className="btn" onClick={onClose}>
          {t("common.cancel")}
        </button>
        <button
          type="button"
          className="btn co-danger-solid"
          disabled={release.isPending}
          onClick={() => release.mutate()}
        >
          {release.isPending ? <CircleNotchIcon size={14} className="spin" /> : null}
          {t("company.holds.releaseConfirm")}
        </button>
      </div>
    </Dialog>
  );
}

function HoldsTable({ onNew, onRelease }: { onNew: () => void; onRelease: (hold: DriveHold) => void }) {
  const { t } = useI18n();
  const holds = useDriveHolds();
  if (holds.isLoading)
    return (
      <div className="card co-table" role="status">
        <span className="sr-only">{t("common.loading")}</span>
        {["58%", "46%", "64%"].map((width, row) => (
          <div key={row} className="co-row holds-grid" aria-hidden="true">
            <span className="skeleton" style={{ width }} />
            <span className="skeleton" style={{ width: "70%" }} />
            <span className="skeleton" style={{ width: 40 }} />
            <span className="skeleton" style={{ width: 48 }} />
            <span className="skeleton" style={{ width: 70 }} />
            <span />
          </div>
        ))}
      </div>
    );
  if (holds.error || !holds.data) return <DriveAdminError error={holds.error} onRetry={() => void holds.refetch()} />;
  if (holds.data.length === 0)
    return (
      <EmptyState icon={<LockKeyIcon size={24} />} title={t("company.holds.emptyTitle")}>
        <p className="sub2">{t("company.holds.emptyHelp")}</p>
        <button className="btn sm" onClick={onNew}>
          <PlusIcon size={14} />
          {t("company.holds.new")}
        </button>
      </EmptyState>
    );
  return (
    <div className="card co-table" role="table">
      <div className="co-row co-head holds-grid" role="row">
        <span role="columnheader">{t("company.holds.colHold")}</span>
        <span role="columnheader">{t("company.holds.colCovers")}</span>
        <span role="columnheader">{t("company.holds.colItems")}</span>
        <span role="columnheader">{t("company.holds.colSince")}</span>
        <span role="columnheader">{t("company.holds.colBy")}</span>
        <span role="columnheader" />
      </div>
      {holds.data.map((hold) => (
        <HoldRow key={hold.id} hold={hold} onRelease={() => onRelease(hold)} />
      ))}
    </div>
  );
}

export function DriveHoldsScreen() {
  const { t } = useI18n();
  const [creating, setCreating] = useState(false);
  const [releasing, setReleasing] = useState<DriveHold | null>(null);
  const holds = useDriveHolds();
  return (
    <SettingsPage
      width="wide"
      title={t("company.holds.title")}
      help={
        <>
          <p>
            <strong>{t("company.holds.rule")}</strong>
            {t("company.holds.ruleHelp")}
          </p>
          <p>{t("company.holds.foot")}</p>
        </>
      }
      actions={
        driveNotConnected(holds.error) ? null : (
          <button className="btn p sm" onClick={() => setCreating(true)}>
            <PlusIcon size={14} />
            {t("company.holds.new")}
          </button>
        )
      }
    >
      <div className="co-page">
        <HoldsTable onNew={() => setCreating(true)} onRelease={setReleasing} />
      </div>
      {creating ? <NewHoldDialog onClose={() => setCreating(false)} /> : null}
      {releasing ? <ReleaseDialog hold={releasing} onClose={() => setReleasing(null)} /> : null}
    </SettingsPage>
  );
}
