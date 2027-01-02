import {
  ArrowBendUpLeftIcon,
  ArrowsClockwiseIcon,
  CaretDownIcon,
  CheckIcon,
  CoinsIcon,
  PaletteIcon,
  CopyIcon,
  CursorTextIcon,
  GitBranchIcon,
  SpeakerHighIcon,
  ThumbsDownIcon,
  ThumbsUpIcon,
  HourglassMediumIcon,
  PauseCircleIcon,
  ArrowsInSimpleIcon,
  PencilSimpleIcon,
  ProhibitIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import { ChatIcon } from "./icons.tsx";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Message, MessagePart, MessageVersions, ModelOption } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { elapsedParts, elapsedShowsAfterSeconds, useElapsedSeconds } from "../lib/elapsed.ts";
import { formatMessageFullTime, formatMessageTime, formatReset, useI18n } from "../lib/i18n.tsx";
import { useModels } from "../lib/queries.ts";
import { answerArtifacts, runningArtifactVersion } from "../lib/work-timeline.ts";
import { answerText, useAnswerFacts, useCopied, useReadAloud } from "./answer.ts";
import { healStreamingMarkdown, nextRevealLength } from "../lib/streaming.ts";
import { quoteExcerpt } from "./quote-excerpt.ts";
import { AssistantAttachment } from "../screens/analysis/attachment.tsx";
import { ArtifactPlace } from "../screens/drive/artifact-place.tsx";
import { ArtifactCard } from "../screens/work/artifacts/artifact-card.tsx";
import { CitedDriveCards } from "../screens/work/artifacts/cited-drive-cards.tsx";
import { ScreensCard } from "../screens/work/screens-panel.tsx";
import { McpAppCard } from "../screens/mcp-apps/mcp-app-card.tsx";
import { LiveViewCard } from "../screens/work/live-views/live-view-card.tsx";
import { LiveViewStateTag } from "../screens/work/live-views/live-view-chip.tsx";
import { WidgetCard } from "../screens/work/widgets/widget-card.tsx";
import { HiddenText, PastedNotice } from "../screens/personalize/vault/hidden-text.tsx";
import { WorkMessageTop, workHidesTool } from "../screens/work/message-extras.tsx";
import { MessageAttachments } from "./attachment-preview.tsx";
import { Markdown } from "./markdown.tsx";
import { MessageEditor, VersionNav } from "./message-versions.tsx";
import { OpenSettingsButton, opensSettings } from "./open-settings-button.tsx";
import { QuestionAnswers } from "./question-answers.tsx";
import { SkillUses } from "./skill-uses.tsx";
import { TurnHints, type TurnHintActions } from "./turn-hints.tsx";
import { useReducedMotion } from "./motion.tsx";
import { WorkSteps } from "./work-steps.tsx";
import { AutoChoice } from "./auto-choice.tsx";
import { Floating } from "./floating.tsx";
import { usePopover } from "../screens/work/shared/hooks.ts";

export function MessageTime({ iso, className = "msg-time" }: { iso: string; className?: string }) {
  const { locale } = useI18n();
  const short = formatMessageTime(locale, iso);
  if (!short) return null;
  return (
    <time className={className} dateTime={iso} title={formatMessageFullTime(locale, iso)}>
      {short}
    </time>
  );
}

