import {
  CaretDownIcon,
  CaretRightIcon,
  CheckIcon,
  FolderSimpleIcon,
  FolderSimpleUserIcon,
  FoldersIcon,
  MagnifyingGlassIcon,
  UserIcon,
  UsersIcon,
  UsersThreeIcon,
} from "@phosphor-icons/react";
import { useState } from "react";
import { canDo, type DriveItem } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { useDriveList, useDriveShared } from "./api.ts";
import { useTeamFoldersState } from "./team-folders.tsx";

export type FolderDestination = { id: string | null; title: string; folder: DriveItem | null };

type PickerScope = {
  chosen: FolderDestination | null;
  onChoose: (destination: FolderDestination) => void;
  current: string | null | undefined;
  hidden: string | null;
};

function TeamNote({ folder }: { folder: DriveItem }) {
  const { t, plural } = useI18n();
  if (!folder.teamFolder) return null;
  if (folder.readers?.company) return <span className="drive-pick-note">{t("files.readers.company")}</span>;
  if (!folder.teamName) return null;
  return (
    <span className="drive-pick-note">
      {plural("files.folder.team", folder.readers?.count ?? 0, { team: folder.teamName })}
    </span>
  );
}

function FolderBranch({ folder, depth, scope }: { folder: DriveItem; depth: number; scope: PickerScope }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const children = useDriveList(folder.id, open);
  const folders = (children.data ?? []).filter((item) => item.kind === "folder" && item.id !== scope.hidden);
  const selected = scope.chosen?.id === folder.id;
  const here = scope.current === folder.id;
  return (
    <li role="none">
      <div className={`drive-pick-row${selected ? " selected" : ""}`} style={{ paddingLeft: 8 + depth * 18 }}>
        <button
          type="button"
          className="ib drive-pick-toggle"
          aria-label={t(open ? "drive.save.collapse" : "drive.save.expand", { folder: folder.title })}
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? <CaretDownIcon size={13} /> : <CaretRightIcon size={13} />}
        </button>
        <button
          type="button"
          role="treeitem"
          aria-selected={selected}
          disabled={here}
          className="drive-pick-name"
          onClick={() => scope.onChoose({ id: folder.id, title: folder.title, folder })}
        >
          {folder.teamFolder ? (
            <FolderSimpleUserIcon size={16} weight="fill" className="drive-pick-folder team" />
          ) : (
            <FolderSimpleIcon size={16} weight="fill" className="drive-pick-folder" />
          )}
          <span className="drive-pick-title">{folder.title}</span>
          <TeamNote folder={folder} />
          {here ? <span className="drive-pick-here">{t("drive.pick.here")}</span> : null}
          {selected ? <CheckIcon size={15} className="drive-pick-check" /> : null}
        </button>
      </div>
      {open && folders.length > 0 ? (
        <ul role="group" className="drive-pick-list">
          {folders.map((child) => (
            <FolderBranch key={child.id} folder={child} depth={depth + 1} scope={scope} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

export function FolderPicker({
  chosen,
  onChoose,
  current,
  hidden = null,
}: {
  chosen: FolderDestination | null;
  onChoose: (destination: FolderDestination) => void;
  current?: string | null;
  hidden?: string | null;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const mine = useDriveList(null);
  const shared = useDriveShared();
  const team = useTeamFoldersState();
  const needle = query.trim().toLocaleLowerCase();
  const matches = (item: DriveItem) => item.id !== hidden && item.title.toLocaleLowerCase().includes(needle);
  const teamFolders = (team.folders.data?.items ?? []).filter(
    (item) => canDo(item.access, "write", item.kind) && matches(item),
  );
  const myFolders = (mine.data ?? []).filter((item) => item.kind === "folder" && matches(item));
  const sharedFolders = (shared.data ?? []).filter(
    (item) => item.kind === "folder" && !item.teamFolder && canDo(item.access, "write", item.kind) && matches(item),
  );
  const showRoot = needle.length === 0;
  const rootSelected = chosen?.id === null;
  const rootHere = current === null;
  const scope: PickerScope = { chosen, onChoose, current, hidden };
  const nothing = !showRoot && teamFolders.length + myFolders.length + sharedFolders.length === 0;
  return (
    <>
      <label className="field drive-pick-search">
        <MagnifyingGlassIcon size={15} className="muted" />
        <input
          type="search"
          value={query}
          maxLength={200}
          placeholder={t("drive.pick.search")}
          aria-label={t("drive.pick.search")}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      <ul role="tree" aria-label={t("drive.save.folder")} className="drive-pick">
        {teamFolders.length > 0 ? (
          <li role="none" className="drive-pick-heading">
            <UsersThreeIcon size={15} />
            {t("drive.team.title")}
          </li>
        ) : null}
        {teamFolders.map((folder) => (
          <FolderBranch key={folder.id} folder={folder} depth={0} scope={scope} />
        ))}
        {showRoot || myFolders.length > 0 ? (
          <li role="none" className="drive-pick-heading">
            <UserIcon size={15} />
            {t("drive.pick.mine")}
          </li>
        ) : null}
        {showRoot ? (
          <li role="none">
            <button
              type="button"
              role="treeitem"
              aria-selected={rootSelected}
              disabled={rootHere}
              className={`drive-pick-row drive-pick-name root${rootSelected ? " selected" : ""}`}
              onClick={() => onChoose({ id: null, title: t("files.title"), folder: null })}
            >
              <FoldersIcon size={16} />
              <span className="drive-pick-title">{t("drive.pick.root")}</span>
              <span className="drive-pick-note">{t("drive.save.onlyYou")}</span>
              {rootHere ? <span className="drive-pick-here">{t("drive.pick.here")}</span> : null}
              {rootSelected ? <CheckIcon size={15} className="drive-pick-check" /> : null}
            </button>
          </li>
        ) : null}
        {myFolders.map((folder) => (
          <FolderBranch key={folder.id} folder={folder} depth={0} scope={scope} />
        ))}
        {sharedFolders.length > 0 ? (
          <li role="none" className="drive-pick-heading">
            <UsersIcon size={15} />
            {t("drive.save.sharedWithMe")}
          </li>
        ) : null}
        {sharedFolders.map((folder) => (
          <FolderBranch key={folder.id} folder={folder} depth={0} scope={scope} />
        ))}
        {nothing ? (
          <li role="none" className="drive-pick-none sub2">
            {t("drive.pick.none", { query: query.trim() })}
          </li>
        ) : null}
      </ul>
    </>
  );
}
