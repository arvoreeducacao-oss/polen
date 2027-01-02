import { ArchiveIcon, ClockCounterClockwiseIcon, PushPinIcon, PushPinSlashIcon } from "@phosphor-icons/react";
import { Link } from "react-router";
import type { ListedConversation } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import type { ConversationFolder } from "../../screens/code/conversation-folders.ts";
import { Highlighted } from "../../screens/search/search-result.tsx";
import { FolderIcon } from "../../components/icons.tsx";
import { heldRowOf, type HeldRow } from "../item-menu.tsx";
import { useRowTouch, type SwipeSide } from "../row-touch.ts";
import { feel } from "../touch.ts";

export type ChatRowData = Pick<ListedConversation, "id" | "title" | "updatedAt" | "pinned" | "glance">;

type ChatRowWords = {
  chat: ChatRowData;
  scheduled?: boolean;
  folder?: ConversationFolder | undefined;
  words?: readonly string[] | undefined;
  line?: string | null | undefined;
};

const noWords: readonly string[] = [];

export function ChatRowText({ chat, scheduled = false, folder, words = noWords, line }: ChatRowWords) {
  const { t, relativeTime } = useI18n();
  const said = line === undefined ? chat.glance?.line : line;
  return (
    <>
      <span className="ph-chat-top">
        <span className="ph-chat-title ph-cut">
          <Highlighted text={chat.title || t("chat.untitled")} words={words} />
        </span>
        {chat.pinned ? (
          <PushPinIcon
            size={14}
            weight="fill"
            className="ph-faint"
            role="img"
            aria-label={t("phoneScreens.chats.pinned")}
          />
        ) : null}
        {scheduled ? (
          <ClockCounterClockwiseIcon
            size={14}
            weight="bold"
            className="ph-faint"
            role="img"
            aria-label={t("tasks.scheduledRun")}
          />
        ) : null}
        <span className="ph-chat-when num">{relativeTime(chat.updatedAt)}</span>
      </span>
      <span className="ph-chat-line">
        {folder ? (
          <span className={folder.missing ? "ph-chat-folder missing" : "ph-chat-folder"}>
            <FolderIcon size={14} weight="bold" aria-hidden="true" />
            <span className="ph-cut">{folder.name}</span>
          </span>
        ) : null}
        {chat.glance?.running ? (
          <>
            <span className="ph-spin" aria-hidden="true" />
            <span className="ph-cut">{t("phoneScreens.chats.working")}</span>
          </>
        ) : said ? (
          <span className="ph-cut">
            <Highlighted text={said} words={words} />
          </span>
        ) : null}
      </span>
    </>
  );
}

export function ChatRow({
  onHold,
  onSwipe,
  ...text
}: ChatRowWords & {
  onHold: (row: HeldRow) => void;
  onSwipe: (side: SwipeSide) => void;
}) {
  const { chat } = text;
  const touch = useRowTouch({ onHold: (row) => onHold(heldRowOf(row)), onSwipe });
  return (
    <li className="ph-chat" {...touch}>
      <span className="ph-chat-under start" aria-hidden="true">
        {chat.pinned ? <PushPinSlashIcon size={22} weight="bold" /> : <PushPinIcon size={22} weight="bold" />}
      </span>
      <span className="ph-chat-under end" aria-hidden="true">
        <ArchiveIcon size={22} weight="bold" />
      </span>
      <Link className="ph-chat-link" to={`/c/${chat.id}`} draggable={false} onClick={() => feel("tap")}>
        <ChatRowText {...text} />
      </Link>
    </li>
  );
}
