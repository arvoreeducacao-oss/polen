import { CaretRightIcon } from "@phosphor-icons/react";
import { FolderIcon, LockSimpleIcon, UserPlusIcon } from "../../components/icons.tsx";
import { useState } from "react";
import { Link, useLocation } from "react-router";
import { canDo, type DriveItem } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { driveHomePath } from "../files/places.ts";
import { useDriveItem, useScreensFocus } from "./api.ts";
import { PolenMenuButton, ScreensSkeletonBody } from "./screens-chrome.tsx";
import { DriveShareDialog } from "./share-dialog.tsx";
import { StatusControl } from "./status.tsx";

export const screensViewerPage = "/screens-viewer/";

function servesClassicViewer(frame: HTMLIFrameElement): boolean {
  const page = frame.contentDocument;
  return Boolean(page?.querySelector('script[src*="app.js"]')) && !page?.querySelector('script[src*="/_beta/"]');
}

function chooseNewViewer(): void {
  document.cookie = `screenbook_viewer=beta; path=/; max-age=31536000; samesite=lax${location.protocol === "https:" ? "; secure" : ""}`;
}

const ProposalKey = /^[a-z0-9][a-z0-9-]{0,119}$/;
const ScreenHash = /^#[a-z0-9][a-z0-9-]{0,119}\/v\d{1,6}$/;

export function screensViewerUrl(itemId: string, search: string, hash: string, proposal: string | null): string {
  const query = new URLSearchParams({ file: itemId });
  const asked = new URLSearchParams(search).get("proposal");
  const focus = asked && ProposalKey.test(asked) ? asked : proposal;
  if (focus) query.set("proposal", focus);
  return `${screensViewerPage}?${query.toString()}${ScreenHash.test(hash) ? hash : ""}`;
}

export function ScreensItemView({ item }: { item: DriveItem }) {
  const { t } = useI18n();
  const location = useLocation();
  const parent = useDriveItem(item.parentId ?? undefined);
  const focus = useScreensFocus(item.id);
  const [share, setShare] = useState({ open: false, session: 0 });
  const [classic, setClassic] = useState(false);
  const [frameLoaded, setFrameLoaded] = useState(false);
  const [viewerSession, setViewerSession] = useState(0);
  const back =
    item.parentId && !parent.error
      ? {
          to: `/drive/${parent.data?.kind === "screens" ? "i" : "f"}/${item.parentId}`,
          label: parent.data?.title ?? "…",
        }
      : { to: driveHomePath, label: t("drive.title") };
  const designsFolder = parent.data?.kind === "screens" ? parent.data.parentId : item.parentId;
  const ready = !focus.isLoading;
  const parentPending = Boolean(item.parentId) && parent.isLoading;
  return (
    <>
      <div className="top b drive-item-top screens-top">
        <PolenMenuButton />
        <nav className="drive-crumbs" aria-label={t("drive.item.where")}>
          {parentPending ? (
            <span className="skeleton screens-crumb-skeleton" aria-hidden="true" />
          ) : (
            <Link to={back.to} className="drive-crumb">
              {back.label}
            </Link>
          )}
          <CaretRightIcon size={12} className="faint" aria-hidden="true" />
          <h1 className="drive-item-title" title={item.title}>
            {item.title}
          </h1>
        </nav>
        {item.readOnly ? (
          <span className="tag screens-read-only-tag">
            <LockSimpleIcon size={12} aria-hidden="true" />
            {t("drive.screens.readOnly.tag")}
          </span>
        ) : null}
        <StatusControl item={item} />
        <span className="sp" />
        {classic ? (
          <button
            type="button"
            className="btn sm g"
            onClick={() => {
              chooseNewViewer();
              setClassic(false);
              setFrameLoaded(false);
              setViewerSession((current) => current + 1);
            }}
          >
            {t("drive.screens.newViewer")}
          </button>
        ) : null}
        {canDo(item.access, "share", item.kind) ? (
          <button
            type="button"
            className="btn sm"
            aria-label={t("drive.share.button")}
            title={t("drive.share.button")}
            onClick={() => setShare((current) => ({ open: true, session: current.session + 1 }))}
          >
            <UserPlusIcon size={15} />
            <span className="top-label">{t("drive.share.button")}</span>
          </button>
        ) : null}
      </div>
      {item.readOnly ? (
        <div className="notice screens-read-only-notice" role="note">
          <LockSimpleIcon size={17} aria-hidden="true" />
          <span>{t("drive.screens.readOnly.notice")}</span>
          {designsFolder ? (
            <Link className="btn sm" to={`/drive/f/${encodeURIComponent(designsFolder)}`}>
              <FolderIcon size={15} aria-hidden="true" />
              {t("drive.screens.readOnly.openFolder")}
            </Link>
          ) : null}
        </div>
      ) : null}
      <div className="drive-item drive-screens">
        {ready ? (
          <iframe
            key={viewerSession}
            className="drive-screens-frame"
            onLoad={(event) => {
              setClassic(servesClassicViewer(event.currentTarget));
              setFrameLoaded(true);
            }}
            title={t("drive.screens.frame", { title: item.title })}
            src={screensViewerUrl(item.id, location.search, location.hash, focus.data?.proposal ?? null)}
          />
        ) : null}
        {ready && frameLoaded ? null : (
          <div className="screens-skeleton-cover">
            <ScreensSkeletonBody />
          </div>
        )}
      </div>
      <DriveShareDialog
        key={share.session}
        open={share.open}
        item={item}
        onClose={() => setShare((current) => ({ ...current, open: false }))}
      />
    </>
  );
}
