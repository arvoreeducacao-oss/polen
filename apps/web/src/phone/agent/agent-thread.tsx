import { CheckIcon, ChecksIcon } from "@phosphor-icons/react";
import { useMemo, useState, type ReactNode } from "react";
import {
  agentBubbles,
  type AgentDone,
  type AgentMailExchange,
  type AgentNote,
  type AgentSource,
  type AgentSubject,
  type Approval,
  type Message,
} from "@polen/shared";
import { Markdown, MarkdownLinks } from "../../components/markdown.tsx";
import { AssistantMessage, Working } from "../../components/message-view.tsx";
import { StepPeopleContext } from "../../components/step-people.ts";
import { formatMessageTime, useI18n } from "../../lib/i18n.tsx";
import { chatMessage, showsToPerson, type Receipt, type ThreadItem } from "../../screens/agents/personal/model.ts";
import { MailRead } from "../../screens/agents/personal/subject-mail.tsx";
import { useAgentThread } from "../../screens/agents/personal/use-agent-thread.tsx";
import { PhoneSteps } from "../chat/steps.tsx";
import { UserTurn } from "../chat/user-turn.tsx";
import { PhoneRoom } from "../room.tsx";
import { PhoneListError } from "../states.tsx";
import { feel } from "../touch.ts";
import { AgentAsk, ReviewSheet } from "./agent-ask.tsx";
import { AgentDock } from "./agent-dock.tsx";
import { DockSkeleton, HeardSkeleton } from "./agent-loading.tsx";
import { useAtTop } from "./agent-top.tsx";
import { AnsweredCard, DoneAlone, KeptTheme, type UndoDone } from "./done-alone.tsx";
import { HeardBubble } from "./heard-bubble.tsx";
import { BoxSkeleton } from "./inside-loading.tsx";
import { timeBreaks } from "./time-breaks.ts";
import "../chat/chat.css";
import "../../screens/agents/personal/personal-agent.css";
import "./agent.css";

type Chat = ReturnType<typeof useAgentThread>;

function PersonTurn({ chat, message }: { chat: Chat; message: Message }) {
  const { t } = useI18n();
  const emoji = chat.reactions.get(message.id);
  const waits = chat.queued.has(message.id);
  const mark: Receipt | null = !waits && chat.receipt?.messageId === message.id ? chat.receipt : null;
  return (
    <UserTurn message={message}>
      {emoji ? (
        <span className="ph-said-react pa-emoji" role="img" aria-label={t("personalAgent.reacted", { emoji })}>
          {emoji}
        </span>
      ) : null}
      {waits ? (
        <div className="ph-said-meta" data-el="queued">
          <span>{t("personalAgent.queue.waiting")}</span>
          <button
            type="button"
            className="ph-section-go"
            onClick={() => {
              feel("tap");
              void chat.unqueue(message.id);
            }}
          >
            {t("personalAgent.queue.remove")}
          </button>
        </div>
      ) : null}
      {chat.unqueueFailed === message.id ? (
        <p className="ph-said-meta wrong" role="alert">
          {t("personalAgent.queue.failed")}
        </p>
      ) : null}
      {mark ? (
        <div className="ph-said-meta" data-el="receipt">
          {mark.seen ? (
            <ChecksIcon size={16} weight="bold" aria-hidden="true" />
          ) : (
            <CheckIcon size={14} weight="bold" aria-hidden="true" />
          )}
          {t(mark.seen ? "personalAgent.receipt.seen" : "personalAgent.receipt.sent")}
        </div>
      ) : null}
    </UserTurn>
  );
}

