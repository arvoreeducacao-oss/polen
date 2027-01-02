import {
  CaretLeftIcon,
  CheckCircleIcon,
  CodeIcon,
  HandIcon,
  PencilSimpleIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import { useState } from "react";
import { flushSync } from "react-dom";
import type { Approval, ApprovalDecision } from "@polen/shared";
import { alwaysChoice, approvalHeading, useDecision } from "../../components/approval-card.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { ChatIcon } from "../../components/icons.tsx";
import { OpenRow } from "../rows.tsx";
import { Sheet } from "../sheet.tsx";
import { feel } from "../touch.ts";
import { requestShape } from "./request-shape.ts";
import "./asks.css";

type Page = "answers" | "request";

function AnswersSheet({
  approval,
  title,
  first,
  onDecide,
  onWrite,
  onClose,
}: {
  approval: Approval;
  title: string;
  first: Page;
  onDecide: (decision: ApprovalDecision) => void;
  onWrite?: (() => void) | undefined;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [page, setPage] = useState<Page>(first);
  const always = alwaysChoice(approval);
  const onRequest = page === "request";
  return (
    <Sheet
      title={onRequest ? t("phoneScreens.ask.request") : title}
      lead={
        onRequest && first === "answers" ? (
          <button
            type="button"
            className="ph-hit ph-sheet-back"
            aria-label={t("common.back")}
            onClick={() => {
              feel("tap");
              setPage("answers");
            }}
          >
            <CaretLeftIcon size={20} weight="bold" aria-hidden="true" />
          </button>
        ) : null
      }
      onClose={onClose}
    >
      {(close) =>
        onRequest ? (
          <pre className="ph-ask-raw" tabIndex={0}>
            {approval.detail}
          </pre>
        ) : (
          <>
            {approval.sessionAllowed ? (
              <OpenRow
                acts
                icon={ChatIcon}
                label={t("approval.allowSession")}
                line={t("phoneScreens.ask.sessionHelp")}
                onOpen={() => {
                  close();
                  onDecide("allow_session");
                }}
              />
            ) : null}
            {approval.alwaysAllowed ? (
              <OpenRow
                acts
                icon={CheckCircleIcon}
                label={t(always.label, always.vars)}
                line={t(always.help)}
                onOpen={() => {
                  close();
                  onDecide("allow_always");
                }}
              />
            ) : null}
            {onWrite ? (
              <OpenRow
                acts
                icon={PencilSimpleIcon}
                label={t("approval.denyWhy")}
                line={t("phoneScreens.ask.whyHelp")}
                onOpen={() => {
                  flushSync(close);
                  onWrite();
                  onDecide("deny");
                }}
              />
            ) : null}
            {approval.detail.trim() ? (
              <OpenRow
                icon={CodeIcon}
                label={t("phoneScreens.ask.request")}
                line={t("phoneScreens.ask.requestHelp")}
                onOpen={() => setPage("request")}
              />
            ) : null}
          </>
        )
      }
    </Sheet>
  );
}

export function AskCard({
  approval,
  send,
  onDecided,
  onWrite,
}: {
  approval: Approval;
  send?: (decision: ApprovalDecision) => Promise<unknown>;
  onDecided?: (decision: ApprovalDecision) => void;
  onWrite?: () => void;
}) {
  const { t } = useI18n();
  const [sheet, setSheet] = useState<Page | null>(null);
  const { sending, failed, decide } = useDecision(approval, { send, onDecided });
  const heading = approvalHeading(approval, t);
  const shape = requestShape(approval.detail);
  const titleId = `${approval.id}-title`;
  const plain = approval.kind === "tool" || approval.kind === "publish";
  const open = (page: Page) => {
    feel("tap");
    setSheet(page);
  };
  const answer = async (decision: ApprovalDecision) => {
    const arrived = await decide(decision);
    feel(!arrived ? "wrong" : decision === "deny" ? "tap" : "done");
  };
  return (
    <section
      className="ph-ask"
      role="alertdialog"
      aria-labelledby={titleId}
      aria-busy={sending !== null}
      data-el="phone-ask"
    >
      <p className="ph-ask-top">
        <HandIcon size={18} weight="fill" aria-hidden="true" />
        {approval.source ? <span className="ph-grow ph-cut">{approval.source}</span> : null}
        <span>{t("phoneScreens.ask.waits")}</span>
      </p>
      <h2 id={titleId}>{heading.title}</h2>
      {heading.subtitle ? <p className="ph-ask-what">{heading.subtitle}</p> : null}
      {shape.text ? <p className={plain ? "ph-ask-text" : "ph-ask-text code"}>{shape.text}</p> : null}
      {shape.facts.length > 0 ? (
        <dl className="ph-ask-facts">
          {shape.facts.map((fact) => (
            <div key={fact.name}>
              <dt>{fact.name}</dt>
              <dd>{fact.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {shape.cut ? (
        <button type="button" className="ph-ask-link" onClick={() => open("request")}>
          {t("phoneScreens.ask.whole")}
        </button>
      ) : null}
      {!approval.sessionAllowed && !approval.alwaysAllowed ? (
        <p className="ph-ask-note">{t("approval.onceOnly")}</p>
      ) : null}
      {failed ? (
        <p className="ph-ask-failed" role="alert">
          <WarningCircleIcon size={18} weight="fill" aria-hidden="true" />
          {t("approval.failed")}
        </p>
      ) : null}
      <div className="ph-ask-acts">
        <button type="button" className="ph-bt" disabled={sending !== null} onClick={() => void answer("deny")}>
          {t("approval.deny")}
        </button>
        <button
          type="button"
          className="ph-bt go"
          disabled={sending !== null}
          onClick={() => void answer("allow_once")}
        >
          {t("approval.allowOnce")}
        </button>
      </div>
      <button
        type="button"
        className="ph-ask-link ph-ask-other"
        disabled={sending !== null}
        onClick={() => open("answers")}
      >
        {t("phoneScreens.ask.other")}
      </button>
      {sheet ? (
        <AnswersSheet
          approval={approval}
          title={heading.title}
          first={sheet}
          onDecide={(decision) => void answer(decision)}
          onWrite={onWrite}
          onClose={() => setSheet(null)}
        />
      ) : null}
    </section>
  );
}
