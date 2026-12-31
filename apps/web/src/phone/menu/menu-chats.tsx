import type { ListedConversation } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import type { HeldRow } from "../item-menu.tsx";
import { MenuRow } from "./menu-parts.tsx";

function Working() {
  const { t } = useI18n();
  return (
    <>
      <span className="ph-spin" aria-hidden="true" />
      <span className="sr-only">{t("phoneScreens.chats.working")}</span>
    </>
  );
}

export function MenuChat({ chat, onHold }: { chat: ListedConversation; onHold: (row: HeldRow) => void }) {
  const { t } = useI18n();
  return (
    <MenuRow
      to={`/c/${chat.id}`}
      title={chat.title || t("chat.untitled")}
      end={chat.glance?.running ? <Working /> : null}
      onHold={onHold}
    />
  );
}
