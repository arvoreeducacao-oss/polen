import { PushPinSlashIcon } from "@phosphor-icons/react";
import { useState } from "react";
import type { ListedConversation } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { shortcutHref, useDriveShortcuts, usePinToggle, type PinTarget } from "../../screens/drive/shortcuts.ts";
import { EntryIcon } from "../../screens/files/entry-view.tsx";
import { shortcutCategory } from "../../screens/files/recent.ts";
import { useProjects } from "../../screens/work/projects/api.ts";
import { ProjectsIcon } from "../../components/icons.tsx";
import { ItemMenu, type HeldRow } from "../item-menu.tsx";
import { showToast } from "../toast.tsx";
import { feel } from "../touch.ts";
import { MenuChat } from "./menu-chats.tsx";
import { MenuGroup, MenuRow, MenuRowText, SeeAll } from "./menu-parts.tsx";

export const pinnedAtFirst = 4;

type HeldPin = { pin: PinTarget; row: HeldRow };

export function usePinnedPlaces() {
  const files = useDriveShortcuts().data?.pins ?? [];
  const projects = (useProjects().data ?? []).filter((project) => project.pinned);
  return { files, projects, count: files.length + projects.length };
}

export function MenuPinned({
  chats,
  places: { files, projects },
  onHoldChat,
}: {
  chats: readonly ListedConversation[];
  places: ReturnType<typeof usePinnedPlaces>;
  onHoldChat: (chat: ListedConversation, row: HeldRow) => void;
}) {
  const { t } = useI18n();
  const { toggle } = usePinToggle();
  const [all, setAll] = useState(false);
  const [held, setHeld] = useState<HeldPin | null>(null);
  const unpin = (pin: PinTarget) => {
    feel("pick");
    toggle.mutate(
      { target: pin, pin: false },
      {
        onError: () => {
          feel("wrong");
          showToast({ text: t("drive.pin.failed", { title: pin.title }) });
        },
      },
    );
  };
  const rows = [
    ...chats.map((chat) => <MenuChat key={chat.id} chat={chat} onHold={(row) => onHoldChat(chat, row)} />),
    ...projects.map((project) => (
      <MenuRow
        key={project.id}
        to={`/projects/${project.id}`}
        lead={<ProjectsIcon size={20} aria-hidden="true" />}
        title={project.name}
      />
    )),
    ...files.map((pin) => (
      <MenuRow
        key={pin.itemId}
        to={shortcutHref(pin)}
        lead={<EntryIcon category={shortcutCategory(pin)} size={20} />}
        title={pin.title}
        onHold={(row) => setHeld({ pin: { itemId: pin.itemId, title: pin.title }, row })}
      />
    )),
  ];
  if (rows.length === 0) return null;
  const shown = all ? rows : rows.slice(0, pinnedAtFirst);
  return (
    <MenuGroup
      id="pinned"
      title={t(files.length + projects.length > 0 ? "nav.pinned" : "phoneScreens.menu.pinnedChats")}
    >
      <ul>{shown}</ul>
      {shown.length < rows.length ? <SeeAll onOpen={() => setAll(true)} /> : null}
      {held ? (
        <ItemMenu
          className="ph-under-layer"
          label={held.pin.title}
          row={held.row}
          lifted={
            <div className="ph-under-row">
              <MenuRowText title={held.pin.title} />
            </div>
          }
          entries={[
            {
              id: "unpin",
              icon: PushPinSlashIcon,
              label: t("phoneScreens.drive.unpin"),
              onSelect: () => unpin(held.pin),
            },
          ]}
          onClose={() => setHeld(null)}
        />
      ) : null}
    </MenuGroup>
  );
}
