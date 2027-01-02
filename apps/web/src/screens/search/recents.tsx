import { useMemo } from "react";
import type { ListedConversation } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { ChatIcon, SearchIcon } from "../../components/icons.tsx";
import { EmptyState, ErrorState, SkeletonText } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { listedChatsLimit, useChatsAtAGlance, useListedConversations } from "../../lib/queries.ts";
import { useDriveLinks } from "../drive/api.ts";
import { useDriveShortcuts } from "../drive/shortcuts.ts";
import { chatGroups, openedGroups, recentGroups, type RecentGroup } from "./groups.ts";
import { RowGroup, RowsSkeleton } from "./row-group.tsx";
import { LocalResultRow, OpenedRow } from "./search-result.tsx";
import type { KindFilter } from "./use-search.ts";

const noWords: readonly string[] = [];

type Lines = ReadonlyMap<string, ListedConversation["glance"]> | null;

function useLastLines(): Lines {
  const glances = useChatsAtAGlance(listedChatsLimit);
  const { data, isError } = glances;
  return useMemo(() => {
    if (data) return new Map(data.map((chat) => [chat.id, chat.glance]));
    return isError ? new Map() : null;
  }, [data, isError]);
}

function LastLine({ id, lines }: { id: string; lines: Lines }) {
  const { t } = useI18n();
  if (!lines) return <SkeletonText width="56%" />;
  const glance = lines.get(id);
  return glance?.running ? t("phoneScreens.chats.working") : glance?.line;
}

function RecentGroups({ groups, lines }: { groups: readonly RecentGroup[]; lines: Lines }) {
  const { t } = useI18n();
  return groups.map((group) => (
    <RowGroup key={group.id} title={t(group.label)}>
      {group.rows.map((row) =>
        row.source === "drive" ? (
          <OpenedRow key={row.key} opened={row.opened} />
        ) : (
          <LocalResultRow
            key={row.key}
            result={{ conversation: row.chat, snippet: null }}
            words={noWords}
            line={<LastLine id={row.chat.id} lines={lines} />}
          />
        ),
      )}
    </RowGroup>
  ));
}

function NothingRecent({ title, hint }: { title: MessageKey; hint: MessageKey }) {
  const { t } = useI18n();
  return (
    <EmptyState icon={<SearchIcon size={22} />} title={t(title)}>
      <p className="sub2">{t(hint)}</p>
    </EmptyState>
  );
}

function RecentChats() {
  const { t } = useI18n();
  const chats = useListedConversations();
  const lines = useLastLines();
  if (chats.error && !chats.data) return <ErrorState error={chats.error} onRetry={() => void chats.refetch()} />;
  if (!chats.data) return <RowsSkeleton />;
  if (chats.data.length === 0) {
    return (
      <EmptyState icon={<ChatIcon size={22} />} title={t("search.chats.emptyTitle")}>
        <p className="sub2">{t("search.chats.emptyBody", { newChat: t("nav.newChat") })}</p>
      </EmptyState>
    );
  }
  return (
    <>
      <RecentGroups groups={chatGroups(chats.data, Date.now())} lines={lines} />
      {chats.data.length >= listedChatsLimit ? (
        <p className="sub2 search-limit">{t("search.chats.limit", { count: listedChatsLimit })}</p>
      ) : null}
    </>
  );
}

function RecentItems({ kind }: { kind: Exclude<KindFilter, "all" | "conversation"> }) {
  const shortcuts = useDriveShortcuts();
  if (shortcuts.error) return <ErrorState error={shortcuts.error} onRetry={() => void shortcuts.refetch()} />;
  if (!shortcuts.data) return <RowsSkeleton />;
  const groups = openedGroups(shortcuts.data.recent, kind, Date.now());
  if (groups.length === 0) return <NothingRecent title="search.recent.none" hint="drive.search.hint" />;
  return <RecentGroups groups={groups} lines={null} />;
}

function RecentOfAll({ hasDrive }: { hasDrive: boolean }) {
  const chats = useListedConversations();
  const shortcuts = useDriveShortcuts();
  const links = useDriveLinks(hasDrive);
  const lines = useLastLines();
  const opened = shortcuts.data?.recent ?? [];
  if (chats.error && !chats.data && opened.length === 0) {
    return <ErrorState error={chats.error} onRetry={() => void chats.refetch()} />;
  }
  if (chats.isLoading || shortcuts.isLoading) return <RowsSkeleton />;
  const groups = recentGroups(chats.data ?? [], opened, links.data ?? [], Date.now());
  if (groups.length === 0) {
    return <NothingRecent title="search.title" hint={hasDrive ? "drive.search.hint" : "search.hint"} />;
  }
  return <RecentGroups groups={groups} lines={lines} />;
}

export function Recents({ kind, hasDrive }: { kind: KindFilter; hasDrive: boolean }) {
  if (kind === "conversation") return <RecentChats />;
  if (kind === "all" || !hasDrive) return <RecentOfAll hasDrive={hasDrive} />;
  return <RecentItems kind={kind} />;
}
