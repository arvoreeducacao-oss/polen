import {
  ClockCounterClockwiseIcon,
  CodeIcon,
  CursorTextIcon,
  DownloadSimpleIcon,
  EyeIcon,
  FlagIcon,
  GifIcon,
  GitDiffIcon,
  InfoIcon,
  LinkIcon,
  ListDashesIcon,
  LockSimpleIcon,
  MagnifyingGlassIcon,
  PencilSimpleIcon,
  PushPinIcon,
  PushPinSlashIcon,
  SparkleIcon,
  TrashIcon,
  UsersIcon,
  type Icon,
} from "@phosphor-icons/react";
import { useMemo, type ReactNode } from "react";
import { canDo, drivePageContextTab, type VideoRenderFormat } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { canGiveFile, insideApp } from "../../lib/give-file.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { useDriveItem } from "../../screens/drive/api.ts";
import { itemRights } from "../../screens/drive/item-rights.ts";
import type { ItemParts } from "../../screens/drive/item-screen.tsx";
import { pageEntry, pageHasContext } from "../../screens/drive/page-view.tsx";
import { entryTypeLabel } from "../../screens/files/entry-view.tsx";
import { videoDownloads } from "../../screens/work/editable/video/downloads.ts";
import { useAppliedThemeName } from "../../screens/work/shared/hooks.ts";
import type { DriveActions } from "../drive/drive-actions.tsx";
import { FileTile } from "../drive/tiles.tsx";
import { GiveList, GiveRow } from "../file/give-list.tsx";
import { FolderIcon } from "../../components/icons.tsx";
import { OpenRow, SwitchRow } from "../rows.tsx";
import { useSheetPages } from "../sheet-pages.tsx";
import { Sheet } from "../sheet.tsx";
import { AboutPage } from "./about-page.tsx";
import { StatusMark } from "./item-by.tsx";
import { itemDownloads } from "./item-downloads.ts";
import { itemCategory } from "./item-shape.ts";
import { StatusPage } from "./status-page.tsx";
import { VersionsPage } from "./versions-page.tsx";

type MorePage = "all" | "status" | "versions" | "download" | "about";

const pageTitles: Record<Exclude<MorePage, "all">, MessageKey> = {
  status: "drive.status.label",
  versions: "drive.versions.tab",
  download: "drive.item.download",
  about: "drive.item.aboutFile",
};

const videoFormats: { format: VideoRenderFormat; icon: Icon; label: MessageKey }[] = [
  { format: "mp4", icon: DownloadSimpleIcon, label: "video.downloadAsMp4" },
  { format: "gif", icon: GifIcon, label: "video.downloadAsGif" },
];

const probe = new File(["#"], "file.txt", { type: "text/plain" });

