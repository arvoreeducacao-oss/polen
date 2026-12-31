import { ChatsCircleIcon } from "@phosphor-icons/react";
import type { Conversation } from "@polen/shared";
import { EmptyState, ErrorState, Loading } from "../../components/states.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { listedChatsLimit, useListedConversations } from "../../lib/queries.ts";
import { LocalResultRow } from "./search-result.tsx";

const noWords: readonly string[] = [];

export function ChatRows({ conversations }: { conversations: readonly Conversation[] }) {
  const { t } = useI18n();
  if (conversations.length === 0) {
    return (
      <EmptyState icon={<ChatsCircleIcon size={22} />} title={t("search.chats.emptyTitle")}>
        <p className="sub2">{t("search.chats.emptyBody", { newChat: t("nav.newChat") })}</p>
      </EmptyState>
    );
  }
  return (
    <>
      <div className="card list">
        {conversations.map((conversation) => (
          <LocalResultRow key={conversation.id} result={{ conversation, snippet: null }} words={noWords} />
        ))}
      </div>
      {conversations.length >= listedChatsLimit ? (
        <p className="sub2 search-more">{t("search.chats.limit", { count: listedChatsLimit })}</p>
      ) : null}
    </>
  );
}

export function ChatList() {
  const chats = useListedConversations();
  if (chats.data) return <ChatRows conversations={chats.data} />;
  if (chats.error) return <ErrorState error={chats.error} onRetry={() => void chats.refetch()} />;
  return <Loading />;
}
