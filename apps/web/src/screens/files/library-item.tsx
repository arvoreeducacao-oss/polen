import {
  AppWindowIcon,
  CodeIcon,
  DotsThreeIcon,
  DownloadSimpleIcon,
  EyeIcon,
  FileIcon,
  FilePdfIcon,
  FileTextIcon,
  FilmStripIcon,
  FolderSimpleDashedIcon,
  FrameCornersIcon,
  HardDrivesIcon,
  PenNibIcon,
  PresentationChartIcon,
  TableIcon,
  TrashIcon,
  XIcon,
} from "@phosphor-icons/react";
import { ChatIcon, PictureIcon } from "../../components/icons.tsx";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState, type AriaRole, type ReactNode } from "react";
import { Link } from "react-router";
import type { MessageKey } from "@polen/shared/i18n";
import { useDismiss, usePresence } from "../../components/presence.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { artifactApi, artifactKeys } from "../work/artifacts/api.ts";
import { videoDownloads } from "../work/editable/video/downloads.ts";
import { usePopover } from "../work/shared/hooks.ts";
import { useDriveItem, useDriveLink, useDriveStatus } from "../drive/api.ts";
import { DriveSaveDialog, type SaveTarget } from "../drive/save-dialog.tsx";
import type { LibraryCategory, LibraryItem } from "./library.ts";
import { ArtifactThumb, hasArtifactThumb } from "./artifact-thumb.tsx";
import { MoveToProjectDialog } from "./move-dialog.tsx";
import { driveHomePath } from "./places.ts";
import { Floating } from "../../components/floating.tsx";

export const categoryFilterLabel: Record<Exclude<LibraryCategory, "other">, MessageKey> = {
  document: "files.kind.document",
  app: "files.kind.app",
  image: "files.kind.image",
  spreadsheet: "files.kind.spreadsheet",
  code: "files.kind.code",
  pdf: "files.kind.pdf",
  presentation: "files.kind.presentation",
  board: "files.kind.board",
  design: "files.kind.design",
  video: "files.kind.video",
};

export const categoryTypeLabel: Record<LibraryCategory, MessageKey> = {
  document: "files.type.document",
  app: "files.type.app",
  image: "files.type.image",
  spreadsheet: "files.type.spreadsheet",
  code: "files.type.code",
  pdf: "files.type.pdf",
  presentation: "files.type.presentation",
  board: "files.type.board",
  design: "files.type.design",
  video: "files.type.video",
  other: "files.type.other",
};

export function CategoryIcon({ category, size }: { category: LibraryCategory; size: number }): ReactNode {
  if (category === "document") return <FileTextIcon size={size} />;
  if (category === "app") return <AppWindowIcon size={size} />;
  if (category === "image") return <PictureIcon size={size} />;
  if (category === "spreadsheet") return <TableIcon size={size} />;
  if (category === "code") return <CodeIcon size={size} />;
  if (category === "pdf") return <FilePdfIcon size={size} />;
  if (category === "presentation") return <PresentationChartIcon size={size} />;
  if (category === "board") return <PenNibIcon size={size} />;
  if (category === "design") return <FrameCornersIcon size={size} />;
  if (category === "video") return <FilmStripIcon size={size} />;
  return <FileIcon size={size} />;
}

function pageHref(item: LibraryItem): string {
  return `/files/${item.id}`;
}

export function downloadHref(item: LibraryItem): string {
  return item.type === "file" ? `/api/files/${item.id}` : artifactApi.downloadUrl(item.id, item.artifact.latestVersion);
}

export function DownloadLink({
  item,
  onClick,
  children,
  ...rest
}: {
  item: LibraryItem;
  className: string;
  role?: AriaRole;
  "aria-label"?: string;
  onClick?: () => void;
  children: ReactNode;
}) {
  if (item.type === "artifact" && item.artifact.kind === "video") {
    return (
      <Link
        {...rest}
        to={pageHref(item)}
        onClick={() => {
          onClick?.();
          videoDownloads.whenShown(item.id, "mp4");
        }}
      >
        {children}
      </Link>
    );
  }
  return (
    <a {...rest} href={downloadHref(item)} download onClick={onClick}>
      {children}
    </a>
  );
}