export function UserMessage({
  message,
  onEdit,
  versions,
  onSelectVersion,
  busy = false,
  showTime = true,
}: {
  message: Message;
  onEdit?: (text: string) => Promise<void>;
  versions?: MessageVersions;
  onSelectVersion?: (index: number) => void;
  busy?: boolean;
  showTime?: boolean;
}) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  const text = message.parts
    .filter((part) => part.type === "text")
    .map((part) => (part.type === "text" ? part.text : ""));
  const quote = message.parts.find((part) => part.type === "quote");
  const attached = message.parts.flatMap((part) =>
    part.type === "attachment" ? [{ id: part.fileId, name: part.name, mime: part.mime, size: part.size }] : [],
  );
  if (editing && onEdit) {
    return (
      <div className="msg-u">
        <MessageEditor
          initial={text.join("\n")}
          onCancel={() => setEditing(false)}
          onSave={async (value) => {
            await onEdit(value);
            setEditing(false);
          }}
        />
      </div>
    );
  }
  return (
    <div className="msg-u">
      <div className="stack">
        <MessageAttachments files={attached} />
        {message.parts.map((part) =>
          part.type === "artifact_selection" ? (
            <span key={`${part.artifactId}:${part.version}`} className="att selection-att">
              <CursorTextIcon size={16} />
              <span className="name">{t("work.editable.selection", { label: part.label, title: part.title })}</span>
            </span>
          ) : part.type === "live_view_state" ? (
            <LiveViewStateTag key={`view:${part.viewId}`} label={part.label} />
          ) : null,
        )}
        {text.join("").trim() || quote ? (
          <div className="bubble">
            {quote ? (
              <div className={text.join("").trim() ? "bubble-quote answered" : "bubble-quote"} data-el="quote">
                <ArrowBendUpLeftIcon size={14} weight="bold" aria-hidden="true" />
                <span>{quoteExcerpt(quote.text)}</span>
              </div>
            ) : null}
            <HiddenText text={text.join("\n")} variant="message" />
          </div>
        ) : null}
        <PastedNotice conversationId={message.conversationId} text={text.join("\n")} />
        {onEdit || versions ? (
          <div className="msg-u-acts">
            {versions && onSelectVersion ? (
              <VersionNav versions={versions} onSelect={onSelectVersion} disabled={busy} />
            ) : null}
            {onEdit ? (
              <button
                className="ib msg-edit-button"
                aria-label={t("chat.edit")}
                onClick={() => setEditing(true)}
                disabled={busy}
              >
                <PencilSimpleIcon size={15} />
              </button>
            ) : null}
            {showTime ? <MessageTime iso={message.createdAt} /> : null}
          </div>
        ) : showTime ? (
          <div className="msg-u-meta">
            <MessageTime iso={message.createdAt} />
          </div>
        ) : null}
      </div>
    </div>
  );
}

function Elapsed({ since }: { since: number }) {
  const { t } = useI18n();
  const seconds = useElapsedSeconds(since);
  if (seconds < elapsedShowsAfterSeconds) return null;
  const parts = elapsedParts(seconds);
  return (
    <span className="elapsed num" aria-hidden="true">
      {parts.minutes > 0
        ? t("time.elapsedMinutes", { minutes: parts.minutes, seconds: String(parts.seconds).padStart(2, "0") })
        : t("time.elapsedSeconds", { seconds: parts.seconds })}
    </span>
  );
}

export function Working({ label, since }: { label: string; since?: number }) {
  const [mountedAt] = useState(() => Date.now());
  const start = since !== undefined && Number.isFinite(since) ? Math.min(since, mountedAt) : mountedAt;
  return (
    <div className="working" role="status">
      <span className="working-orb" aria-hidden="true" />
      <span className="shimmer-text">{label}</span>
      <Elapsed since={start} />
    </div>
  );
}

function useSmoothText(text: string): string {
  const reducedMotion = useReducedMotion();
  const [shown, setShown] = useState(text.length);
  const shownRef = useRef(text.length);
  const target = text.length;

  useEffect(() => {
    if (reducedMotion || document.hidden || shownRef.current >= target) {
      shownRef.current = target;
      setShown(target);
      return;
    }
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const next = nextRevealLength(shownRef.current, target, now - last);
      last = now;
      shownRef.current = next;
      setShown(next);
      if (next < target) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, reducedMotion]);

  return text.slice(0, Math.min(shown, target));
}

export function AnswerText({ text, live }: { text: string; live: boolean }) {
  const shown = useSmoothText(text);
  const revealing = live || shown.length < text.length;
  return (
    <div className={revealing ? "answer live" : "answer"}>
      <Markdown text={revealing ? healStreamingMarkdown(shown) : text} streaming={revealing} />
    </div>
  );
}

