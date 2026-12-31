import { useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef, useState, type MouseEvent } from "react";
import { useNavigate } from "react-router";
import {
  agentVoicePath,
  autoSelection,
  unansweredPersonMessages,
  type AgentCardReaction,
  type AgentDone,
  type AgentMailExchange,
  type AgentNote,
  type AgentSource,
  type AgentSubject,
  type Approval,
  type ApprovalDecision,
} from "@polen/shared";
import { approvalHeading, pendingApprovals } from "../../../components/approval-card.tsx";
import type { ComposerSubmit } from "../../../components/composer.tsx";
import type { SubjectLinkRenderer } from "../../../components/markdown.tsx";
import { channelLinks } from "../../../components/text-links.ts";
import { ApiError, api } from "../../../lib/api.ts";
import { rememberSentMessages, useConversation } from "../../../lib/conversation-stream.ts";
import type { useI18n } from "../../../lib/i18n.tsx";
import { keys } from "../../../lib/queries.ts";
import { useStickToBottom } from "../../../lib/stick-to-bottom.ts";
import { pendingApprovalsKey, usePendingApprovals } from "../../approvals/pending.ts";
import { useAgentVoice } from "../voice/api.ts";
import type { QuotedBubble } from "./agent-bubble.tsx";
import { personalAgentApi, personalAgentKeys, useBubbleReactions } from "./api.ts";
import { agentReactions, chatMessage, latestReceipt, showsToPerson, threadItems, worksOnItsOwn } from "./model.ts";
import { SubjectIcon } from "./subject-icon.tsx";

const typingPingMs = 2000;

export type ReactedCard = { approval: Approval; reaction: AgentCardReaction; at: string; clicked?: boolean };

export type AgentThreadInput = {
  conversationId: string;
  subjects: AgentSubject[];
  notes: AgentNote[];
  done: AgentDone[];
  approvalIds: ReadonlySet<string>;
  sources: AgentSource[];
  mail: AgentMailExchange | null;
  start?: "bottom" | "top";
};

export function approvalName(approval: Approval, t: ReturnType<typeof useI18n>["t"]): string {
  const heading = approvalHeading(approval, t);
  return heading.subtitle ?? heading.title;
}

export function isBusyError(error: unknown): boolean {
  return error instanceof ApiError && error.status === 409;
}

