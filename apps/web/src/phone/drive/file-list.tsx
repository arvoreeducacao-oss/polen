import { CaretDownIcon, CaretUpIcon } from "@phosphor-icons/react";
import { useMemo, useState } from "react";
import type { DriveItem } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { entryTypeLabel } from "../../screens/files/entry-view.tsx";
import { folderLine } from "../../screens/files/folder-line.ts";
import { stackSame, type Stack } from "../../screens/files/my-files.ts";
import type { HeldRow } from "../item-menu.tsx";
import { feel } from "../touch.ts";
import type { DriveActions } from "./drive-actions.tsx";
import type { PhoneFile } from "./files.ts";
import { useFileLine, type LineAbout } from "./file-words.ts";
import { ItemRow, type ItemRowText, type RowPick } from "./item-row.tsx";
import { folderPath } from "./paths.ts";
import { FileTile, FolderTile, ItemMarks } from "./tiles.tsx";
import type { Picking } from "./use-picking.ts";

function pickOf(picking: Picking | undefined, item: DriveItem | null): RowPick | null {
  if (!picking?.on) return null;
  if (!item) return { on: false, toggle: null };
  return { on: picking.has(item.id), toggle: () => picking.toggle(item) };
}

export function useFileRowText(
  about: LineAbout,
  isPinned: (itemId: string) => boolean,
  lineOf?: (file: PhoneFile) => string,
) {
  const { t } = useI18n();
  const line = useFileLine();
  return (file: PhoneFile): ItemRowText => ({
    tile: <FileTile file={file} />,
    title: file.title,
    kind: t(entryTypeLabel(file.category)),
    line: lineOf ? lineOf(file) : line(file, about),
    marks: <ItemMarks item={file.item} pinned={file.itemId !== null && isPinned(file.itemId)} />,
  });
}

function CopiesRow({ count, open, onToggle }: { count: number; open: boolean; onToggle: () => void }) {
  const { plural } = useI18n();
  const Caret = open ? CaretUpIcon : CaretDownIcon;
  return (
    <li>
      <button
        type="button"
        className="ph-file-copies"
        aria-expanded={open}
        onClick={() => {
          feel("tap");
          onToggle();
        }}
      >
        {plural(open ? "files.copies.hide" : "files.copies.show", count)}
        <Caret size={14} weight="bold" aria-hidden="true" />
      </button>
    </li>
  );
}

export function FileRows({
  files,
  about,
  lineOf,
  actions,
  picking,
  words,
  stacked = false,
}: {
  files: readonly PhoneFile[];
  about: LineAbout;
  lineOf?: (file: PhoneFile) => string;
  actions: DriveActions;
  picking?: Picking;
  words?: readonly string[];
  stacked?: boolean;
}) {
  const textOf = useFileRowText(about, actions.isPinned, lineOf);
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const stacks = useMemo<Stack<PhoneFile>[]>(
    () => (stacked && !picking?.on ? stackSame(files) : files.map((head) => ({ head, copies: [] }))),
    [files, stacked, picking?.on],
  );
  const toggle = (key: string) =>
    setOpened((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const row = (file: PhoneFile) => {
    const more = () => actions.start({ kind: "file", file });
    const { item } = file;
    return (
      <ItemRow
        key={file.key}
        {...textOf(file)}
        found={file.found}
        words={words}
        to={file.href}
        pick={pickOf(picking, item)}
        onMore={more}
        onHold={() => (picking && item ? picking.start(item) : more())}
      />
    );
  };
  return stacks.flatMap(({ head, copies }) => {
    if (copies.length === 0) return [row(head)];
    const open = opened.has(head.key);
    return [
      row(head),
      ...(open ? copies.map(row) : []),
      <CopiesRow key={`${head.key}:copies`} count={copies.length} open={open} onToggle={() => toggle(head.key)} />,
    ];
  });
}

export function FolderRows({
  folders,
  picking,
  words: found,
  onHold,
}: {
  folders: readonly DriveItem[];
  picking?: Picking;
  words?: readonly string[];
  onHold?: (folder: DriveItem, row: HeldRow) => void;
}) {
  const words = useI18n();
  return folders.map((folder) => (
    <ItemRow
      key={folder.id}
      tile={<FolderTile folder={folder} />}
      title={folder.title}
      kind={words.t("drive.kind.folder")}
      line={folderLine(folder, words)}
      marks={<ItemMarks item={folder} pinned={false} />}
      words={found}
      to={folderPath(folder.id)}
      pick={pickOf(picking, folder)}
      onHold={(row) => (picking ? picking.start(folder) : onHold?.(folder, row))}
    />
  ));
}