function CompactionNote({ part }: { part: Extract<MessagePart, { type: "compaction" }> }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  if (part.status === "failed") return null;
  if (part.status === "running") {
    return (
      <div className="row faint" style={{ gap: 8, margin: "4px 0 12px", fontSize: 13 }} role="status">
        <ArrowsInSimpleIcon size={15} />
        <span className="shimmer-text">{t("chat.compacting")}</span>
      </div>
    );
  }
  return (
    <div style={{ margin: "4px 0 12px" }} data-el="compaction">
      <button type="button" className="btn g sm" aria-expanded={open} onClick={() => setOpen((current) => !current)}>
        <ArrowsInSimpleIcon size={15} />
        {t("chat.compacted")}
        <CaretDownIcon size={13} />
      </button>
      {open && part.summary ? (
        <div className="faint" style={{ fontSize: 13.5, marginTop: 8 }}>
          <Markdown text={part.summary} streaming={false} />
        </div>
      ) : null}
    </div>
  );
}

export function ContextFullNotice({ onNewChat }: { onNewChat?: (() => void) | undefined }) {
  const { t } = useI18n();
  return (
    <div className="notice" style={{ margin: "4px 0 12px" }} data-el="context-full">
      <ChatIcon size={18} />
      <div className="nx">{t("chat.contextFull")}</div>
      {onNewChat ? (
        <button type="button" className="btn sm" onClick={onNewChat}>
          {t("nav.newChat")}
        </button>
      ) : null}
    </div>
  );
}

export function StepLimitNotice({ onContinue }: { onContinue?: (() => void) | undefined }) {
  const { t } = useI18n();
  return (
    <div className="notice" style={{ margin: "4px 0 12px" }} data-el="step-limit">
      <PauseCircleIcon size={18} />
      <div className="nx">{t("chat.stepLimit")}</div>
      {onContinue ? (
        <button type="button" className="btn sm" onClick={onContinue}>
          {t("chat.stepLimitContinue")}
        </button>
      ) : null}
    </div>
  );
}

function Notice({
  part,
  onContinue,
  onNewChat,
}: {
  part: Extract<MessagePart, { type: "notice" }>;
  onContinue?: (() => void) | undefined;
  onNewChat?: (() => void) | undefined;
}) {
  const { t, locale } = useI18n();
  if (part.code === "step_limit") return <StepLimitNotice onContinue={onContinue} />;
  if (part.code === "context_full") return <ContextFullNotice onNewChat={onNewChat} />;
  if (part.code === "limit_switched") {
    return (
      <div className="notice info" style={{ margin: "4px 0 12px" }}>
        <HourglassMediumIcon size={18} />
        <div className="nx" style={{ fontSize: 13 }}>
          {t("chat.limitSwitched", { from: part.fromLabel ?? "", to: part.toLabel ?? "" })}
          {part.resetsAt ? (
            <span className="muted"> {t("chat.limitResets", { time: formatReset(locale, part.resetsAt) })}</span>
          ) : null}
        </div>
      </div>
    );
  }
  if (part.code === "connection_switched") {
    return (
      <div className="notice info" style={{ margin: "4px 0 12px" }}>
        <ArrowsClockwiseIcon size={18} />
        <div className="nx" style={{ fontSize: 13 }}>
          {t("chat.connectionSwitched", { from: part.fromLabel ?? "", to: part.toLabel ?? "" })}
        </div>
      </div>
    );
  }
  if (part.code === "spend_warning") {
    return (
      <div className="notice" style={{ margin: "4px 0 12px" }}>
        <CoinsIcon size={18} />
        <div className="nx">
          {t("usage.spendWarningNotice", { spent: part.fromLabel ?? "", limit: part.toLabel ?? "" })}
        </div>
      </div>
    );
  }
  if (part.code === "design_model") {
    return (
      <div className="notice" style={{ margin: "4px 0 12px" }}>
        <PaletteIcon size={18} />
        <div className="nx">{t("chat.designModel", { model: part.toLabel ?? "" })}</div>
      </div>
    );
  }
  if (part.code === "refused") {
    return (
      <div className="notice" style={{ margin: "4px 0 12px" }}>
        <ProhibitIcon size={18} />
        <div className="nx">{t("chat.refused")}</div>
      </div>
    );
  }
  return null;
}