function AgentTurn({ chat, message, mail }: { chat: Chat; message: Message; mail: AgentMailExchange | null }) {
  const { locale } = useI18n();
  const shown = chatMessage(message);
  const bubbles = agentBubbles(message);
  const time = formatMessageTime(locale, shown.finishedAt ?? shown.createdAt);
  const wrapText = (nth: number, text: ReactNode) => {
    const bubble = bubbles[nth];
    if (!bubble?.text.trim()) return text;
    const at = { messageId: message.id, bubbleId: bubble.id };
    const reaction = chat.bubbleReactions.find(
      (entry) => entry.messageId === at.messageId && entry.bubbleId === at.bubbleId,
    );
    return (
      <HeardBubble
        key={bubble.id}
        bubble={bubble}
        time={time}
        reaction={reaction?.emoji ?? null}
        onReact={(emoji) => chat.react({ ...at, emoji })}
        onReply={() => chat.reply({ ...at, text: bubble.text })}
      >
        {text}
      </HeardBubble>
    );
  };
  const retries = message.id === chat.lastAssistantId && !chat.data?.running;
  return (
    <div className="ph-heard-turn">
      <AssistantMessage
        message={shown}
        compact
        wrapText={wrapText}
        steps={<PhoneSteps message={shown} />}
        onRetry={retries ? () => chat.retry(message.id) : undefined}
      />
      {mail && message.id === chat.lastShownId && shown.status !== "streaming" ? <MailRead exchange={mail} /> : null}
    </div>
  );
}

function Item({
  item,
  chat,
  mail,
  undo,
}: {
  item: ThreadItem;
  chat: Chat;
  mail: AgentMailExchange | null;
  undo: UndoDone;
}) {
  const { t, locale } = useI18n();
  switch (item.kind) {
    case "started":
      return (
        <p className="ph-when" data-el="run-start">
          {formatMessageTime(locale, item.at)} · {t("personalAgent.run.start", { title: item.title })}
        </p>
      );
    case "user":
      return <PersonTurn chat={chat} message={item.message} />;
    case "assistant":
      return <AgentTurn chat={chat} message={item.message} mail={mail} />;
    case "note":
      return (
        <div className="ph-heard ph-agent-note" data-el="subject-note">
          <div className="ph-heard-bubble">
            <Markdown text={item.note.text} />
          </div>
        </div>
      );
    case "theme":
      return <KeptTheme entry={item.entry} undo={undo} />;
    case "did":
      return <DoneAlone done={item.done} undo={undo} />;
  }
}

export type AgentRoom = {
  parent?: string;
  top?: (collapsed: boolean) => ReactNode;
  lead?: ReactNode;
  act?: (shown: boolean) => ReactNode;
  title?: (scrolled: boolean) => ReactNode;
  actions?: ReactNode;
  over?: ReactNode;
};