export function ItemMore({
  parts,
  actions,
  onShare,
  onStep,
  onGone,
  onClose,
}: {
  parts: ItemParts;
  actions: DriveActions;
  onShare: () => void;
  onStep: DriveActions["start"];
  onGone: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const theme = useAppliedThemeName();
  const { item, shell, me, keptAt, manifest, room, versions, changes, code, page: trail, tabs, isVideo } = parts;
  const { page, open, lead } = useSheetPages<MorePage>("all");
  const parent = useDriveItem(shell.parentId ?? undefined).data;
  const rights = itemRights(shell);
  const kept = keptAt !== null;
  const category = itemCategory(shell, shell.id === item.id ? manifest : undefined);
  const downloads = useMemo(
    () => (canGiveFile(probe) ? itemDownloads({ item, manifest, room }, { theme, prints: !insideApp() }) : []),
    [item, manifest, room, theme],
  );
  const [only] = downloads;
  const pinned = actions.isPinned(shell.id);
  const shownNumber = trail ? pageEntry(trail.manifest, trail.selection)?.number : versions.shown;
  const contextTab = tabs && pageHasContext(tabs.manifest) && tabs.selection.tab !== drivePageContextTab ? tabs : null;

  const all = (close: () => void): ReactNode => {
    const act = (icon: Icon, label: string, run: () => void, danger = false) => (
      <OpenRow
        icon={icon}
        label={label}
        acts
        danger={danger}
        onOpen={() => {
          close();
          run();
        }}
      />
    );
    const about = <OpenRow icon={InfoIcon} label={t("drive.item.aboutFile")} onOpen={() => open("about")} />;
    if (kept) return <div className="ph-sheet-rows">{about}</div>;
    return (
      <>
        {shell.held ? (
          <p className="ph-item-held" role="note">
            <LockSimpleIcon size={20} weight="bold" aria-hidden="true" />
            <span>
              <strong>{t("drive.held.title")}</strong> {t("drive.held.body")}
            </span>
          </p>
        ) : null}
        <div className="ph-sheet-rows">
          {item.kind === "artifact" && canDo(item.access, "write", item.kind) && !parts.editing.busy
            ? act(PencilSimpleIcon, t("drive.edit.button"), parts.editing.start)
            : null}
          {parts.outline ? act(ListDashesIcon, t("work.document.outline"), parts.outline) : null}
          {parts.find ? act(MagnifyingGlassIcon, t("work.document.find.open"), parts.find) : null}
          {shell.status ? (
            <OpenRow
              icon={FlagIcon}
              label={t("drive.status.label")}
              value={<StatusMark status={shell.status} />}
              onOpen={() => open("status")}
            />
          ) : null}
          {item.currentVersion > 1 ? (
            <OpenRow
              icon={ClockCounterClockwiseIcon}
              label={t("drive.versions.tab")}
              value={<span className="num">{shownNumber}</span>}
              onOpen={() => open("versions")}
            />
          ) : null}
          {changes ? (
            <SwitchRow
              icon={GitDiffIcon}
              label={t("drive.item.showChanges")}
              on={changes.on}
              onChange={changes.onToggle}
            />
          ) : null}
          {code
            ? act(
                code.on ? EyeIcon : CodeIcon,
                t(code.on ? "phoneScreens.file.seePreview" : "phoneScreens.file.seeCode"),
                code.onToggle,
              )
            : null}
          {contextTab
            ? act(SparkleIcon, t("drive.page.context.open"), () =>
                contextTab.onSelect({ tab: drivePageContextTab, entry: null }),
              )
            : null}
          {rights.share ? <OpenRow icon={UsersIcon} label={t("drive.share.button")} onOpen={onShare} /> : null}
          {act(LinkIcon, t("drive.share.copyLink"), () => void actions.copyLink(shell))}
          {actions.canPin && rights.pin
            ? act(
                pinned ? PushPinSlashIcon : PushPinIcon,
                t(pinned ? "phoneScreens.drive.unpin" : "phoneScreens.drive.pin"),
                () => actions.pin({ itemId: shell.id, title: shell.title }, !pinned),
              )
            : null}
          {isVideo && !insideApp()
            ? videoFormats.map(({ format, icon: FormatIcon, label }) => (
                <OpenRow
                  key={format}
                  icon={FormatIcon}
                  label={t(label)}
                  acts
                  onOpen={() => {
                    close();
                    videoDownloads.whenShown(item.id, format);
                  }}
                />
              ))
            : null}
          {only && downloads.length === 1 ? <GiveRow choice={only} onDone={close} /> : null}
          {downloads.length > 1 ? (
            <OpenRow icon={DownloadSimpleIcon} label={t("drive.item.download")} onOpen={() => open("download")} />
          ) : null}
          {rights.move || shell.held ? (
            <OpenRow
              icon={FolderIcon}
              label={t("drive.moveTo.menu")}
              value={parent?.title ?? (shell.parentId === null ? t("files.place.mine") : null)}
              disabled={!rights.move}
              onOpen={() => onStep({ kind: "move", items: [shell] })}
            />
          ) : null}
          {rights.rename ? (
            <OpenRow
              icon={CursorTextIcon}
              label={t("drive.rename")}
              onOpen={() => onStep({ kind: "rename", item: shell })}
            />
          ) : null}
          {about}
          {rights.trash || shell.held ? (
            <OpenRow
              icon={TrashIcon}
              label={t("drive.trash.move")}
              acts
              danger={rights.trash}
              disabled={!rights.trash}
              onOpen={() => {
                close();
                void actions.trash([shell]).then((gone) => {
                  if (gone) onGone();
                });
              }}
            />
          ) : null}
        </div>
      </>
    );
  };

  return (
    <Sheet
      title={page === "all" ? shell.title : t(pageTitles[page])}
      sub={page === "all" ? t(entryTypeLabel(category)) : shell.title}
      lead={lead ?? <FileTile file={{ category, local: null }} />}
      onClose={onClose}
    >
      {(close) => {
        if (page === "status") return <StatusPage item={shell} me={me} />;
        if (page === "versions") return <VersionsPage parts={parts} onDone={close} />;
        if (page === "download") return <GiveList choices={downloads} onDone={close} />;
        if (page === "about") return <AboutPage item={shell} me={me} />;
        return all(close);
      }}
    </Sheet>
  );
}
