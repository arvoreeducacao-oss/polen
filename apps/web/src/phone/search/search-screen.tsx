import { MagnifyingGlassIcon, XCircleIcon } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router";
import type { Conversation } from "@polen/shared";
import { api } from "../../lib/api.ts";
import { useI18n } from "../../lib/i18n.tsx";
import { useOffline } from "../../lib/offline.ts";
import { listedChatsLimit, useChatsAtAGlance } from "../../lib/queries.ts";
import { useConversationFolders } from "../../screens/code/conversation-folders.ts";
import { useDriveStatus } from "../../screens/drive/api.ts";
import { queryWords } from "../../screens/search/merge.ts";
import { useSearch, type SearchState } from "../../screens/search/use-search.ts";
import { useScheduledConversationIds } from "../../screens/tasks/sidebar-parts.tsx";
import { useChatActions } from "../chats/chat-actions.tsx";
import { ChatRow, ChatRowText, type ChatRowData } from "../chats/chat-row.tsx";
import { ItemMenu, type HeldRow } from "../item-menu.tsx";
import { useLeave } from "../leave.ts";
import { PullToRefresh } from "../pull-to-refresh.tsx";
import { useKeptScroll } from "../scroller.ts";
import { PhoneBlank, PhoneListError, PhoneListSkeleton } from "../states.tsx";
import { feel } from "../touch.ts";
import { ArchivedRow } from "./archived-row.tsx";
import { DriveRow } from "./drive-row.tsx";
import {
  goesToKind,
  kindsShown,
  resultGroups,
  searchKindOf,
  shortGroup,
  titleMatches,
  type SearchKind,
} from "./groups.ts";

const typingMs = 200;

type Held = { chat: Conversation; row: HeldRow; lifted: ReactNode };

function useHeldChats() {
  const { t } = useI18n();
  const actions = useChatActions();
  const [held, setHeld] = useState<Held | null>(null);
  const letGo = useCallback(() => setHeld(null), []);
  const over = (
    <>
      {held ? (
        <ItemMenu
          label={t("chat.menu.label")}
          row={held.row}
          lifted={<div className="ph-chat-link">{held.lifted}</div>}
          entries={actions.entries(held.chat)}
          onClose={letGo}
        />
      ) : null}
      {actions.sheets}
    </>
  );
  return { actions, hold: setHeld, over };
}

type HeldChats = ReturnType<typeof useHeldChats>;

function ChatLine({
  chat,
  words,
  line,
  held,
}: {
  chat: Conversation & ChatRowData;
  words?: readonly string[];
  line?: string | null;
  held: HeldChats;
}) {
  const scheduled = useScheduledConversationIds().has(chat.id);
  const folder = useConversationFolders().get(chat.id);
  const text = { chat, scheduled, folder, words, line };
  return (
    <ChatRow
      {...text}
      onHold={(row) => held.hold({ chat, row, lifted: <ChatRowText {...text} /> })}
      onSwipe={(side) => (side === "left" ? held.actions.archive(chat) : held.actions.pin(chat))}
    />
  );
}

function AllChats({ held }: { held: HeldChats }) {
  const { t } = useI18n();
  const chats = useChatsAtAGlance(listedChatsLimit);
  useKeptScroll("search:conversation", chats.data !== undefined && !chats.isPlaceholderData);
  if (chats.data) {
    if (chats.data.length === 0)
      return (
        <PhoneBlank
          title={t("search.chats.emptyTitle")}
          text={t("search.chats.emptyBody", { newChat: t("nav.newChat") })}
        />
      );
    return (
      <>
        <ul className="ph-chats">
          {chats.data.map((chat) => (
            <ChatLine key={chat.id} chat={chat} held={held} />
          ))}
        </ul>
        {chats.data.length >= listedChatsLimit ? (
          <p className="ph-help">{t("search.chats.limit", { count: listedChatsLimit })}</p>
        ) : null}
      </>
    );
  }
  if (chats.isError)
    return (
      <PhoneListError
        error={chats.error}
        title={t("phoneScreens.chats.failed")}
        text={t("phoneScreens.chats.failedHelp")}
        onRetry={chats.refetch}
      />
    );
  return <PhoneListSkeleton label={t("phoneScreens.chats.loading")} />;
}