export function PhoneAgentThread({
  conversationId,
  subjects,
  briefTime,
  notes,
  done,
  approvalIds,
  sources,
  mail = null,
  placeholder,
  emptyText,
  undo,
  offline,
  start,
  room,
  after,
}: {
  conversationId: string;
  subjects: AgentSubject[];
  briefTime: string;
  notes: AgentNote[];
  done: AgentDone[];
  approvalIds: ReadonlySet<string>;
  sources: AgentSource[];
  mail?: AgentMailExchange | null;
  placeholder: string;
  emptyText: string;
  undo: UndoDone;
  offline: boolean;
  start?: "bottom" | "top";
  room: AgentRoom;
  after?: (state: { idle: boolean; empty: boolean }) => ReactNode;
}) {
  const { t, locale } = useI18n();
  const chat = useAgentThread({ conversationId, subjects, notes, done, approvalIds, sources, mail, start });
  const { conversation, data, waiting, scroller } = chat;
  const atTop = useAtTop(scroller, data ? data.conversation.id : null);
  const [review, setReview] = useState<Approval | null>(null);
  const items = useMemo(
    () => chat.items.filter((item) => item.kind !== "assistant" || showsToPerson(chatMessage(item.message))),
    [chat.items],
  );
  const breaks = useMemo(() => timeBreaks(items), [items]);
  const { top, lead, act, title, ...rest } = room;
  const frame = {
    ...rest,
    ...(top ? { top: top(chat.away && !atTop) } : { title: title?.(!atTop) }),
    className: "ph-agent",
  };
  const led = lead ? <div className="ph-lead">{lead}</div> : null;
  const ledAlone = led ? <div className="ph-thread ph-lead-alone">{led}</div> : null;

  if (conversation.isLoading)
    return (
      <PhoneRoom {...frame} dock={top ? <DockSkeleton /> : <BoxSkeleton />}>
        <p className="sr-only" role="status">
          {t("phoneScreens.agent.loading")}
        </p>
        {ledAlone}
        <HeardSkeleton />
      </PhoneRoom>
    );
  if (conversation.error || !data)
    return (
      <PhoneRoom {...frame}>
        {ledAlone}
        <PhoneListError
          error={conversation.error}
          title={t("phoneScreens.agent.failed")}
          text={t("phoneScreens.agent.failedHelp")}
          onRetry={() => conversation.refetch()}
        />
      </PhoneRoom>
    );

  const answersFor = (approval: Approval) => ({
    onDecided: (decision: Parameters<Chat["onDecided"]>[1]) => chat.onDecided(approval, decision),
    onReacted: (reaction: Parameters<Chat["onReacted"]>[1]) => chat.onReacted(approval, reaction),
    onRedraft: chat.onRedraft,
  });
  const acts = atTop && !(chat.away && waiting.length > 0);
  const last = items.at(-1);
  const idle = waiting.length === 0 && !data.running && last?.kind !== "user";
  const empty = items.length === 0 && waiting.length === 0;
  return (
    <PhoneRoom
      {...frame}
      scroller={scroller}
      refreshes={!offline}
      dock={
        <AgentDock
          chat={chat}
          offline={offline}
          placeholder={placeholder}
          barred={top !== undefined}
          act={act?.(acts)}
          acting={act !== undefined && acts}
        />
      }
    >
      <StepPeopleContext.Provider value={chat.people}>
        <MarkdownLinks renderSubject={chat.renderSubject} channels={chat.channels}>
          <div
            className="ph-thread ph-agent-thread"
            data-led={led !== null}
            ref={chat.thread}
            onClick={chat.followLink}
            data-el="messages"
          >
            {led}
            {empty ? <p className="ph-thread-empty">{emptyText}</p> : null}
            {items.map((item) => (
              <div key={item.id}>
                {breaks.has(item.id) ? <p className="ph-when">{formatMessageTime(locale, item.at)}</p> : null}
                <Item item={item} chat={chat} mail={mail} undo={undo} />
              </div>
            ))}
            {chat.reactFailed ? (
              <p className="ph-error" role="alert">
                {t("personalAgent.bubble.failed")}
              </p>
            ) : null}
            {undo.error ? (
              <p className="ph-error" role="alert">
                {undo.error}
              </p>
            ) : null}
            {chat.thinking ? (
              <div className="ph-heard">
                <div className="ph-heard-bubble">
                  <Working label={t("chat.thinking")} />
                </div>
              </div>
            ) : null}
            {chat.reacted.map((card) => (
              <AnsweredCard key={card.approval.id} card={card} briefTime={briefTime} />
            ))}
            {after?.({ idle, empty })}
            {waiting.length > 0 ? (
              <div className="ph-asks">
                {waiting.map((approval) => (
                  <AgentAsk
                    key={approval.id}
                    approval={approval}
                    sources={sources}
                    offline={offline}
                    onReview={() => setReview(approval)}
                    onWrite={() => chat.dock.current?.querySelector("textarea")?.focus()}
                    {...answersFor(approval)}
                  />
                ))}
              </div>
            ) : null}
          </div>
        </MarkdownLinks>
      </StepPeopleContext.Provider>
      {review ? (
        <ReviewSheet
          key={review.id}
          approval={review}
          sources={sources}
          offline={offline}
          settled={!waiting.some((approval) => approval.id === review.id)}
          onClose={() => setReview(null)}
          {...answersFor(review)}
        />
      ) : null}
    </PhoneRoom>
  );
}
