import { FoldersIcon } from "../../components/icons.tsx";
import { useState, type ReactNode } from "react";
import { canDo, type DriveItem } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { ApiError } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { useDriveList, useDriveShared, useDriveTeamFolders } from "../../screens/drive/api.ts";
import type { FolderDestination } from "../../screens/drive/folder-picker.tsx";
import { folderLine } from "../../screens/files/folder-line.ts";
import { PageSearch } from "../page-parts.tsx";
import { Sheet } from "../sheet.tsx";
import { PhoneListSkeleton } from "../states.tsx";
import { feel } from "../touch.ts";
import { FolderTile, PickMark } from "./tiles.tsx";

type Choosing = {
  chosen: FolderDestination | null;
  opened: ReadonlySet<string>;
  here: string | null | undefined;
  hidden: ReadonlySet<string>;
  choose: (destination: FolderDestination) => void;
};

function PlaceRow({
  tile,
  name,
  line,
  depth = 0,
  chosen,
  disabled,
  onPick,
}: {
  tile: ReactNode;
  name: string;
  line: string | null;
  depth?: number;
  chosen: boolean;
  disabled: boolean;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={chosen}
      disabled={disabled}
      className="ph-item"
      style={depth > 0 ? { paddingLeft: Math.min(depth, 4) * 24 } : undefined}
      onClick={() => {
        feel("pick");
        onPick();
      }}
    >
      {tile}
      <span className="ph-grow">
        <span className="ph-item-title ph-cut">{name}</span>
        {line ? <span className="ph-item-line ph-cut">{line}</span> : null}
      </span>
      {disabled ? null : <PickMark on={chosen} />}
    </button>
  );
}

function Branch({ folder, depth, scope }: { folder: DriveItem; depth: number; scope: Choosing }) {
  const words = useI18n();
  const { t } = words;
  const open = scope.opened.has(folder.id);
  const inside = useDriveList(folder.id, open);
  const folders = (inside.data ?? []).filter((item) => item.kind === "folder" && !scope.hidden.has(item.id));
  const here = scope.here === folder.id;
  const reads = !canDo(folder.access, "write", folder.kind);
  const line = here ? t("drive.pick.here") : reads ? t("drive.item.role.readOnly") : folderLine(folder, words);
  return (
    <>
      <PlaceRow
        tile={<FolderTile folder={folder} />}
        name={folder.title}
        line={line}
        depth={depth}
        chosen={scope.chosen?.id === folder.id}
        disabled={here || reads}
        onPick={() => scope.choose({ id: folder.id, title: folder.title, folder })}
      />
      {open ? folders.map((child) => <Branch key={child.id} folder={child} depth={depth + 1} scope={scope} />) : null}
    </>
  );
}

function Places({ query, scope }: { query: string; scope: Choosing }) {
  const { t } = useI18n();
  const mine = useDriveList(null);
  const team = useDriveTeamFolders();
  const shared = useDriveShared();
  if (mine.isLoading || team.isLoading) return <PhoneListSkeleton label={t("common.loading")} />;
  const needle = query.trim().toLocaleLowerCase();
  const fits = (item: DriveItem) =>
    item.kind === "folder" && !scope.hidden.has(item.id) && item.title.toLocaleLowerCase().includes(needle);
  const groups = [
    { label: "phoneScreens.drive.teams", folders: (team.data?.items ?? []).filter(fits) },
    { label: "drive.pick.mine", folders: (mine.data ?? []).filter((item) => !item.teamFolder && fits(item)) },
    {
      label: "drive.save.sharedWithMe",
      folders: (shared.data ?? []).filter((item) => !item.teamFolder && fits(item)),
    },
  ] satisfies { label: MessageKey; folders: DriveItem[] }[];
  const root = needle === "";
  if (!root && groups.every(({ folders }) => folders.length === 0))
    return <p className="ph-page-note">{t("drive.pick.none", { query: query.trim() })}</p>;
  return (
    <div role="radiogroup" aria-label={t("drive.save.folder")} className="ph-folder-places">
      {groups.map(({ label, folders }) => {
        const own = label === "drive.pick.mine" && root;
        if (folders.length === 0 && !own) return null;
        return (
          <div key={label} role="group" aria-label={t(label)}>
            <p className="ph-page-group">{t(label)}</p>
            {own ? (
              <PlaceRow
                tile={
                  <span className="ph-file-tile ph-folder-tile" aria-hidden="true">
                    <FoldersIcon size={22} weight="fill" />
                  </span>
                }
                name={t("files.place.mine")}
                line={t(scope.here === null ? "drive.pick.here" : "drive.pick.root")}
                chosen={scope.chosen?.id === null}
                disabled={scope.here === null}
                onPick={() => scope.choose({ id: null, title: t("files.place.mine"), folder: null })}
              />
            ) : null}
            {folders.map((folder) => (
              <Branch key={folder.id} folder={folder} depth={0} scope={scope} />
            ))}
          </div>
        );
      })}
    </div>
  );
}

export function FolderSheet({
  title,
  sub,
  here,
  hidden,
  first = null,
  before,
  effect,
  failure,
  onSubmit,
  onClose,
}: {
  title: string;
  sub: string;
  here?: string | null | undefined;
  hidden: readonly string[];
  first?: FolderDestination | null;
  before?: ReactNode;
  effect: (destination: FolderDestination) => ReactNode;
  failure: (code: string) => MessageKey;
  onSubmit: (destination: FolderDestination) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<FolderDestination | null>(first);
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<MessageKey | null>(null);
  const scope: Choosing = {
    chosen,
    opened,
    here,
    hidden: new Set(hidden),
    choose: (destination) => {
      setFailed(null);
      setChosen(destination);
      const { id } = destination;
      if (id) setOpened((current) => new Set(current).add(id));
    },
  };
  const submit = async (close: () => void) => {
    if (!chosen) return;
    setBusy(true);
    setFailed(null);
    try {
      await onSubmit(chosen);
      feel("done");
      close();
    } catch (error) {
      feel("wrong");
      setFailed(failure(error instanceof ApiError ? error.code : "unknown"));
      setBusy(false);
    }
  };
  return (
    <Sheet
      title={title}
      sub={sub}
      className="ph-sheet-tall"
      onClose={onClose}
      foot={(close) => (
        <>
          <div role="status">{chosen ? effect(chosen) : null}</div>
          {failed ? (
            <p className="ph-error" role="alert">
              {t(failed)}
            </p>
          ) : null}
          <button type="button" className="ph-bt go full" disabled={!chosen || busy} onClick={() => void submit(close)}>
            <span className="ph-cut">
              {chosen ? t("drive.moveTo.submit", { folder: chosen.title }) : t("drive.moveTo.pick")}
            </span>
          </button>
        </>
      )}
    >
      {before}
      <PageSearch label={t("drive.pick.search")} value={query} onChange={setQuery} />
      <Places query={query} scope={scope} />
    </Sheet>
  );
}
