import { ArrowDownIcon, CheckIcon, ChecksIcon } from "@phosphor-icons/react";
import { CheckCircleIcon } from "../../../components/icons.tsx";
import { useState, type ReactNode } from "react";
import {
  agentBubbles,
  type AgentDone,
  type AgentNote,
  type AgentMailExchange,
  type AgentSource,
  type AgentSubject,
} from "@polen/shared";
import { Composer } from "../../../components/composer.tsx";
import { Markdown, MarkdownLinks } from "../../../components/markdown.tsx";
import { AssistantMessage, MessageTime, UserMessage, Working } from "../../../components/message-view.tsx";
import { ComposerSkeleton, ErrorState, LoadingNote, ThreadSkeleton } from "../../../components/states.tsx";
import { formatMessageTime, useI18n } from "../../../lib/i18n.tsx";
import { AgentBubble, ReplyingTo } from "./agent-bubble.tsx";
import { AgentApprovalCard } from "./agent-approval-card.tsx";
import { ReactedBadge } from "./card-reactions.tsx";
import { chatMessage, showsToPerson } from "./model.ts";
import { StepPeopleContext } from "../../../components/step-people.ts";
import { MailRead } from "./subject-mail.tsx";
import { ThemeSaved } from "./themes.tsx";
import { approvalName, useAgentThread, type ReactedCard } from "./use-agent-thread.tsx";

