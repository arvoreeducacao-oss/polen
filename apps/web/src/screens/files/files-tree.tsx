import {
  BuildingsIcon,
  ClockCounterClockwiseIcon,
  FolderOpenIcon,
  FolderSimpleIcon,
  FolderSimpleUserIcon,
  MagnifyingGlassIcon,
  PlusIcon,
  TrashIcon,
  UsersIcon,
} from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import type { DriveItem } from "@polen/shared";
import { useFieldDraft } from "../../lib/field-draft.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { useDriveList, useDriveStatus, useDriveTeamFolders, useDriveTrash } from "../drive/api.ts";
import { useNewFolder } from "../drive/drive-screens.tsx";
import { driveIsShown, placePath, savePlace, type TreePlace } from "./places.ts";

function isFolder(place: TreePlace, folderId: string): boolean {
  return typeof place === "object" && place.folderId === folderId;
}

function TreeRow({
  to,
  on,
  sub,
  icon,
  label,
  count,
  onClick,
}: {
  to: string;
  on: boolean;
  sub?: boolean;
  icon: ReactNode;
  label: string;
  count?: number;
  onClick?: () => void;
}) {
  const classes = ["files-tree-row"];
  if (on) classes.push("on");
  if (sub) classes.push("sub");
  return (
    <Link to={to} className={classes.join(" ")} aria-current={on ? "page" : undefined} title={label} onClick={onClick}>
      <span className="files-tree-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="files-tree-label">{label}</span>
      {count !== undefined && count > 0 ? <span className="files-tree-count num">{count}</span> : null}
    </Link>
  );
}

function TreeSearch({ place }: { place: TreePlace }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const searchable = place === "search" || place === "mine";
  const field = useFieldDraft(searchable ? (params.get("q") ?? "") : "");
  const label = t("files.tree.search");
  const change = (next: string) => {
    field.type(next);
    if (!searchable && !next.trim()) return;
    void navigate(next ? `/files?q=${encodeURIComponent(next)}` : "/files", { replace: searchable });
  };
  return (
    <label className="files-tree-search">
      <MagnifyingGlassIcon size={17} weight="bold" aria-hidden="true" />
      <input
        type="search"
        value={field.text}
        maxLength={200}
        placeholder={label}
        aria-label={label}
        onChange={(event) => change(event.target.value)}
        onBlur={field.settle}
      />
    </label>
  );
}

function personalFolders(items: DriveItem[] | undefined): DriveItem[] {
  return (items ?? []).filter((item) => item.kind === "folder" && !item.teamFolder);
}

export function FilesTree({ place }: { place: TreePlace }) {
  const { t } = useI18n();
  const status = useDriveStatus();
  const ready = status.data?.state === "ready";
  const shown = driveIsShown(status.data?.state);
  const root = useDriveList(null, ready);
  const team = useDriveTeamFolders(ready);
  const trash = useDriveTrash(ready);
  const newFolder = useNewFolder(null);
  const folders = personalFolders(root.data);
  const teamFolders = team.data?.items ?? [];

  return (
    <nav className="files-tree" aria-label={t("files.tree.label")}>
      <div className="files-tree-head">
        <span>{t("files.title")}</span>
        <span className="sp" />
        {ready ? (
          <button type="button" className="ib sm" aria-label={t("drive.newFolder")} onClick={newFolder.start}>
            <PlusIcon size={18} weight="bold" />
          </button>
        ) : null}
      </div>
      <TreeSearch place={place} />
      {shown ? (
        <TreeRow
          to={placePath("recent")}
          on={place === "recent"}
          icon={<ClockCounterClockwiseIcon size={18} weight="bold" />}
          label={t("drive.recent.title")}
          onClick={() => savePlace("recent")}
        />
      ) : null}
      <TreeRow
        to={placePath("all")}
        on={place === "mine"}
        icon={<FolderOpenIcon size={18} weight="fill" className="files-tree-mine" />}
        label={t("files.place.mine")}
        onClick={() => savePlace("all")}
      />
      {folders.map((folder) => (
        <TreeRow
          key={folder.id}
          to={`/drive/f/${folder.id}`}
          on={isFolder(place, folder.id)}
          sub
          icon={<FolderSimpleIcon size={18} weight="bold" />}
          label={folder.title}
          count={folder.childCount}
        />
      ))}
      {shown ? (
        <TreeRow
          to={placePath("shared")}
          on={place === "shared"}
          icon={<UsersIcon size={18} weight="bold" />}
          label={t("files.tree.shared")}
          onClick={() => savePlace("shared")}
        />
      ) : null}
      {teamFolders.length > 0 ? (
        <>
          <div className="files-tree-row static">
            <span className="files-tree-icon" aria-hidden="true">
              <BuildingsIcon size={18} weight="bold" />
            </span>
            <span className="files-tree-label">{t("files.tree.company")}</span>
          </div>
          {teamFolders.map((folder) => (
            <TreeRow
              key={folder.id}
              to={`/drive/f/${folder.id}`}
              on={isFolder(place, folder.id)}
              sub
              icon={<FolderSimpleUserIcon size={18} weight="bold" />}
              label={folder.teamName ? `${folder.title} · ${folder.teamName}` : folder.title}
            />
          ))}
        </>
      ) : null}
      {ready ? (
        <>
          <div className="files-tree-sep" />
          <TreeRow
            to="/drive/trash"
            on={place === "trash"}
            icon={<TrashIcon size={18} weight="bold" />}
            label={t("drive.trash.title")}
            count={trash.data?.items.length}
          />
        </>
      ) : null}
      {newFolder.dialog}
    </nav>
  );
}