export function imageSource(item: LibraryItem): string | null {
  if (item.type === "file") return item.file.kind === "image" ? `/api/files/${item.id}` : null;
  if (item.artifact.kind === "image" || item.artifact.kind === "svg") {
    return artifactApi.downloadUrl(item.id, item.artifact.latestVersion);
  }
  return null;
}

function PlaceholderThumb({ item }: { item: LibraryItem }) {
  if (item.category === "document") {
    return (
      <div className="lib-thumb doc" aria-hidden="true">
        <b>{item.title}</b>
        <i style={{ width: "90%" }} />
        <i style={{ width: "78%" }} />
        <i style={{ width: "86%" }} />
        <i style={{ width: "58%" }} />
      </div>
    );
  }
  if (item.category === "app") {
    return (
      <div className="lib-thumb app" aria-hidden="true">
        <div className="lib-window">
          <span className="lib-window-bar" />
          <b>{item.title}</b>
          <span className="lib-window-line" />
          <span className="lib-window-cta" />
        </div>
      </div>
    );
  }
  if (item.category === "code") {
    return (
      <div className="lib-thumb code" aria-hidden="true">
        <i style={{ width: "46%" }} />
        <i style={{ width: "72%", marginLeft: 14 }} />
        <i style={{ width: "58%", marginLeft: 14 }} />
        <i style={{ width: "34%" }} />
      </div>
    );
  }
  if (item.category === "spreadsheet") {
    return (
      <div className="lib-thumb sheet" aria-hidden="true">
        {Array.from({ length: 12 }, (_, index) => (
          <span key={index} className={index < 4 ? "head" : undefined} />
        ))}
      </div>
    );
  }
  return (
    <div className="lib-thumb plain" aria-hidden="true">
      <CategoryIcon category={item.category} size={30} />
    </div>
  );
}

export function LibraryThumb({ item }: { item: LibraryItem }) {
  const source = imageSource(item);
  if (source) {
    return (
      <div className="lib-thumb image">
        <img src={source} alt="" loading="lazy" />
      </div>
    );
  }
  const placeholder = <PlaceholderThumb item={item} />;
  if (item.type === "artifact" && hasArtifactThumb(item.artifact.kind)) {
    return <ArtifactThumb artifact={item.artifact} placeholder={placeholder} />;
  }
  return placeholder;
}

function DeleteDialog({ item, onClose }: { item: LibraryItem; onClose: () => void }) {
  const { t } = useI18n();
  const client = useQueryClient();
  const [open, setOpen] = useState(true);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const presence = usePresence(open);
  const panel = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const close = () => setOpen(false);
  useDismiss(open, panel, close);

  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    cancel.current?.focus();
    return () => opener?.focus();
  }, [open]);

  useEffect(() => {
    if (!presence.mounted) onClose();
  }, [presence.mounted, onClose]);

  const remove = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await artifactApi.remove(item.id);
      void client.invalidateQueries({ queryKey: artifactKeys.all });
      close();
    } catch {
      setFailed(true);
      setBusy(false);
    }
  };

  if (!presence.mounted) return null;
  return (
    <div className="dialog-scrim" data-state={presence.state}>
      <div
        ref={panel}
        className="dialog lib-dialog"
        data-state={presence.state}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={`${titleId}-body`}
      >
        <div className="row">
          <h2 className="h2" id={titleId}>
            {t("files.deleteTitle", { title: item.title })}
          </h2>
          <span className="sp" />
          <button type="button" className="ib" aria-label={t("common.close")} onClick={close}>
            <XIcon size={16} />
          </button>
        </div>
        <p className="sub2" id={`${titleId}-body`} style={{ marginTop: 6 }}>
          {t("files.deleteBody")}
        </p>
        {failed ? (
          <p className="help err" role="alert">
            {t("files.deleteFailed")}
          </p>
        ) : null}
        <div className="dialog-actions">
          <span className="sp" />
          <button ref={cancel} type="button" className="btn g" onClick={close}>
            {t("common.cancel")}
          </button>
          <button type="button" className="btn danger" disabled={busy} onClick={() => void remove()}>
            <TrashIcon size={15} />
            {t("files.delete")}
          </button>
        </div>
      </div>
    </div>
  );
}

