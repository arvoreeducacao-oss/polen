import { useEffect, useRef } from "react";
import type { Conversation, PersonalAgentState } from "@polen/shared";
import { useI18n } from "../lib/i18n.tsx";
import { useRecentConversations } from "../lib/queries.ts";
import { usePersonalAgent } from "../screens/agents/personal/api.ts";
import { useNeedsYou } from "./needs-you.ts";

export const recentsMessage = "tools-app-recents";

const kept = 30;
const minute = 60_000;

export type RecentForApp = { id: string; title: string; at: number; state?: "works" | "waits" };

type AgentForApp = Pick<PersonalAgentState, "status" | "homeConversationId" | "subjects" | "now">;

const at = (time: string) => Math.floor(Date.parse(time) / minute) * minute;

function agentRow(
  agent: AgentForApp,
  title: string,
  waiting: boolean,
  home: Conversation | undefined,
): RecentForApp | null {
  if (agent.status === "off" || !agent.homeConversationId) return null;
  const last = Math.max(home ? at(home.updatedAt) : 0, ...agent.subjects.map((subject) => at(subject.updatedAt)));
  const state = waiting ? "waits" : agent.now.length > 0 ? "works" : undefined;
  return { id: agent.homeConversationId, title, at: last, ...(state ? { state } : {}) };
}

export function recentsForApp(input: {
  conversations: readonly Conversation[];
  agent: AgentForApp | null;
  agentTitle: string;
  waiting: ReadonlySet<string>;
}): RecentForApp[] {
  const { conversations, agent, agentTitle, waiting } = input;
  const chats = conversations
    .filter((chat) => chat.kind === "chat" && !chat.incognito && !chat.archivedAt && chat.title.trim())
    .map((chat): RecentForApp => ({
      id: chat.id,
      title: chat.title,
      at: at(chat.updatedAt),
      ...(waiting.has(chat.id) ? { state: "waits" } : {}),
    }));
  const home = conversations.find((chat) => chat.id === agent?.homeConversationId);
  const own = agent ? agentRow(agent, agentTitle, waiting.has(agent.homeConversationId ?? ""), home) : null;
  return [...(own ? [own] : []), ...chats.filter((chat) => chat.id !== own?.id)]
    .sort((a, b) => b.at - a.at)
    .slice(0, kept);
}

export function useRecentsForApp() {
  const { t } = useI18n();
  const conversations = useRecentConversations().data;
  const agent = usePersonalAgent().data;
  const needs = useNeedsYou();
  const told = useRef("");
  useEffect(() => {
    const app = window.ReactNativeWebView;
    if (!app || !conversations) return;
    const items = recentsForApp({
      conversations,
      agent: agent ?? null,
      agentTitle: t("phoneScreens.needs.agent"),
      waiting: new Set(needs.map((item) => item.conversationId)),
    });
    const message = JSON.stringify({ type: recentsMessage, items });
    if (message === told.current) return;
    told.current = message;
    app.postMessage(message);
  }, [conversations, agent, needs, t]);
}
