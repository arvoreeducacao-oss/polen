import { ArrowLeftIcon, ArrowRightIcon, CheckIcon } from "@phosphor-icons/react";
import { EyeIcon, PencilSimpleIcon } from "./icons.tsx";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import type { AnswerQuestionsBody, Approval, ApprovalDecision, Question, QuestionAnswer } from "@polen/shared";
import { ApiError, api } from "../lib/api.ts";
import { useI18n } from "../lib/i18n.tsx";
import { registerWrittenAnswer } from "../lib/open-question.ts";
import {
  advance,
  answersBody,
  draftReady,
  draftSummary,
  goTo,
  hasPreviews,
  isLastStep,
  openOther,
  pickOption,
  previewDocument,
  shownPreview,
  skipBody,
  startFlow,
  writeOther,
  writtenBody,
  type QuestionFlow,
} from "./question-flow.ts";
import "./question-card.css";

type FailedReason = "failed" | "closed" | null;

export function QuestionForm({
  questions,
  previous,
  onAnswer,
  onCancel,
  writtenAnswerId,
}: {
  questions: Question[];
  previous?: QuestionAnswer[];
  onAnswer: (body: AnswerQuestionsBody) => Promise<void>;
  onCancel?: () => void;
  writtenAnswerId?: string;
}) {
  const { t, plural } = useI18n();
  const baseId = useId();
  const root = useRef<HTMLDivElement>(null);
  const [flow, setFlow] = useState<QuestionFlow>(() => startFlow(questions, previous));
  const [hovered, setHovered] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<FailedReason>(null);
  const flowRef = useRef(flow);
  flowRef.current = flow;
  const question = questions[flow.step];
  const draft = flow.drafts[flow.step];

  const submit = async (body: AnswerQuestionsBody): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    setFailed(null);
    try {
      await onAnswer(body);
      return true;
    } catch (error) {
      setFailed(error instanceof ApiError && error.status === 404 ? "closed" : "failed");
      return false;
    } finally {
      setBusy(false);
    }
  };
  const submitRef = useRef(submit);
  submitRef.current = submit;

  useEffect(() => {
    if (!writtenAnswerId) return;
    return registerWrittenAnswer(writtenAnswerId, async (text) => {
      if (!(await submitRef.current(writtenBody(flowRef.current, text)))) throw new Error("question_not_answered");
    });
  }, [writtenAnswerId]);

  useEffect(() => {
    const card = root.current;
    if (!card) return;
    const active = document.activeElement;
    const typing =
      active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement
        ? active.value.trim().length > 0
        : false;
    if (typing && !card.contains(active)) return;
    if (card.contains(active) && active instanceof HTMLTextAreaElement) return;
    const target =
      card.querySelector<HTMLElement>('[data-question-option][aria-checked="true"]') ??
      card.querySelector<HTMLElement>("[data-question-option]");
    target?.focus({ preventScroll: true });
    setHovered(null);
  }, [flow.step]);

  if (!question || !draft) return null;

  const total = questions.length;
  const last = isLastStep(flow);
  const ready = draftReady(draft);
  const multiple = question.multiple;
  const previews = hasPreviews(question);
  const preview = previews ? shownPreview(question, draft, hovered) : null;
  const previewOption = preview !== null ? question.options[preview] : undefined;
  const titleId = `${baseId}-title`;
  const otherKey = question.options.length + 1;

  const primary = (current: QuestionFlow = flow) => {
    if (busy || !draftReady(current.drafts[current.step])) return;
    if (isLastStep(current)) void submit(answersBody(current));
    else setFlow(advance(current));
  };

  const optionButtons = () => [...(root.current?.querySelectorAll<HTMLElement>("[data-question-option]") ?? [])];

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (busy || event.metaKey || event.ctrlKey || event.altKey) return;
    const target = event.target as HTMLElement;
    if (target instanceof HTMLTextAreaElement) {
      if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
        event.preventDefault();
        primary();
      }
      return;
    }
    const digit = /^[1-9]$/.test(event.key) ? Number(event.key) : null;
    if (digit !== null && digit <= otherKey) {
      event.preventDefault();
      if (digit === otherKey) setFlow(openOther(flow, question));
      else {
        setFlow(pickOption(flow, question, digit - 1));
        setHovered(digit - 1);
        optionButtons()[digit - 1]?.focus({ preventScroll: true });
      }
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const buttons = optionButtons();
      const at = buttons.indexOf(target);
      if (buttons.length === 0) return;
      event.preventDefault();
      const next = buttons[(at + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length];
      next?.focus({ preventScroll: true });
      const index = Number(next?.dataset.questionOption);
      if (Number.isInteger(index) && index < question.options.length) {
        setHovered(index);
        if (!multiple) setFlow(pickOption(flow, question, index));
      }
      return;
    }
    if (event.key === "Enter") {
      const option = target.closest<HTMLElement>("[data-question-option]");
      if (!option) return;
      event.preventDefault();
      const index = Number(option.dataset.questionOption);
      if (!multiple && Number.isInteger(index) && index < question.options.length)
        primary(pickOption(flow, question, index));
      else primary();
    }
  };

  const hint = multiple
    ? plural("question.picked", draft.picked.length + (draft.otherOpen && draft.other.trim() ? 1 : 0))
    : previews
      ? t("question.arrows")
      : t("question.keys", { last: otherKey });

  return (
    <div
      className="card approval-card question-card"
      ref={root}
      role="group"
      aria-labelledby={titleId}
      aria-busy={busy}
      onKeyDown={onKeyDown}
      data-el="question-card"
    >
      {total > 1 ? (
        <div className="question-steps" data-el="question-steps">
          {questions.map((item, index) => {
            const done = index < flow.step;
            const current = index === flow.step;
            return (
              <button
                key={item.header + index}
                type="button"
                className="question-step"
                data-state={done ? "done" : current ? "current" : "next"}
                aria-current={current ? "step" : undefined}
                disabled={!done || busy}
                onClick={() => setFlow(goTo(flow, index))}
              >
                {done ? <CheckIcon size={12} weight="bold" aria-hidden="true" /> : null}
                <span>{done ? draftSummary(item, flow.drafts[index]) : item.header}</span>
              </button>
            );
          })}
          <span className="sp" />
          <span className="question-count" data-el="question-count">
            {t("question.step", { current: flow.step + 1, total })}
          </span>
        </div>
      ) : null}
      <div className="question-title" id={titleId} data-el="question-title">
        {question.question}
      </div>
      {multiple ? <div className="question-hint-line">{t("question.pickMany")}</div> : null}
      <div className={previews ? "question-body with-preview" : "question-body"}>
        <div
          className="question-options"
          role={multiple ? "group" : "radiogroup"}
          aria-labelledby={titleId}
          onMouseLeave={() => setHovered(null)}
        >
          {question.options.map((option, index) => {
            const picked = draft.picked.includes(index);
            return (
              <button
                key={option.label}
                type="button"
                role={multiple ? "checkbox" : "radio"}
                aria-checked={picked}
                className="question-option"
                data-picked={picked}
                data-question-option={index}
                data-el={`question-option-${index + 1}`}
                disabled={busy}
                onClick={() => setFlow(pickOption(flow, question, index))}
                onMouseEnter={() => setHovered(index)}
                onFocus={() => setHovered(index)}
              >
                <span className={multiple ? "question-mark check" : "question-mark radio"} aria-hidden="true">
                  {multiple && picked ? <CheckIcon size={12} weight="bold" /> : null}
                </span>
                <span className="question-option-text">
                  <span className="question-option-label">
                    <span>{option.label}</span>
                    {option.recommended ? (
                      <span className="question-recommended" data-el="question-recommended">
                        {t("question.recommended")}
                      </span>
                    ) : null}
                  </span>
                  {option.description && !previews ? (
                    <span className="question-option-description">{option.description}</span>
                  ) : null}
                </span>
                <kbd className="question-key desktop-only">{index + 1}</kbd>
              </button>
            );
          })}
          {draft.otherOpen ? (
            <label className="question-option question-other open" data-picked="true">
              <PencilSimpleIcon size={17} aria-hidden="true" />
              <textarea
                className="question-other-input"
                rows={1}
                value={draft.other}
                placeholder={t("question.otherPlaceholder")}
                aria-label={t("question.other")}
                disabled={busy}
                autoFocus
                maxLength={2000}
                onChange={(event) => setFlow(writeOther(flow, event.target.value))}
              />
              <kbd className="question-key desktop-only">{otherKey}</kbd>
            </label>
          ) : (
            <button
              type="button"
              className="question-option question-other"
              data-question-option={question.options.length}
              data-el="question-other"
              disabled={busy}
              onClick={() => setFlow(openOther(flow, question))}
            >
              <PencilSimpleIcon size={17} aria-hidden="true" />
              <span className="question-other-label">{t("question.other")}</span>
              <kbd className="question-key desktop-only">{otherKey}</kbd>
            </button>
          )}
        </div>
        {previewOption?.preview ? (
          <div className="question-preview" data-el="question-preview">
            <div className="question-preview-label">
              <EyeIcon size={14} aria-hidden="true" />
              <span>{t("question.previewOf", { label: previewOption.label })}</span>
            </div>
            {previewOption.preview.format === "html" ? (
              <iframe
                className="question-preview-frame"
                title={t("question.previewOf", { label: previewOption.label })}
                sandbox=""
                referrerPolicy="no-referrer"
                srcDoc={previewDocument(previewOption.preview.content)}
              />
            ) : (
              <pre className="question-preview-text">{previewOption.preview.content}</pre>
            )}
          </div>
        ) : null}
      </div>
      {failed ? (
        <p className="help err question-error" role="alert">
          {t(failed === "closed" ? "question.closed" : "question.failed")}
        </p>
      ) : null}
      <div className="question-actions">
        {flow.step > 0 ? (
          <button
            type="button"
            className="btn sm"
            disabled={busy}
            onClick={() => setFlow(goTo(flow, flow.step - 1))}
            data-el="question-back"
          >
            <ArrowLeftIcon size={14} aria-hidden="true" />
            {t("question.back")}
          </button>
        ) : onCancel ? (
          <button type="button" className="btn sm" disabled={busy} onClick={onCancel} data-el="question-cancel">
            {t("question.cancel")}
          </button>
        ) : (
          <button
            type="button"
            className="btn sm"
            disabled={busy}
            onClick={() => void submit(skipBody(flow))}
            data-el="question-skip"
          >
            {t("question.skip")}
          </button>
        )}
        <span className="sp" />
        <span className="question-hint desktop-only" aria-live="polite">
          {hint}
        </span>
        <button
          type="button"
          className="btn p sm question-primary"
          disabled={busy || !ready}
          onClick={() => primary()}
          data-el={last ? "question-send" : "question-next"}
        >
          {busy ? (
            t("question.sending")
          ) : last ? (
            t(total > 1 ? "question.sendAll" : "question.send")
          ) : (
            <>
              {t("question.next")}
              <ArrowRightIcon size={14} aria-hidden="true" />
            </>
          )}
        </button>
      </div>
    </div>
  );
}

