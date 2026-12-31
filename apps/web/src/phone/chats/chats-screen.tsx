import { MagnifyingGlassIcon, WifiSlashIcon } from "@phosphor-icons/react";
import { useCallback, useState } from "react";
import { Link } from "react-router";
import type { ListedConversation } from "@polen/shared";
import { ComputerStatusView } from "../../components/computer-status.tsx";
import { useComputerStatus } from "../../lib/computer-update.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { useOffline, useOfflineCopiesAllowed, useSavedChats } from "../../lib/offline.ts";
import { listedChatsLimit, useChatsAtAGlance } from "../../lib/queries.ts";
import { useAgentVoice } from "../../screens/agents/voice/api.ts";
import { useConversationFolders } from "../../screens/code/conversation-folders.ts";
import { useNoAi } from "../../screens/connect/no-ai.tsx";
import { useScheduledConversationIds } from "../../screens/tasks/sidebar-parts.tsx";
import { newChatPath } from "../destinations.ts";
import { ComposeIcon } from "../icons.tsx";
import { ItemMenu, type HeldRow } from "../item-menu.tsx";
import { useNeedsYou } from "../needs-you.ts";
import { PhoneTop } from "../phone-top.tsx";
import { PullToRefresh } from "../pull-to-refresh.tsx";
import { keepNumber, keptNumber, useKeptScroll } from "../scroller.ts";
import { PhoneListError, PhoneListSkeleton } from "../states.tsx";
import { feel } from "../touch.ts";
import { useChatActions } from "./chat-actions.tsx";
import { ChatRow, ChatRowText } from "./chat-row.tsx";
import { FirstTime } from "./first-time.tsx";
import { NeedsCard } from "./needs-card.tsx";

const firstChats = 40;
const keptLimit = "chats-limit";

function SavedChats() {
  const { t } = useI18n();
  const allowed = useOfflineCopiesAllowed(true);
  const saved = useSavedChats(allowed);
  return (
    <>
      <div className="ph-notice" role="status">
        <WifiSlashIcon size={20} weight="bold" aria-hidden="true" />
        <span className="ph-grow">{t(allowed ? "phoneScreens.chats.offline" : "offline.bannerBlocked")}</span>
      </div>
      {allowed ? (
        <section aria-labelledby="ph-saved">
          <div className="ph-section">
            <h2 id="ph-saved">{t("offline.saved")}</h2>
          </div>
          {saved.length > 0 ? (
            <ul className="ph-chats">
              {saved.map((chat) => (
                <li key={chat.id} className="ph-chat">
                  <Link className="ph-chat-link" to={`/c/${chat.id}`} onClick={() => feel("tap")}>
                    <ChatRowText chat={{ ...chat, pinned: false }} />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="ph-help">{t("offline.none")}</p>
          )}
        </section>
      ) : null}
    </>
  );
}

function OnlineChats() {
  const { t } = useI18n();
  const [limit, setLimit] = useState(() => keptNumber(keptLimit, firstChats));
  const chats = useChatsAtAGlance(limit);
  const needs = useNeedsYou(chats.data);
  const noAi = useNoAi();
  const voice = useAgentVoice().data?.voice.available ?? false;
  const folders = useConversationFolders();
  const scheduled = useScheduledConversationIds();
  const actions = useChatActions();
  const [held, setHeld] = useState<{ chat: ListedConversation; row: HeldRow } | null>(null);
  const letGo = useCallback(() => setHeld(null), []);
  useKeptScroll("chats", chats.data !== undefined);
  const showMore = () => {
    keepNumber(keptLimit, listedChatsLimit);
    setLimit(listedChatsLimit);
  };

  if (!chats.data) {
    if (chats.isError)
      return (
        <PhoneListError
          error={chats.error}
          title={t("phoneScreens.chats.failed")}
          text={t("phoneScreens.chats.failedHelp")}
          onRetry={chats.refetch}
        />
      );
    return <PhoneListSkeleton card label={t("phoneScreens.chats.loading")} />;
  }

  const connect = noAi.none ? { path: noAi.setupPath, again: noAi.removed } : null;
  const waiting = new Set(needs.map((item) => item.conversationId));
  const recent = chats.data.filter((chat) => !waiting.has(chat.id) && !chat.incognito);
  if (chats.data.length === 0 && needs.length === 0) return <FirstTime connect={connect} />;

  return (
    <>
      <NeedsCard items={needs} connect={connect} voice={voice} />
      {recent.length > 0 ? (
        <section aria-labelledby="ph-recent">
          <div className="ph-section">
            <h2 id="ph-recent">{t("nav.recent")}</h2>
          </div>
          <ul className="ph-chats">
            {recent.map((chat) => (
              <ChatRow
                key={chat.id}
                chat={chat}
                scheduled={scheduled.has(chat.id)}
                folder={folders.get(chat.id)}
                onHold={(row) => setHeld({ chat, row })}
                onSwipe={(side) => (side === "left" ? actions.archive(chat) : actions.pin(chat))}
              />
            ))}
          </ul>
          {chats.data.length >= limit ? (
            limit < listedChatsLimit ? (
              <button type="button" className="ph-more" onClick={showMore}>
                {t("phoneScreens.chats.more")}
              </button>
            ) : (
              <Link className="ph-more" to="/search">
                {t("phoneScreens.chats.searchOlder")}
              </Link>
            )
          ) : null}
        </section>
      ) : null}
      {held ? (
        <ItemMenu
          label={t("chat.menu.label")}
          row={held.row}
          lifted={
            <div className="ph-chat-link">
              <ChatRowText
                chat={held.chat}
                scheduled={scheduled.has(held.chat.id)}
                folder={folders.get(held.chat.id)}
              />
            </div>
          }
          entries={actions.entries(held.chat)}
          onClose={letGo}
        />
      ) : null}
      {actions.sheets}
    </>
  );
}

export function ChatsScreen() {
  const { t } = useI18n();
  const offline = useOffline();
  const computer = useComputerStatus();
  return (
    <main className="main ph-screen" data-ph-scroll>
      <PhoneTop title={t("phoneScreens.nav.chats")}>
        <Link className="ph-hit" to="/search" aria-label={t("nav.search")} onClick={() => feel("tap")}>
          <span className="ph-round">
            <MagnifyingGlassIcon size={20} weight="bold" aria-hidden="true" />
          </span>
        </Link>
        <Link className="ph-hit" to={newChatPath} aria-label={t("nav.newChat")} onClick={() => feel("tap")}>
          <span className="ph-round">
            <ComposeIcon size={20} />
          </span>
        </Link>
      </PhoneTop>
      {offline ? null : <PullToRefresh />}
      {offline || computer === "ready" || computer === "unavailable" ? null : (
        <div className="ph-notice">
          <ComputerStatusView status={computer} />
        </div>
      )}
      {offline ? <SavedChats /> : <OnlineChats />}
    </main>
  );
}