export type AssistantActions = {
  versions?: MessageVersions;
  onSelectVersion?: (index: number) => void;
  onRetry?: (model?: ModelOption) => void;
  onBranch?: () => void;
  onFeedback?: (feedback: "up" | "down" | null) => void;
  onContinue?: () => void;
  onNewChat?: () => void;
} & TurnHintActions;

function RetryWith({ onRetry }: { onRetry: (model?: ModelOption) => void }) {
  const { t } = useI18n();
  const models = useModels();
  const { open, setOpen, ref } = usePopover<HTMLSpanElement>();
  return (
    <span ref={ref} style={{ position: "relative" }}>
      <button
        className="btn g sm"
        aria-expanded={open}
        aria-label={t("chat.retryWith")}
        title={t("chat.retryWith")}
        onClick={() => setOpen((current) => !current)}
      >
        <ArrowsClockwiseIcon size={15} />
        <span className="wide-only">{t("chat.retryWith")}</span>
        <CaretDownIcon size={13} />
      </button>
      {open ? (
        <Floating
          anchor={ref}
          side="top"
          align="start"
          className="pop"
          style={{ width: 280, padding: 6, maxHeight: 320, overflowY: "auto", overscrollBehaviorY: "none" }}
        >
          {(models.data?.models ?? []).map((option) => (
            <button
              key={`${option.connectionId}:${option.modelId}`}
              className="menu-row"
              style={{ paddingLeft: 8 }}
              onClick={() => {
                setOpen(false);
                onRetry(option);
              }}
            >
              <span style={{ fontWeight: 500 }}>{option.label}</span>
              <span className="faint" style={{ fontSize: 12 }}>
                {models.data?.connections.find((connection) => connection.id === option.connectionId)?.label}
              </span>
            </button>
          ))}
        </Floating>
      ) : null}
    </span>
  );
}

function AnswerActions({
  message,
  versions,
  onSelectVersion,
  onRetry,
  onBranch,
  onFeedback,
}: { message: Message } & Pick<
  AssistantActions,
  "versions" | "onSelectVersion" | "onRetry" | "onBranch" | "onFeedback"
>) {
  const { t } = useI18n();
  const text = answerText(message);
  const { copied, copy } = useCopied(text);
  const { canRead, reading, toggleReading } = useReadAloud(text);
  const { modelName, usageText, metaText } = useAnswerFacts(message);
  const failed = message.status === "error";
  return (
    <div className="acts">
      {versions && onSelectVersion ? <VersionNav versions={versions} onSelect={onSelectVersion} /> : null}
      {text.trim() ? (
        <button className="ib" aria-label={copied ? t("common.copied") : t("chat.copy")} onClick={copy}>
          {copied ? <CheckIcon size={16} /> : <CopyIcon size={16} />}
        </button>
      ) : null}
      {onFeedback && !failed ? (
        <>
          <button
            className="ib"
            aria-label={t("chat.feedbackUp")}
            aria-pressed={message.feedback === "up"}
            onClick={() => onFeedback(message.feedback === "up" ? null : "up")}
          >
            <ThumbsUpIcon size={16} weight={message.feedback === "up" ? "fill" : "regular"} />
          </button>
          <button
            className="ib"
            aria-label={t("chat.feedbackDown")}
            aria-pressed={message.feedback === "down"}
            onClick={() => onFeedback(message.feedback === "down" ? null : "down")}
          >
            <ThumbsDownIcon size={16} weight={message.feedback === "down" ? "fill" : "regular"} />
          </button>
        </>
      ) : null}
      {onBranch && !failed ? (
        <button className="ib" aria-label={t("chat.branch")} title={t("chat.branch")} onClick={onBranch}>
          <GitBranchIcon size={16} />
        </button>
      ) : null}
      {canRead ? (
        <button
          className="ib"
          aria-label={reading ? t("chat.stopReading") : t("chat.readAloud")}
          aria-pressed={reading}
          onClick={toggleReading}
        >
          <SpeakerHighIcon size={16} weight={reading ? "fill" : "regular"} />
        </button>
      ) : null}
      {onRetry ? <RetryWith onRetry={onRetry} /> : null}
      {message.auto && modelName ? (
        <AutoChoice
          decision={message.auto}
          model={modelName}
          usage={[message.connectionLabel, usageText].filter(Boolean).join(" · ")}
          {...(onRetry ? { onRedo: (option: ModelOption) => onRetry(option) } : {})}
        />
      ) : (
        <span className="meta" title={message.model ? `${message.model.modelId} · ${metaText}` : metaText}>
          {modelName}
          {message.connectionLabel ? <span>· {message.connectionLabel}</span> : null}
          {usageText ? <span>· {usageText}</span> : null}
        </span>
      )}
      <MessageTime iso={message.finishedAt ?? message.createdAt} />
    </div>
  );
}