export function QuestionCard({
  approval,
  onDecided,
  send,
}: {
  approval: Approval;
  onDecided?: (decision: ApprovalDecision) => void;
  send?: (decision: ApprovalDecision) => Promise<unknown>;
}) {
  const { t } = useI18n();
  const client = useQueryClient();
  const [skipping, setSkipping] = useState(false);
  const [failed, setFailed] = useState(false);
  const questions = approval.question?.questions ?? [];
  if (questions.length === 0) return null;

  if (send) {
    const skip = async () => {
      setSkipping(true);
      setFailed(false);
      try {
        await send("deny");
        onDecided?.("deny");
      } catch {
        setFailed(true);
      } finally {
        setSkipping(false);
      }
    };
    return (
      <div className="card approval-card question-card" role="group" aria-labelledby={`${approval.id}-title`}>
        <div className="question-title" id={`${approval.id}-title`}>
          {questions[0]?.question}
        </div>
        <p className="faint question-relayed">{t("question.onComputer")}</p>
        {failed ? (
          <p className="help err question-error" role="alert">
            {t("question.failed")}
          </p>
        ) : null}
        <div className="question-actions">
          <button type="button" className="btn sm" disabled={skipping} onClick={() => void skip()}>
            {t("question.skip")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <QuestionForm
      questions={questions}
      writtenAnswerId={approval.id}
      onAnswer={async (body) => {
        await api.answerQuestions(approval.id, body);
        void client.invalidateQueries({ queryKey: ["approvals", "pending"] });
        onDecided?.("allow_once");
      }}
    />
  );
}