export function driveTarget(item: LibraryItem): SaveTarget {
  return { kind: item.type === "artifact" ? "artifact" : "file", id: item.id, title: item.title };
}

function OpenInDriveRow({ item, onDone }: { item: LibraryItem; onDone: () => void }) {
  const { t } = useI18n();
  const target = driveTarget(item);
  const link = useDriveLink(target.kind, target.id);
  const saved = useDriveItem(link.data?.itemId);
  const parentId = saved.data?.parentId;
  return (
    <Link className="menu-row" role="menuitem" to={parentId ? `/drive/f/${parentId}` : driveHomePath} onClick={onDone}>
      <HardDrivesIcon size={15} className="menu-icon" />
      {t("files.openInDrive")}
    </Link>
  );
}

export function LibraryItemMenu({ item, inDrive }: { item: LibraryItem; inDrive: boolean }) {
  const { t } = useI18n();
  const { open, setOpen, ref } = usePopover<HTMLDivElement>();
  const [deleting, setDeleting] = useState(false);
  const [saving, setSaving] = useState({ open: false, session: 0 });
  const [moving, setMoving] = useState({ open: false, session: 0 });
  const drive = useDriveStatus();
  const driveReady = drive.data?.state === "ready";
  const close = () => setOpen(false);
  return (
    <div className="pop-anchor lib-menu" ref={ref}>
      <button
        className="ib lib-menu-button"
        aria-label={t("files.more", { title: item.title })}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <DotsThreeIcon size={18} />
      </button>
      {open ? (
        <Floating
          anchor={ref}
          side="bottom"
          align="end"
          className="pop artifact-menu"
          role="menu"
          style={{ width: 210, padding: 6 }}
        >
          <Link className="menu-row" role="menuitem" to={pageHref(item)} onClick={close}>
            <EyeIcon size={15} className="menu-icon" />
            {t("files.open")}
          </Link>
          {item.chat ? (
            <Link className="menu-row" role="menuitem" to={`/c/${item.chat.id}`} onClick={close}>
              <ChatIcon size={15} className="menu-icon" />
              {t("files.openChat")}
            </Link>
          ) : null}
          <div className="divider" style={{ margin: "4px 0" }} />
          {driveReady ? (
            <>
              {inDrive ? (
                <OpenInDriveRow item={item} onDone={close} />
              ) : (
                <button
                  className="menu-row"
                  role="menuitem"
                  onClick={() => {
                    close();
                    setSaving((current) => ({ open: true, session: current.session + 1 }));
                  }}
                >
                  <HardDrivesIcon size={15} className="menu-icon accent" />
                  {t("files.saveToDrive")}
                </button>
              )}
            </>
          ) : null}
          <button
            className="menu-row"
            role="menuitem"
            onClick={() => {
              close();
              setMoving((current) => ({ open: true, session: current.session + 1 }));
            }}
          >
            <FolderSimpleDashedIcon size={15} className="menu-icon" />
            {t("files.moveTo")}
          </button>
          <DownloadLink item={item} className="menu-row" role="menuitem" onClick={close}>
            <DownloadSimpleIcon size={15} className="menu-icon" />
            {t("files.download")}
          </DownloadLink>
          {item.type === "artifact" ? (
            <>
              <div className="divider" style={{ margin: "4px 0" }} />
              <button
                className="menu-row danger"
                role="menuitem"
                onClick={() => {
                  close();
                  setDeleting(true);
                }}
              >
                <TrashIcon size={15} className="menu-icon" />
                {t("files.delete")}
              </button>
            </>
          ) : null}
        </Floating>
      ) : null}
      {deleting ? <DeleteDialog item={item} onClose={() => setDeleting(false)} /> : null}
      {moving.session > 0 ? (
        <MoveToProjectDialog
          key={moving.session}
          item={item}
          open={moving.open}
          onClose={() => setMoving((current) => ({ ...current, open: false }))}
        />
      ) : null}
      {saving.session > 0 ? (
        <DriveSaveDialog
          key={saving.session}
          open={saving.open}
          target={driveTarget(item)}
          onClose={() => setSaving((current) => ({ ...current, open: false }))}
        />
      ) : null}
    </div>
  );
}