export function useAgentThread({
  conversationId,
  subjects,
  notes,
  done,
  approvalIds,
  sources,
  mail,
  start,
}: AgentThreadInput) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const conversation = useConversation(conversationId);
  const agentVoice = useAgentVoice();
  const pending = usePendingApprovals(3000);
  const scroller = useRef<HTMLDivElement>(null);
  const thread = useRef<HTMLDivElement>(null);
  const [decided, setDecided] = useState<Set<string>>(() => new Set());
  const [draft, setDraft] = useState<{ key: number; text: string }>({ key: 0, text: "" });
  const [reacted, setReacted] = useState<ReactedCard[]>([]);
  const [quote, setQuote] = useState<QuotedBubble | null>(null);
  const { reactions: bubbleReactions, react, failed: reactFailed } = useBubbleReactions(conversationId);
  const dock = useRef<HTMLDivElement>(null);
  const lastTyping = useRef(0);
  const data = conversation.data;
  const { away, scrollToBottom } = useStickToBottom(scroller, thread, data ? data.conversation.id : null, start);
  const items = useMemo(() => threadItems(data?.messages ?? [], notes, done), [data?.messages, notes, done]);
  const reactions = useMemo(() => agentReactions(data?.messages ?? []), [data?.messages]);
  const receipt = useMemo(
    () => latestReceipt(data?.messages ?? [], data?.running ?? false),
    [data?.messages, data?.running],
  );
  const queued = useMemo(
    () => new Set(data?.running ? unansweredPersonMessages(data.messages).map((message) => message.id) : []),
    [data?.messages, data?.running],
  );
  const [unqueueFailed, setUnqueueFailed] = useState<string | null>(null);
  const waiting = useMemo(
    () =>
      pendingApprovals(pending.data ?? [], data?.approvals ?? [], decided).filter(
        (approval: Approval) => approval.conversationId === conversationId || approvalIds.has(approval.id),
      ),
    [pending.data, data?.approvals, decided, conversationId, approvalIds],
  );
  const subjectsById = useMemo(() => new Map(subjects.map((subject) => [subject.id, subject])), [subjects]);
  const channels = useMemo(
    () => channelLinks([...sources, ...subjects.flatMap((subject) => subject.sources)]),
    [sources, subjects],
  );
  const renderSubject = useMemo<SubjectLinkRenderer>(
    () =>
      ({ subjectId, href, children }) => {
        const subject = subjectsById.get(subjectId);
        return (
          <a className="pa-chip" href={href} data-subject-link="">
            {subject ? <SubjectIcon icon={subject.icon} size={12} /> : null}
            {children}
          </a>
        );
      },
    [subjectsById],
  );

  const followLink = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target instanceof Element ? event.target.closest("a[data-subject-link]") : null;
    if (!target || event.metaKey || event.ctrlKey || event.shiftKey) return;
    const href = target.getAttribute("href");
    if (!href) return;
    event.preventDefault();
    navigate(href);
  };

  const submit = async (input: ComposerSubmit) => {
    scrollToBottom();
    const answered = quote;
    setQuote(null);
    const sent = await api
      .send(conversationId, {
        text: input.text,
        model: { ...autoSelection },
        origin: input.origin,
        attachmentIds: input.attachments.map((attachment) => attachment.id),
        ...(answered ? { quote: { messageId: answered.messageId, bubbleId: answered.bubbleId } } : {}),
      })
      .catch((error: unknown) => {
        setQuote((current) => current ?? answered);
        throw error;
      });
    rememberSentMessages(client, conversationId, sent);
    void client.invalidateQueries({ queryKey: personalAgentKeys.all });
  };

  const reply = (bubble: QuotedBubble) => {
    setQuote(bubble);
    requestAnimationFrame(() => dock.current?.querySelector("textarea")?.focus());
  };

  const typing = () => {
    if (!receipt || receipt.seen) return;
    const now = Date.now();
    if (now - lastTyping.current < typingPingMs) return;
    lastTyping.current = now;
    void personalAgentApi.typing(conversationId).catch(() => undefined);
  };

  const unqueue = (messageId: string) => {
    setUnqueueFailed(null);
    return api.unqueue(conversationId, messageId).catch(() => setUnqueueFailed(messageId));
  };

  const settle = (approval: Approval) => {
    setDecided((current) => new Set(current).add(approval.id));
    void client.invalidateQueries({ queryKey: pendingApprovalsKey });
    void client.invalidateQueries({ queryKey: personalAgentKeys.all });
  };

  const onDecided = (approval: Approval, decision: ApprovalDecision) => {
    if (decision !== "deny")
      setReacted((current) => [...current, { approval, reaction: "ok", at: new Date().toISOString(), clicked: true }]);
    settle(approval);
  };

  const onReacted = (approval: Approval, reaction: AgentCardReaction) => {
    setReacted((current) => [...current, { approval, reaction, at: new Date().toISOString() }]);
    settle(approval);
  };

  const messages = data?.messages ?? [];
  const running = data?.running ?? false;
  const lastAssistant = messages.findLast((message) => message.role === "assistant");
  const own = running && worksOnItsOwn(messages);

  return {
    conversation,
    data,
    items,
    reactions,
    receipt,
    queued,
    unqueue,
    unqueueFailed,
    waiting,
    reacted,
    onDecided,
    onReacted,
    draft,
    onRedraft: (prefix: string) => setDraft((current) => ({ key: current.key + 1, text: prefix })),
    quote,
    clearQuote: () => setQuote(null),
    reply,
    bubbleReactions,
    react,
    reactFailed,
    renderSubject,
    channels,
    followLink,
    submit,
    typing,
    people: (id: string) => (mail?.threadId === id ? mail.received?.name || mail.sent?.name || null : null),
    own,
    thinking: running && !own && lastAssistant?.status !== "streaming",
    lastAssistantId: lastAssistant?.id,
    lastShownId: items.findLast((item) => item.kind === "assistant" && showsToPerson(chatMessage(item.message)))?.id,
    retry: (messageId: string) =>
      void api
        .retry(conversationId, messageId)
        .then(() => client.invalidateQueries({ queryKey: keys.conversation(conversationId) })),
    stop: () => void api.stop(conversationId),
    voicePath: agentVoice.data?.voice.available ? agentVoicePath : undefined,
    scroller,
    thread,
    dock,
    away,
    scrollToBottom,
  };
}
