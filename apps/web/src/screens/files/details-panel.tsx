import { BuildingsIcon, DownloadSimpleIcon, UserIcon, UserPlusIcon, XIcon } from "@phosphor-icons/react";
import { ChatIcon } from "../../components/icons.tsx";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { canDo } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { useDriveStatus } from "../drive/api.ts";
import { DriveShareDialog } from "../drive/share-dialog.tsx";
import { EntryIcon, EntryThumb, entryTypeLabel } from "./entry-view.tsx";
import { DownloadLink } from "./library-item.tsx";
import { readersOf, type FileEntry } from "./my-files.ts";
import { useMyPicture } from "../../components/company-person-avatar.tsx";
import { PersonAvatar } from "../../components/person-avatar.tsx";

function versionOf(entry: FileEntry): number | null {
  if (entry.drive && entry.drive.currentVersion > 0) return entry.drive.currentVersion;
  if (entry.local?.type === "artifact") return entry.local.artifact.latestVersion;
  return null;
}

export function DetailsPanel({ entry, onClose }: { entry: FileEntry; onClose: () => void }) {
  const { t, plural, relativeTime } = useI18n();
  const [sharing, setSharing] = useState({ open: false, session: 0 });
  const readers = readersOf(entry.drive);
  const canShare = entry.drive ? canDo(entry.drive.access, "share", entry.drive.kind) : false;
  const version = versionOf(entry);
  const company = readers?.company === true;
  const hidden = readers && !company ? readers.count - readers.people.length : 0;
  const status = useDriveStatus();
  const me = status.data?.state === "ready" ? status.data.person : null;
  const myPicture = useMyPicture();

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <aside className="files-details" aria-label={t("files.details.label", { title: entry.title })}>
      <div className="files-details-head">
        <EntryIcon category={entry.category} size={14} />
        <h2 className="files-details-title" title={entry.title}>
          {entry.title}
        </h2>
        <button className="ib" aria-label={t("common.close")} onClick={onClose}>
          <XIcon size={16} />
        </button>
      </div>
      <div className="lib-thumb-wrap files-details-preview">
        <EntryThumb entry={entry} />
      </div>
      <div className="files-details-actions">
        <Link className="btn sm p" to={entry.href}>
          {t("work.artifact.open")}
        </Link>
        {canShare ? (
          <button
            className="btn sm"
            onClick={() => setSharing((current) => ({ open: true, session: current.session + 1 }))}
          >
            <UserPlusIcon size={14} />
            {t("drive.share.button")}
          </button>
        ) : null}
        {entry.local ? (
          <DownloadLink item={entry.local} className="btn sm" aria-label={t("files.download")}>
            <DownloadSimpleIcon size={14} />
          </DownloadLink>
        ) : null}
      </div>
      {entry.drive ? (
        <section className="files-details-block" aria-label={t("files.column.readers")}>
          <div className="files-details-block-head">
            <span>{t("files.column.readers")}</span>
            {canShare ? (
              <button
                className="files-details-link"
                onClick={() => setSharing((current) => ({ open: true, session: current.session + 1 }))}
              >
                {t("files.details.manage")}
              </button>
            ) : null}
          </div>
          {entry.drive.access.owner ? (
            <div className="files-details-person">
              {me ? (
                <PersonAvatar seed={me.id} name={me.name ?? me.email} picture={myPicture} className="files-avatar" />
              ) : (
                <span className="files-avatar" aria-hidden="true">
                  <UserIcon size={11} />
                </span>
              )}
              <span>{t("drive.owner.you")}</span>
              <span className="files-details-role">{t("drive.access.owner")}</span>
            </div>
          ) : null}
          {company ? (
            <div className="files-details-person">
              <span className="files-avatar" aria-hidden="true">
                <BuildingsIcon size={11} />
              </span>
              <span>{t("files.readers.company")}</span>
            </div>
          ) : null}
          {(company ? [] : (readers?.people ?? [])).map((person) => (
            <div key={person.id} className="files-details-person">
              <PersonAvatar seed={person.id} name={person.name} picture={person.picture} className="files-avatar" />
              <span>{person.name}</span>
            </div>
          ))}
          {hidden > 0 ? <p className="files-details-more">{plural("files.details.morePeople", hidden)}</p> : null}
        </section>
      ) : null}
      <section className="files-details-block" aria-label={t("files.page.details")}>
        <div className="files-details-block-head">
          <span>{t("files.page.details")}</span>
        </div>
        <dl className="files-details-facts">
          <dt>{t("files.page.madeIn")}</dt>
          <dd>
            {entry.chat ? (
              <Link to={`/c/${entry.chat.id}`} className="files-from">
                <ChatIcon size={14} aria-hidden="true" />
                <span>{entry.chat.title || t("chat.untitled")}</span>
              </Link>
            ) : (
              <span className="muted">{t(entry.origin === "uploaded" ? "files.from.uploaded" : "files.noChat")}</span>
            )}
          </dd>
          {version !== null ? (
            <>
              <dt>{t("files.page.versions")}</dt>
              <dd className="num">{t("work.artifact.versionShort", { version })}</dd>
            </>
          ) : null}
          <dt>{t("files.page.kind")}</dt>
          <dd>{t(entryTypeLabel(entry.category))}</dd>
          <dt>{t("files.column.modified")}</dt>
          <dd className="num">{relativeTime(entry.updatedAt)}</dd>
        </dl>
      </section>
      {entry.drive && sharing.session > 0 ? (
        <DriveShareDialog
          key={sharing.session}
          open={sharing.open}
          item={entry.drive}
          onClose={() => setSharing((current) => ({ ...current, open: false }))}
        />
      ) : null}
    </aside>
  );
}