export function AssistantMessage({
  message,
  versions,
  onSelectVersion,
  onRetry,
  onBranch,
  onFeedback,
  onDismissHint,
  onAsk,
  onContinue,
  onNewChat,
  compact = false,
  errorShownBelow = false,
  wrapText,
  steps = <WorkSteps message={message} />,
  foot,
}: {
  message: Message;
  compact?: boolean;
  wrapText?: (nth: number, text: ReactNode) => ReactNode;
  errorShownBelow?: boolean;
  steps?: ReactNode;
  foot?: ReactNode;
} & AssistantActions) {
  const { t } = useI18n();
  const streaming = message.status === "streaming";
  const texts = message.parts.filter((part) => part.type === "text");
  const sources = message.parts.filter((part) => part.type === "source");
  const fullText = answerText(message);
  const failed = message.status === "error";
  const hasText = fullText.trim().length > 0;
  const limitNotice = message.parts.find((part) => part.type === "notice" && part.code === "limit_reached");
  const limitFrom = (limitNotice?.type === "notice" ? limitNotice.fromLabel : null) ?? message.connectionLabel;
  const errorText =
    message.errorCode === "limit_reached" && limitFrom
      ? t("chat.limitTitle", { from: limitFrom })
      : t(`chatError.${message.errorCode ?? "unknown"}` as MessageKey);
  const lastIndex = message.parts.length - 1;
  const lastPart = message.parts[lastIndex];
  const showsWork = message.parts.some(
    (part) =>
      (part.type === "tool" && !workHidesTool(part, message.parts)) ||
      (part.type === "reasoning" && part.text.trim()) ||
      part.type === "artifact",
  );
  const toolRunning = message.parts.some((part) => part.type === "tool" && part.status === "running");
  const showWorking = streaming && !showsWork && !toolRunning && !(lastPart?.type === "text" && lastPart.text.trim());
  const artifacts = answerArtifacts(message.parts);
  const lastScreens = new Map(
    message.parts.flatMap((part, index) => (part.type === "screens" ? [[part.itemId, index] as const] : [])),
  );

  if (failed && errorShownBelow && !hasText && !versions && message.parts.every((part) => part.type === "notice")) {
    return null;
  }

  return (
    <div className="msg-a" aria-busy={streaming}>
      <WorkMessageTop message={message} />
      {steps}
      {message.parts.map((part, index) => {
        if (part.type === "text") {
          const answer = <AnswerText key={index} text={part.text} live={streaming && index === lastIndex} />;
          return wrapText ? wrapText(texts.indexOf(part), answer) : answer;
        }
        if (part.type === "compaction") return <CompactionNote key={index} part={part} />;
        if (part.type === "notice")
          return (
            <Notice
              key={index}
              part={part}
              onContinue={streaming || compact ? undefined : onContinue}
              onNewChat={streaming || compact ? undefined : onNewChat}
            />
          );
        if (part.type === "artifact") {
          const artifact = artifacts.get(part.artifactId);
          if (!artifact || artifact.firstIndex !== index) return null;
          const changing = streaming ? runningArtifactVersion(message.parts, part.artifactId) : null;
          return (
            <ArtifactCard
              key={`artifact:${part.artifactId}`}
              artifactId={artifact.artifactId}
              version={changing ?? artifact.version}
              title={artifact.title}
              kind={artifact.kind}
              edits={artifact.edits}
              live={changing !== null}
              place={<ArtifactPlace artifactId={part.artifactId} />}
            />
          );
        }
        if (part.type === "screens") {
          return lastScreens.get(part.itemId) === index ? (
            <ScreensCard key={`screens:${part.itemId}`} part={part} live={streaming} />
          ) : null;
        }
        if (part.type === "live_view") {
          if (part.status === "dropped" || (part.status === "building" && !streaming)) return null;
          return (
            <LiveViewCard
              key={`live:${part.id}`}
              part={part}
              conversationId={message.conversationId}
              messageId={message.id}
              settled={!streaming}
            />
          );
        }
        if (part.type === "widget")
          return part.status === "building" && !streaming ? null : (
            <WidgetCard
              key={`widget:${part.id}`}
              part={part}
              place={streaming ? null : { conversationId: message.conversationId, messageId: message.id }}
            />
          );
        if (part.type === "attachment") return <AssistantAttachment key={index} part={part} />;
        if (part.type === "question_answers")
          return (
            <QuestionAnswers key={part.approvalId} part={part} onChange={streaming || compact ? undefined : onAsk} />
          );
        if (part.type === "tool" && opensSettings(part)) return <OpenSettingsButton key={index} part={part} />;
        if (part.type === "tool" && part.app) {
          return <McpAppCard key={part.app.id} app={part.app} conversationId={message.conversationId} />;
        }
        return null;
      })}
      {streaming ? null : <CitedDriveCards text={fullText} shown={new Set(artifacts.keys())} />}
      {showWorking ? <Working label={t("chat.thinking")} since={Date.parse(message.createdAt)} /> : null}
      {sources.length > 0 ? (
        <div className="sources">
          {sources.map((part, index) =>
            part.type === "source" ? (
              <a
                key={part.url}
                className="chip"
                href={part.url}
                target="_blank"
                rel="noopener noreferrer"
                title={part.url}
              >
                <span className="cite" style={{ margin: 0 }}>
                  {index + 1}
                </span>
                <span style={{ maxWidth: 180, overflow: "hidden", textOverflow: "ellipsis" }}>
                  {part.title || new URL(part.url).hostname}
                </span>
              </a>
            ) : null,
          )}
        </div>
      ) : null}
      <SkillUses parts={message.parts} />
      {failed && !errorShownBelow ? (
        <div className="notice error answer-error">
          <WarningCircleIcon size={18} />
          <div className="nx">{errorText}</div>
          {onRetry && !compact ? (
            <button type="button" className="btn sm" onClick={() => onRetry()}>
              <ArrowsClockwiseIcon size={14} />
              {t("chat.retry")}
            </button>
          ) : null}
        </div>
      ) : null}
      {message.status === "stopped" ? (
        <div className="faint" style={{ fontSize: 12.5 }}>
          {t("chat.stopped")}
        </div>
      ) : null}
      {!streaming && !compact && message.hints ? (
        <TurnHints hints={message.hints} onDismissHint={onDismissHint} onAsk={onAsk} />
      ) : null}
      {foot !== undefined ? (
        foot
      ) : compact ? null : streaming ? (
        <div className="acts acts-pending" aria-hidden="true" />
      ) : (
        <AnswerActions
          message={message}
          versions={versions}
          onSelectVersion={onSelectVersion}
          onRetry={onRetry}
          onBranch={onBranch}
          onFeedback={onFeedback}
        />
      )}
    </div>
  );
}