function DidAlone({ done, onUndo }: { done: AgentDone[]; onUndo: (entry: AgentDone) => void }) {
  const { t, plural } = useI18n();
  const [open, setOpen] = useState(false);
  const live = done.filter((entry) => !entry.undoneAt);
  if (!open)
    return (
      <div className="pa-did" data-el="did-alone">
        <CheckCircleIcon size={15} weight="bold" aria-hidden="true" />
        <b>{plural("personalAgent.did", done.length)}</b>
        <button type="button" className="pa-did-open" onClick={() => setOpen(true)} data-el="undo">
          {t("personalAgent.didReview")}
        </button>
      </div>
    );
  return (
    <div className="pa-did-box" data-el="did-alone-open">
      <div className="pa-did-box-head">
        <span>{plural("personalAgent.did", done.length)}</span>
        <button type="button" className="pa-did-open" onClick={() => setOpen(false)}>
          {t("personalAgent.didHide")}
        </button>
      </div>
      {done.map((entry) => (
        <div key={entry.id} className="pa-did-row">
          <CheckCircleIcon size={15} weight="bold" aria-hidden="true" />
          <span className="pa-did-text">{entry.text}</span>
          {entry.undoneAt ? (
            <span className="pa-did-undone">
              {t(entry.kind === "memory" ? "personalAgent.undoneMemory" : "personalAgent.undone")}
            </span>
          ) : (
            <button type="button" className="btn sm" onClick={() => onUndo(entry)} disabled={live.length === 0}>
              {t("personalAgent.undo")}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

function DecidedCard({ card, briefTime }: { card: ReactedCard; briefTime: string }) {
  const { t, locale } = useI18n();
  const text =
    card.reaction === "ok"
      ? t("personalAgent.card.decided.ok", { time: formatMessageTime(locale, card.at) })
      : card.reaction === "later"
        ? t("personalAgent.card.decided.later", { time: briefTime })
        : t("personalAgent.card.decided.no");
  return (
    <div className="pa-card-wrap" data-el="approval-decided">
      {card.clicked ? null : <ReactedBadge reaction={card.reaction} />}
      <div className="pa-did-row pa-card-did">
        <CheckCircleIcon size={15} weight="bold" aria-hidden="true" />
        <span className="pa-did-text">
          <b>{approvalName(card.approval, t)}</b> · {text}
        </span>
      </div>
    </div>
  );
}

export function AgentThread({
  conversationId,
  subjects,
  briefTime,
  notes,
  done,
  approvalIds,
  sources,
  mail = null,
  placeholder,
  header,
  emptyText,
  onUndo,
  undoError,
  proposal = null,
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
  header: ReactNode;
  emptyText: string;
  onUndo: (entry: AgentDone) => void;
  undoError: string | null;
  proposal?: ReactNode;
}) {
  const { t, locale } = useI18n();
  const {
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
    onRedraft,
    quote,
    clearQuote,
    reply,
    bubbleReactions,
    react,
    reactFailed,
    renderSubject,
    channels,
    followLink,
    submit,
    typing,
    people,
    own,
    thinking,
    lastAssistantId,
    lastShownId,
    retry,
    stop,
    voicePath,
    scroller,
    thread,
    dock,
    away,
    scrollToBottom,
  } = useAgentThread({ conversationId, subjects, notes, done, approvalIds, sources, mail });

  if (conversation.isLoading)
    return (
      <section className="pa-chat" aria-label={placeholder}>
        <LoadingNote />
        {header}
        <div className="scroll pa-scroll">
          <ThreadSkeleton className="pa-thread" />
        </div>
        <div className="col composer-dock pa-dock">
          <ComposerSkeleton placeholder={placeholder} tools={false} picker={false} />
        </div>
      </section>
    );
  if (conversation.error || !data)
    return (
      <section className="pa-chat" aria-label={placeholder}>
        <ErrorState error={conversation.error} onRetry={() => void conversation.refetch()} />
      </section>
    );

  return (
    <section className="pa-chat" aria-label={placeholder}>
      {header}
      <StepPeopleContext.Provider value={people}>
        <div className="scroll pa-scroll" ref={scroller}>
          <MarkdownLinks renderSubject={renderSubject} channels={channels}>
            <div className="pa-thread" ref={thread} onClick={followLink} data-el="messages">
              {items.length === 0 && waiting.length === 0 && !proposal ? <p className="pa-empty">{emptyText}</p> : null}
              {items.map((item) => {
                if (item.kind === "started")
                  return (
                    <div key={item.id} className="pa-run" data-el="run-start">
                      <span>
                        {formatMessageTime(locale, item.at)} · {t("personalAgent.run.start", { title: item.title })}
                      </span>
                    </div>
                  );
                if (item.kind === "user") {
                  const emoji = reactions.get(item.message.id);
                  const waits = queued.has(item.message.id);
                  const mark = !waits && receipt?.messageId === item.message.id ? receipt : null;
                  if (waits)
                    return (
                      <div key={item.id} className="pa-u queued" data-el="person-message-queued">
                        <UserMessage message={item.message} busy showTime={false} />
                        <div className="pa-meta-u" data-el="queued">
                          <MessageTime iso={item.message.createdAt} className="pa-msg-time" />
                          <span aria-hidden="true">·</span>
                          <span>{t("personalAgent.queue.waiting")}</span>
                          <button type="button" className="pa-did-open" onClick={() => void unqueue(item.message.id)}>
                            {t("personalAgent.queue.remove")}
                          </button>
                          {unqueueFailed === item.message.id ? (
                            <span className="help err" role="alert">
                              {t("personalAgent.queue.failed")}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    );
                  return (
                    <div key={item.id} className="pa-u" data-el="person-message">
                      <UserMessage message={item.message} busy={data.running} showTime={false} />
                      {emoji ? (
                        <span className="pa-u-react" role="img" aria-label={t("personalAgent.reacted", { emoji })}>
                          {emoji}
                        </span>
                      ) : null}
                      <div
                        className={mark?.seen ? "pa-meta-u seen" : "pa-meta-u"}
                        data-el={mark ? "receipt" : "person-time"}
                      >
                        <MessageTime iso={item.message.createdAt} className="pa-msg-time" />
                        {mark ? (
                          <>
                            <span aria-hidden="true">·</span>
                            {mark.seen ? (
                              <ChecksIcon size={13} weight="bold" aria-hidden="true" />
                            ) : (
                              <CheckIcon size={12} weight="bold" aria-hidden="true" />
                            )}
                            {t(mark.seen ? "personalAgent.receipt.seen" : "personalAgent.receipt.sent")}
                          </>
                        ) : null}
                      </div>
                    </div>
                  );
                }
                if (item.kind === "assistant") {
                  const shown = chatMessage(item.message);
                  if (!showsToPerson(shown)) return null;
                  const messageId = item.message.id;
                  const bubbles = agentBubbles(item.message);
                  const wrapText = (nth: number, text: ReactNode) => {
                    const bubble = bubbles[nth];
                    if (!bubble?.text.trim()) return text;
                    return (
                      <AgentBubble
                        key={bubble.id}
                        bubble={bubble}
                        reaction={
                          bubbleReactions.find((entry) => entry.messageId === messageId && entry.bubbleId === bubble.id)
                            ?.emoji ?? null
                        }
                        onReact={(emoji) => react({ messageId, bubbleId: bubble.id, emoji })}
                        onReply={() => reply({ messageId, bubbleId: bubble.id, text: bubble.text })}
                      >
                        {text}
                      </AgentBubble>
                    );
                  };
                  return (
                    <div key={item.id} className="pa-a">
                      <AssistantMessage
                        message={shown}
                        compact
                        wrapText={wrapText}
                        onRetry={
                          item.message.id === lastAssistantId && !data.running
                            ? () => retry(item.message.id)
                            : undefined
                        }
                      />
                      {mail && item.id === lastShownId && shown.status !== "streaming" ? (
                        <MailRead exchange={mail} />
                      ) : null}
                      {shown.status !== "streaming" ? (
                        <div className="pa-meta-a">
                          <MessageTime iso={shown.finishedAt ?? shown.createdAt} className="pa-msg-time" />
                        </div>
                      ) : null}
                    </div>
                  );
                }
                if (item.kind === "note")
                  return (
                    <div key={item.id} className="pa-note" data-el="subject-note">
                      <span className="pa-time">{formatMessageTime(locale, item.at)}</span>
                      <Markdown text={item.note.text} />
                    </div>
                  );
                if (item.kind === "theme")
                  return (
                    <ThemeSaved
                      key={item.id}
                      name={item.entry.text}
                      undone={item.entry.undoneAt !== null}
                      onUndo={() => onUndo(item.entry)}
                    />
                  );
                return <DidAlone key={item.id} done={item.done} onUndo={onUndo} />;
              })}
              {reactFailed ? (
                <p className="help err" role="alert">
                  {t("personalAgent.bubble.failed")}
                </p>
              ) : null}
              {undoError ? (
                <p className="help err" role="alert">
                  {undoError}
                </p>
              ) : null}
              {thinking ? <Working label={t("chat.thinking")} /> : null}
              {proposal}
              {reacted.map((card) => (
                <DecidedCard key={card.approval.id} card={card} briefTime={briefTime} />
              ))}
              {waiting.map((approval) => (
                <AgentApprovalCard
                  key={approval.id}
                  approval={approval}
                  sources={sources}
                  onDecided={(decision) => onDecided(approval, decision)}
                  onReacted={(reaction) => onReacted(approval, reaction)}
                  onRedraft={onRedraft}
                />
              ))}
            </div>
          </MarkdownLinks>
        </div>
      </StepPeopleContext.Provider>
      <div className="col composer-dock pa-dock">
        <button
          type="button"
          className="jump"
          data-visible={away}
          aria-hidden={!away}
          tabIndex={away ? 0 : -1}
          aria-label={t("chat.scrollToBottom")}
          title={t("chat.scrollToBottom")}
          onClick={scrollToBottom}
        >
          <ArrowDownIcon size={16} weight="bold" />
        </button>
        <div className="pa-composer" ref={dock} onInput={typing}>
          <Composer
            key={draft.key}
            picker={{ model: null, effort: null, compareWith: null }}
            onPickerChange={() => undefined}
            hidePicker
            hideTools
            ready
            initialText={draft.text}
            autoFocus={draft.key > 0}
            onSubmit={submit}
            quote={quote ? <ReplyingTo quote={quote} onClear={clearQuote} /> : undefined}
            running={data.running && !own}
            queuesWhileRunning
            onStop={stop}
            placeholder={placeholder}
            {...(voicePath ? { voicePath } : {})}
          />
        </div>
      </div>
    </section>
  );
}