function ArchivedChats({ query, held }: { query: string; held: HeldChats }) {
  const { t } = useI18n();
  const archived = useQuery({
    queryKey: ["conversations", "archived"],
    queryFn: async () => (await api.conversations({ archived: true, limit: listedChatsLimit })).conversations,
  });
  useKeptScroll("search:archived", archived.data !== undefined);
  if (!archived.data) {
    if (archived.isError)
      return (
        <PhoneListError
          error={archived.error}
          title={t("phoneScreens.chats.failed")}
          text={t("phoneScreens.chats.failedHelp")}
          onRetry={archived.refetch}
        />
      );
    return <PhoneListSkeleton label={t("phoneScreens.chats.loading")} />;
  }
  if (archived.data.length === 0)
    return <PhoneBlank title={t("data.archivedEmpty")} text={t("phoneScreens.search.archivedHelp")} />;
  const words = queryWords(query);
  const found = archived.data.filter((chat) => titleMatches(chat.title, query));
  if (found.length === 0) return <NothingFound query={query} />;
  return (
    <ul className="ph-chats">
      {found.map((chat) => (
        <ArchivedRow
          key={chat.id}
          chat={chat}
          words={words}
          onBack={() => held.actions.bringBack(chat)}
          onHold={(row, lifted) => held.hold({ chat, row, lifted })}
        />
      ))}
    </ul>
  );
}

function NothingFound({ query, onClear }: { query: string; onClear?: () => void }) {
  const { t } = useI18n();
  return (
    <PhoneBlank title={t("phoneScreens.search.nothing", { query })} text={t("phoneScreens.search.nothingHelp")}>
      {onClear ? (
        <button type="button" className="ph-bt" onClick={onClear}>
          {t("phoneScreens.search.clear")}
        </button>
      ) : null}
    </PhoneBlank>
  );
}

function Results({
  kind,
  search,
  held,
  onKind,
}: {
  kind: SearchKind;
  search: SearchState;
  held: HeldChats;
  onKind: (kind: SearchKind) => void;
}) {
  const { t } = useI18n();
  const recent = useChatsAtAGlance(listedChatsLimit, false).data;
  const groups = resultGroups(search.results);
  return (
    <>
      {search.driveFailed ? (
        <p className="ph-notice" role="alert">
          {t("drive.search.driveFailed")}
        </p>
      ) : null}
      {groups.map((group) => {
        const next = kind === "all" && groups.length > 1 ? goesToKind(group) : null;
        const shown = next ? group.results.slice(0, shortGroup) : group.results;
        return (
          <section key={group.id} aria-labelledby={`ph-found-${group.id}`}>
            <div className="ph-section">
              <h2 id={`ph-found-${group.id}`}>{t(group.label)}</h2>
              <span className="ph-section-count num">{group.results.length}</span>
              {next ? (
                <button type="button" className="ph-section-go" onClick={() => onKind(next)}>
                  {t("phoneScreens.seeAll")}
                </button>
              ) : null}
            </div>
            <ul className="ph-chats">
              {shown.map((result) =>
                result.source === "local" ? (
                  <ChatLine
                    key={result.key}
                    chat={result.local.conversation}
                    words={search.words}
                    line={
                      result.local.snippet ??
                      recent?.find((chat) => chat.id === result.local.conversation.id)?.glance?.line ??
                      null
                    }
                    held={held}
                  />
                ) : search.me ? (
                  <DriveRow key={result.key} result={result.drive} me={search.me} words={search.words} />
                ) : null,
              )}
            </ul>
          </section>
        );
      })}
    </>
  );
}

