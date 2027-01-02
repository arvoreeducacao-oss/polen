import { XIcon, type Icon } from "@phosphor-icons/react";
import {
  ArrowsClockwiseIcon,
  ArrowsOutSimpleIcon,
  CalendarBlankIcon,
  ChatCircleIcon,
  ClockIcon,
  EnvelopeSimpleIcon,
  HandIcon,
  LinkIcon,
  PencilSimpleIcon,
  ProhibitIcon,
  ThumbsUpIcon,
  WarningCircleIcon,
} from "../../components/icons.tsx";
import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { isOutsideReads, type AgentCardReaction, type AgentSource, type Approval } from "@polen/shared";
import { approvalHeading } from "../../components/approval-card.tsx";
import { offersChoices } from "../../components/choice-card.tsx";
import { isWritingStyleApproval, WritingStyleCard } from "../../components/writing-style-card.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { approvalDraft, type ApprovalDraft, type DraftKind } from "../../screens/agents/personal/model.ts";
import {
  kindLabel,
  primaryLabel,
  secondary,
  useAgentApproval,
  type AgentApprovalAnswers,
} from "../../screens/agents/personal/use-agent-approval.ts";
import { PhoneAsk } from "../asks/asks.tsx";
import { heldRowOf, ItemMenu, type HeldRow } from "../item-menu.tsx";
import { useRowTouch } from "../row-touch.ts";
import { OpenRow, SwitchRow } from "../rows.tsx";
import { Sheet } from "../sheet.tsx";
import { showToast } from "../toast.tsx";
import { feel } from "../touch.ts";
import { askTitle } from "./ask-title.ts";
import "../asks/asks.css";

function KindIcon({ kind }: { kind: DraftKind }) {
  const Shape =
    kind === "email"
      ? EnvelopeSimpleIcon
      : kind === "event"
        ? CalendarBlankIcon
        : kind === "message"
          ? ChatCircleIcon
          : HandIcon;
  return <Shape size={18} weight="fill" aria-hidden="true" />;
}

export function useAskTitle(approval: Approval, draft: ApprovalDraft): string {
  const { t } = useI18n();
  const title = askTitle(approval, draft, approvalHeading(approval, t));
  return "text" in title ? title.text : t(title.key, title.vars);
}

export function answersAsAgent(approval: Approval): boolean {
  return (
    approval.kind === "tool" &&
    !isOutsideReads(approval) &&
    !offersChoices(approval) &&
    !isWritingStyleApproval(approval)
  );
}

export function previewOf(draft: ApprovalDraft, approval: Approval): { lead: string | null; text: string | null } {
  const lead = draft.kind === "event" ? draft.when : draft.subject;
  const text = draft.body ?? (draft.fields.map((field) => `${field.label}: ${field.value}`).join("\n") || null);
  return lead || text || draft.to ? { lead, text } : { lead: null, text: approval.detail.trim() || null };
}

function AskFace({ approval, titleId, onOpen }: { approval: Approval; titleId?: string; onOpen?: () => void }) {
  const { t } = useI18n();
  const draft = approvalDraft(approval);
  const label = kindLabel[draft.kind];
  const title = useAskTitle(approval, draft);
  const { lead, text } = previewOf(draft, approval);
  return (
    <>
      <p className="ph-ask-top">
        <KindIcon kind={draft.kind} />
        <span className="ph-grow ph-cut">{label ? t(label) : approval.source}</span>
        <span>{t("personalAgent.card.waiting")}</span>
      </p>
      <h2 id={titleId}>{title}</h2>
      <button type="button" className="ph-ask-look" aria-haspopup="dialog" onClick={onOpen}>
        <span className="ph-ask-look-lead">
          <span className="ph-grow ph-cut">{lead ?? t("phoneScreens.ask.request")}</span>
          <ArrowsOutSimpleIcon size={16} weight="bold" aria-hidden="true" />
        </span>
        {text ? <span className="ph-ask-look-text">{text}</span> : null}
      </button>
    </>
  );
}

