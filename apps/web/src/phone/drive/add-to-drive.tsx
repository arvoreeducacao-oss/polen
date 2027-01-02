import { PlusIcon, type Icon } from "@phosphor-icons/react";
import { FileArrowUpIcon, FolderPlusIcon, FolderUserIcon, PictureIcon } from "../../components/icons.tsx";
import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type ChangeEvent } from "react";
import { useI18n } from "../../lib/i18n.tsx";
import { driveKeys } from "../../screens/drive/api.ts";
import type { ItemMenuEntry } from "../item-menu.tsx";
import { MenuButton } from "../menu-button.tsx";
import { NewFolderSheet, NewTeamFolderSheet } from "./new-folder.tsx";
import { uploads } from "./uploads.ts";

export function AddToDrive({
  parentId,
  saves,
  teams = false,
  sends = true,
  icon = PlusIcon,
  round = false,
}: {
  parentId: string | null;
  saves: boolean;
  teams?: boolean;
  sends?: boolean;
  icon?: Icon;
  round?: boolean;
}) {
  const { t } = useI18n();
  const client = useQueryClient();
  const files = useRef<HTMLInputElement>(null);
  const photos = useRef<HTMLInputElement>(null);
  const [making, setMaking] = useState<"folder" | "team" | null>(null);
  const close = () => setMaking(null);
  const send = (event: ChangeEvent<HTMLInputElement>) => {
    const chosen = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    void uploads.add(chosen, {
      parentId,
      saves,
      onArrived: () => {
        void client.invalidateQueries({ queryKey: ["files"] });
        if (saves) void client.invalidateQueries({ queryKey: driveKeys.all });
      },
    });
  };
  const field = { type: "file", hidden: true, multiple: true, onChange: send } as const;
  const entries: ItemMenuEntry[] = [
    ...(sends
      ? [
          {
            id: "files",
            icon: FileArrowUpIcon,
            label: t("phoneScreens.drive.sendFiles"),
            onSelect: () => files.current?.click(),
          },
          {
            id: "photos",
            icon: PictureIcon,
            label: t("phoneScreens.drive.sendPhotos"),
            onSelect: () => photos.current?.click(),
          },
        ]
      : []),
    ...(saves
      ? [
          {
            id: "folder",
            icon: FolderPlusIcon,
            label: t("drive.newFolder"),
            apart: sends,
            onSelect: () => setMaking("folder"),
          },
        ]
      : []),
    ...(teams
      ? [
          {
            id: "team",
            icon: FolderUserIcon,
            label: t("drive.team.new"),
            onSelect: () => setMaking("team"),
          },
        ]
      : []),
  ];
  return (
    <>
      <MenuButton
        label={t(sends ? "phoneScreens.drive.add" : "drive.newFolder")}
        icon={icon}
        round={round}
        direct={!sends}
        entries={entries}
      />
      <input ref={files} {...field} />
      <input ref={photos} {...field} accept="image/*" />
      {making === "folder" ? <NewFolderSheet parentId={parentId} onClose={close} /> : null}
      {making === "team" ? <NewTeamFolderSheet onClose={close} /> : null}
    </>
  );
}