function Found({
  query,
  kind,
  held,
  onKind,
  onClear,
}: {
  query: string;
  kind: Exclude<SearchKind, "archived">;
  held: HeldChats;
  onKind: (kind: SearchKind) => void;
  onClear: () => void;
}) {
  const { t, plural } = useI18n();
  const drive = useDriveStatus();
  const search = useSearch(query, kind);
  const waiting = search.waiting || drive.isLoading;
  useKeptScroll(`search:${kind}:${query}`, search.results.length > 0);
  if (search.results.length > 0)
    return (
      <>
        <p className="sr-only" role="status">
          {waiting ? "" : plural("drive.search.count", search.results.length)}
        </p>
        <Results kind={kind} search={search} held={held} onKind={onKind} />
      </>
    );
  if (waiting) return <PhoneListSkeleton label={t("common.loading")} />;
  if (search.failed)
    return (
      <PhoneListError
        error={search.error}
        title={t("phoneScreens.search.failed")}
        text={t("phoneScreens.search.failedHelp")}
        onRetry={search.retry}
      />
    );
  return <NothingFound query={query} onClear={onClear} />;
}

export function PhoneSearchScreen() {
  const { t } = useI18n();
  const leave = useLeave();
  const offline = useOffline();
  const drive = useDriveStatus();
  const hasDrive = drive.data === undefined || drive.data.state === "ready";
  const [params, setParams] = useSearchParams();
  const kind = searchKindOf(params.get("kind"), hasDrive);
  const query = params.get("q") ?? "";
  const lists = !offline && (query !== "" || kind === "conversation" || kind === "archived");
  const [text, setText] = useState(query);
  const input = useRef<HTMLInputElement>(null);
  const chips = useRef<HTMLDivElement>(null);
  const held = useHeldChats();

  useEffect(() => {
    const chosen = chips.current?.querySelector('[aria-checked="true"]');
    chosen?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [kind, hasDrive]);

  const change = useCallback(
    (next: { kind?: SearchKind; query?: string }) => {
      setParams(
        (current) => {
          const params = new URLSearchParams(current);
          if (next.kind) params.set("kind", next.kind);
          if (params.get("kind") === "all") params.delete("kind");
          if (next.query !== undefined) params.set("q", next.query);
          if (!params.get("q")) params.delete("q");
          return params;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  useEffect(() => {
    if (text.trim() === query) return;
    const timer = window.setTimeout(() => change({ query: text.trim() }), typingMs);
    return () => window.clearTimeout(timer);
  }, [text, query, change]);

  const clear = () => {
    setText("");
    input.current?.focus();
  };
  const pick = (next: SearchKind) => {
    feel("pick");
    change({ kind: next });
  };

  return (
    <main className="main ph-screen" data-ph-scroll>
      <h1 className="sr-only">{t("search.title")}</h1>
      <div className="ph-find-top">
        <div className="ph-find-line">
          <label className="ph-find">
            <MagnifyingGlassIcon size={20} weight="bold" aria-hidden="true" />
            <input
              ref={input}
              autoFocus={query === "" && kind === "all"}
              type="search"
              enterKeyHint="search"
              autoComplete="off"
              autoCorrect="off"
              placeholder={t("search.title")}
              aria-label={t(hasDrive ? "drive.search.placeholder" : "search.placeholder")}
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
            {text ? (
              <button type="button" className="ph-hit" aria-label={t("phoneScreens.search.clear")} onClick={clear}>
                <XCircleIcon size={20} weight="fill" aria-hidden="true" />
              </button>
            ) : null}
          </label>
          <button type="button" className="ph-find-cancel" onClick={leave}>
            {t("common.cancel")}
          </button>
        </div>
        <div ref={chips} className="ph-chips" role="radiogroup" aria-label={t("drive.search.kind.label")}>
          {kindsShown(hasDrive).map((option) => (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={option.value === kind}
              className="ph-chip"
              onClick={() => pick(option.value)}
            >
              {t(option.label)}
            </button>
          ))}
        </div>
      </div>
      <div className="ph-found" onTouchMove={() => input.current?.blur()}>
        {lists ? <PullToRefresh /> : null}
        {offline ? (
          <PhoneBlank title={t("phoneScreens.offline")} text={t("phoneScreens.search.offline")} />
        ) : kind === "archived" ? (
          <ArchivedChats query={query} held={held} />
        ) : query ? (
          <Found query={query} kind={kind} held={held} onKind={pick} onClear={clear} />
        ) : kind === "conversation" ? (
          <AllChats held={held} />
        ) : (
          <p className="ph-help">{t(hasDrive ? "drive.search.hint" : "search.hint")}</p>
        )}
      </div>
      {held.over}
    </main>
  );
}
