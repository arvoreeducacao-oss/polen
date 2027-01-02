import { WifiSlashIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState, type RefObject } from "react";
import { Link } from "react-router";
import type { ListedConversation } from "@polen/shared";
import { useI18n } from "../../lib/i18n.tsx";
import { useOffline, useOfflineCopiesAllowed, useSavedChats } from "../../lib/offline.ts";
import { useChatsAtAGlance } from "../../lib/queries.ts";
import { useAgentAccess } from "../../screens/agents/api.ts";
import { useNoAi } from "../../screens/connect/no-ai.tsx";
import { DesktopUpdateCard } from "../../screens/desktop-release/update-card.tsx";
import { useChatActions } from "../chats/chat-actions.tsx";
import { ComputerNote, NewVersionNote } from "../computer-notes.tsx";
import { ComposeIcon, SearchIcon, SettingsIcon } from "../../components/icons.tsx";
import { ItemMenu, type HeldRow } from "../item-menu.tsx";
import { useNeedsYou } from "../needs-you.ts";
import { PullToRefresh } from "../pull-to-refresh.tsx";
import { feel } from "../touch.ts";
import { MenuChat } from "./menu-chats.tsx";
import { MenuNeeds, needsAtFirst } from "./menu-needs.tsx";
import { MenuGroup, MenuRow, MenuRowText } from "./menu-parts.tsx";
import { MenuPinned, pinnedAtFirst, usePinnedPlaces } from "./menu-pinned.tsx";
import { MenuPlaces } from "./menu-places.tsx";
import { recentRows } from "./recent-rows.ts";

const chatsRead = 40;
const allChatsPath = "/search?kind=conversation";
const usualRoom = 600;
const loadingRows = [180, 230, 150, 210];

function useRoom(list: RefObject<HTMLElement | null>): number {
  const [room, setRoom] = useState(usualRoom);
  useEffect(() => {
    const element = list.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setRoom(element.clientHeight));
    observer.observe(element);
    return () => observer.disconnect();
  }, [list]);
  return room;
}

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
        <MenuGroup id="saved" title={t("offline.saved")}>
          {saved.length > 0 ? (
            <ul>
              {saved.map((chat) => (
                <MenuRow key={chat.id} to={`/c/${chat.id}`} title={chat.title || t("chat.untitled")} />
              ))}
            </ul>
          ) : (
            <p className="ph-help">{t("offline.none")}</p>
          )}
        </MenuGroup>
      ) : null}
    </>
  );
}

function ChatsLoading() {
  const { t } = useI18n();
  return (
    <div role="status">
      <span className="sr-only">{t("phoneScreens.chats.loading")}</span>
      {loadingRows.map((width) => (
        <div key={width} className="ph-under-row" aria-hidden="true">
          <span className="skeleton" style={{ width, height: 16 }} />
        </div>
      ))}
    </div>
  );
}

function ChatsFailed({ onRetry }: { onRetry: () => Promise<{ isError: boolean }> }) {
  const { t } = useI18n();
  return (
    <div role="alert">
      <p className="ph-help">{t("phoneScreens.chats.failed")}</p>
      <button
        type="button"
        className="ph-under-row strong"
        onClick={() => {
          feel("tap");
          void onRetry().then((result) => {
            if (result.isError) feel("wrong");
          });
        }}
      >
        {t("common.retry")}
      </button>
    </div>
  );
}

function Lists({ room }: { room: number }) {
  const { t } = useI18n();
  const chats = useChatsAtAGlance(chatsRead);
  const needs = useNeedsYou(chats.data);
  const noAi = useNoAi();
  const places = usePinnedPlaces();
  const company = useAgentAccess().allowed;
  const actions = useChatActions();
  const [held, setHeld] = useState<{ chat: ListedConversation; row: HeldRow } | null>(null);
  const hold = (chat: ListedConversation, row: HeldRow) => setHeld({ chat, row });

  const connect = noAi.none ? { path: noAi.setupPath, again: noAi.removed } : null;
  const waiting = new Set(needs.map((item) => item.conversationId));
  const listed = (chats.data ?? []).filter((chat) => !chat.incognito);
  const pinned = listed.filter((chat) => chat.pinned);
  const recent = listed.filter((chat) => !chat.pinned && !waiting.has(chat.id));

  const needRows = Math.min(needs.length, needsAtFirst + 1) + (connect ? 1 : 0);
  const pinnedRows = Math.min(pinned.length + places.count, pinnedAtFirst + 1);
  const shown = recentRows({
    room,
    groups: 2 + Number(needRows > 0) + Number(pinnedRows > 0),
    rows: needRows + pinnedRows + 4 + Number(company),
  });

  return (
    <>
      <MenuNeeds items={needs} connect={connect} />
      <MenuPinned chats={pinned} places={places} onHoldChat={hold} />
      {!chats.data ? (
        <MenuGroup id="recent" title={t("nav.recent")}>
          {chats.isError ? <ChatsFailed onRetry={chats.refetch} /> : <ChatsLoading />}
        </MenuGroup>
      ) : recent.length > 0 ? (
        <MenuGroup id="recent" title={t("nav.recent")}>
          <ul>
            {recent.slice(0, shown).map((chat) => (
              <MenuChat key={chat.id} chat={chat} onHold={(row) => hold(chat, row)} />
            ))}
          </ul>
          <Link className="ph-under-row quiet" to={allChatsPath} draggable={false} onClick={() => feel("tap")}>
            {t("phoneScreens.chats.more")}
          </Link>
        </MenuGroup>
      ) : null}
      {held ? (
        <ItemMenu
          className="ph-under-layer"
          label={t("chat.menu.label")}
          row={held.row}
          lifted={
            <div className="ph-under-row">
              <MenuRowText title={held.chat.title || t("chat.untitled")} />
            </div>
          }
          entries={actions.entries(held.chat)}
          onClose={() => setHeld(null)}
        />
      ) : null}
      {actions.sheets}
    </>
  );
}

function MenuFoot() {
  const { t } = useI18n();
  return (
    <div className="ph-under-foot">
      <Link
        className="ph-under-round"
        to="/settings"
        aria-label={t("nav.settings")}
        draggable={false}
        onClick={() => feel("tap")}
      >
        <SettingsIcon size={22} aria-hidden="true" />
      </Link>
      <Link className="ph-under-find" to="/search" draggable={false} onClick={() => feel("tap")}>
        <SearchIcon size={18} aria-hidden="true" />
        {t("nav.search")}
      </Link>
      <Link
        className="ph-under-round go"
        to="/"
        aria-label={t("nav.newChat")}
        draggable={false}
        onClick={() => feel("tap")}
      >
        <ComposeIcon size={22} aria-hidden="true" />
      </Link>
    </div>
  );
}

export function MenuContent() {
  const { t } = useI18n();
  const offline = useOffline();
  const list = useRef<HTMLDivElement>(null);
  const room = useRoom(list);
  return (
    <>
      <h2 className="ph-under-name">{t("app.name")}</h2>
      <div ref={list} className="ph-under-list" data-ph-scroll>
        {offline ? null : <PullToRefresh />}
        {offline ? null : <ComputerNote />}
        {offline ? <SavedChats /> : <Lists room={room} />}
        <MenuPlaces />
        <NewVersionNote />
        <DesktopUpdateCard collapsed={false} />
      </div>
      <MenuFoot />
    </>
  );
}