const reactions: { reaction: AgentCardReaction; icon: Icon }[] = [
  { reaction: "ok", icon: ThumbsUpIcon },
  { reaction: "later", icon: ClockIcon },
  { reaction: "no", icon: XIcon },
];

function AgentAskCard({
  approval,
  sources,
  offline,
  onReview,
  ...answers
}: {
  approval: Approval;
  sources: AgentSource[];
  offline: boolean;
  onReview: () => void;
} & AgentApprovalAnswers) {
  const { t } = useI18n();
  const { draft, sending, failed, allow, react } = useAgentApproval(approval, sources, answers);
  const [held, setHeld] = useState<HeldRow | null>(null);
  const touch = useRowTouch({ onHold: (row) => setHeld(heldRowOf(row)) });
  const busy = sending || offline;
  const titleId = `${approval.id}-title`;
  const answer = async (reaction: AgentCardReaction) => {
    const arrived = await react(reaction);
    feel(!arrived ? "wrong" : reaction === "ok" ? "done" : "tap");
  };
  const review = () => {
    feel("tap");
    onReview();
  };
  return (
    <>
      <section
        className="ph-ask ph-agent-ask"
        role="group"
        aria-labelledby={titleId}
        aria-busy={sending}
        {...touch}
        data-el="approval-card"
      >
        <AskFace approval={approval} titleId={titleId} onOpen={review} />
        {failed ? (
          <p className="ph-ask-failed" role="alert">
            <WarningCircleIcon size={18} weight="fill" aria-hidden="true" />
            {t("personalAgent.card.failed")}
          </p>
        ) : null}
        <div className="ph-ask-acts">
          <button
            type="button"
            className="ph-bt"
            disabled={busy}
            onClick={() => void answer("later")}
            data-el="approval-second"
          >
            {t("personalAgent.card.notNow")}
          </button>
          <button
            type="button"
            className="ph-bt go"
            disabled={busy}
            onClick={() => void allow().then((arrived) => feel(arrived ? "done" : "wrong"))}
            data-el="approval-primary"
          >
            {t(primaryLabel[draft.kind])}
          </button>
        </div>
      </section>
      {held ? (
        <ItemMenu
          label={t("personalAgent.react.label")}
          className="ph-heard-layer"
          row={held}
          lifted={
            <div className="ph-thread">
              <div className="ph-ask ph-agent-ask">
                <AskFace approval={approval} />
              </div>
            </div>
          }
          entries={reactions.map(({ reaction, icon }) => ({
            id: reaction,
            icon,
            label: t(`personalAgent.react.${reaction}`),
            disabled: busy,
            onSelect: () => void answer(reaction),
          }))}
          onClose={() => setHeld(null)}
        />
      ) : null}
    </>
  );
}

export function AgentAsk({
  approval,
  sources,
  offline,
  onReview,
  onWrite,
  ...answers
}: {
  approval: Approval;
  sources: AgentSource[];
  offline: boolean;
  onReview: () => void;
  onWrite: () => void;
} & AgentApprovalAnswers) {
  if (answersAsAgent(approval))
    return <AgentAskCard approval={approval} sources={sources} offline={offline} onReview={onReview} {...answers} />;
  if (isWritingStyleApproval(approval))
    return <WritingStyleCard approval={approval} onDecided={answers.onDecided} onAdjust={answers.onRedraft} />;
  return <PhoneAsk approval={approval} onDecided={answers.onDecided} onWrite={onWrite} />;
}

function Facts({ approval, draft }: { approval: Approval; draft: ApprovalDraft }) {
  const { t } = useI18n();
  const to = approval.place?.name || draft.to;
  const facts = [
    ...(to ? [{ label: t("personalAgent.card.to"), value: to }] : []),
    ...(draft.subject ? [{ label: t("personalAgent.card.subject"), value: draft.subject }] : []),
    ...(draft.when ? [{ label: t("personalAgent.card.when"), value: draft.when }] : []),
    ...draft.fields,
  ];
  if (facts.length === 0) return null;
  return (
    <dl className="ph-review-facts">
      {facts.map((fact) => (
        <div key={fact.label}>
          <dt>{fact.label}</dt>
          <dd>{fact.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function ReviewBody({
  approval,
  sources,
  offline,
  settled,
  close,
  ...answers
}: {
  approval: Approval;
  sources: AgentSource[];
  offline: boolean;
  settled: boolean;
  close: () => void;
} & AgentApprovalAnswers) {
  const { t } = useI18n();
  const { draft, from, always, setAlways, offersAlways, alwaysLabel, sending, failed, allow, refuse, react } =
    useAgentApproval(approval, sources, answers);
  useEffect(() => {
    if (settled) close();
  }, [settled, close]);
  const busy = sending || offline || settled;
  const bare = !draft.to && !draft.subject && !draft.body && draft.fields.length === 0;
  return (
    <>
      <Facts approval={approval} draft={draft} />
      {draft.body ? <div className="ph-review-text">{draft.body}</div> : null}
      {bare && approval.detail.trim() ? (
        <pre className="ph-ask-raw" tabIndex={0}>
          {approval.detail}
        </pre>
      ) : null}
      {from ? (
        <p className="ph-review-from">
          <LinkIcon size={16} weight="bold" aria-hidden="true" />
          {t("personalAgent.card.from", { source: from })}
        </p>
      ) : null}
      {offersAlways ? (
        <SwitchRow icon={ArrowsClockwiseIcon} label={t(alwaysLabel)} on={always} onChange={() => setAlways(!always)} />
      ) : null}
      {failed ? (
        <p className="ph-error" role="alert">
          {t("personalAgent.card.failed")}
        </p>
      ) : null}
      <button
        type="button"
        className="ph-bt go full"
        disabled={busy}
        onClick={() => void allow().then((arrived) => feel(arrived ? "done" : "wrong"))}
        data-el="review-primary"
      >
        {t(primaryLabel[draft.kind])}
      </button>
      <div className="ph-sheet-rows ph-review-more">
        <OpenRow
          acts
          icon={draft.kind === "event" ? CalendarBlankIcon : PencilSimpleIcon}
          label={t(
            draft.kind === "event"
              ? secondary.event.label
              : draft.kind === "other"
                ? "approval.denyWhy"
                : "phoneScreens.file.askChange",
          )}
          line={t("phoneScreens.agent.ask.changeHelp")}
          disabled={busy}
          onOpen={() => {
            flushSync(close);
            void refuse().then((arrived) => {
              if (arrived) return;
              feel("wrong");
              showToast({ text: t("personalAgent.card.failed") });
            });
          }}
        />
        <OpenRow
          acts
          icon={ProhibitIcon}
          label={t("phoneScreens.agent.ask.no")}
          line={t("phoneScreens.agent.ask.noHelp")}
          disabled={busy}
          onOpen={() => void react("no").then((arrived) => feel(arrived ? "tap" : "wrong"))}
        />
      </div>
    </>
  );
}

export function ReviewSheet({
  approval,
  settled,
  onClose,
  ...rest
}: {
  approval: Approval;
  sources: AgentSource[];
  offline: boolean;
  settled: boolean;
  onClose: () => void;
} & AgentApprovalAnswers) {
  const { t } = useI18n();
  const draft = approvalDraft(approval);
  const label = kindLabel[draft.kind];
  const title = useAskTitle(approval, draft);
  return (
    <Sheet
      title={label ? t(label) : title}
      sub={t("personalAgent.card.waiting")}
      className="ph-review"
      onClose={onClose}
    >
      {(close) => <ReviewBody approval={approval} settled={settled} close={close} {...rest} />}
    </Sheet>
  );
}
