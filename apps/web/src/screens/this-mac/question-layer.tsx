import { ArrowRightIcon, CheckIcon, CircleNotchIcon } from "@phosphor-icons/react";
import {
  ArrowSquareOutIcon,
  BrowserIcon,
  CheckCircleIcon,
  HandIcon,
  PuzzlePieceIcon,
} from "../../components/icons.tsx";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type {
  ExecutorAnswer,
  ExecutorQuestionText,
  ExecutorStepAction,
  ExecutorStepState,
  ExecutorStepText,
} from "@polen/shared";
import "./question-layer.css";

export const deliberateAnswerMs = 1000;

type Pending =
  | { kind: "question"; text: ExecutorQuestionText; answer: (value: ExecutorAnswer) => void }
  | { kind: "step"; text: ExecutorStepText; answer: (value: ExecutorStepAction) => void };

declare global {
  interface Window {
    polenQuestion?: {
      ask: (text: ExecutorQuestionText) => Promise<ExecutorAnswer>;
      step: (text: ExecutorStepText) => Promise<ExecutorStepAction>;
      cancel: () => void;
    };
  }
}

function settled(open: Pending | null) {
  if (open?.kind === "question") open.answer("deny");
  if (open?.kind === "step") open.answer("closed");
}

export function detailParts(text: ExecutorQuestionText): { before: string; code: string | null; after: string } {
  const at = text.code ? text.detail.indexOf(text.code) : -1;
  if (!text.code || at < 0) return { before: text.detail.trim(), code: null, after: "" };
  return {
    before: text.detail.slice(0, at).trim(),
    code: text.code,
    after: text.detail.slice(at + text.code.length).trim(),
  };
}

function sameStep(a: ExecutorStepText, b: ExecutorStepText): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function QuestionCard({
  text,
  armed,
  denyRef,
  onAnswer,
}: {
  text: ExecutorQuestionText;
  armed: boolean;
  denyRef?: RefObject<HTMLButtonElement | null>;
  onAnswer: (value: ExecutorAnswer) => void;
}) {
  const parts = detailParts(text);
  const setup = text.points.length > 0;
  return (
    <div
      className="card approval-card question-layer-card"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="question-layer-title"
      aria-describedby="question-layer-detail"
      data-el="this-computer-question"
    >
      <div className="approval-card-body">
        <div className="approval-card-head">
          <span className="approval-card-icon" aria-hidden="true">
            {setup ? <BrowserIcon size={18} /> : <HandIcon size={18} />}
          </span>
          <div className="approval-card-text">
            <div className="approval-card-title" id="question-layer-title">
              {text.title}
            </div>
          </div>
        </div>
        {setup ? (
          <div id="question-layer-detail">
            {text.reason ? (
              <p className="approval-card-reason" data-el="setup-reason">
                {text.reason}
              </p>
            ) : null}
            <ul className="approval-card-points" data-el="setup-points">
              {text.points.map((point) => (
                <li key={point}>
                  <CheckIcon size={15} aria-hidden="true" />
                  <span>{point}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <div id="question-layer-detail">
            {parts.before ? <p className="question-layer-text">{parts.before}</p> : null}
            {parts.code ? <pre className="approval-card-detail">{parts.code}</pre> : null}
            {parts.after ? <p className="question-layer-text">{parts.after}</p> : null}
          </div>
        )}
      </div>
      <div className="row approval-card-actions">
        <button
          type="button"
          className="btn p sm approval-card-allow"
          disabled={!armed}
          onClick={() => onAnswer("allow")}
          data-el="allow-once"
        >
          {text.allow}
        </button>
        {text.always ? (
          <button
            type="button"
            className="btn sm"
            disabled={!armed}
            onClick={() => onAnswer("always")}
            data-el="allow-always"
          >
            {text.always}
          </button>
        ) : null}
        <button
          ref={denyRef}
          type="button"
          className={setup ? "btn g sm approval-card-deny approval-card-quiet" : "btn g sm approval-card-deny"}
          onClick={() => onAnswer("deny")}
          data-el="deny"
        >
          {text.deny}
        </button>
      </div>
    </div>
  );
}

export function StepIcon({ state }: { state: ExecutorStepState }) {
  if (state === "done") return <CheckCircleIcon size={18} weight="fill" className="question-layer-step-check" />;
  if (state === "now") return <ArrowRightIcon size={16} />;
  return <CircleNotchIcon size={16} className="spin muted" />;
}

export function StepCard({
  text,
  cancelRef,
  onAction,
}: {
  text: ExecutorStepText;
  cancelRef?: RefObject<HTMLButtonElement | null>;
  onAction: (value: ExecutorStepAction) => void;
}) {
  return (
    <div
      className="card approval-card question-layer-card"
      role="dialog"
      aria-modal="true"
      aria-labelledby="question-layer-title"
      aria-describedby="question-layer-subtitle"
      data-el="this-computer-step"
    >
      <div className="approval-card-body">
        <div className="approval-card-head">
          <span className="approval-card-icon" aria-hidden="true">
            <PuzzlePieceIcon size={18} />
          </span>
          <div className="approval-card-text">
            <div className="approval-card-title" id="question-layer-title">
              {text.title}
            </div>
            <div className="approval-card-what" id="question-layer-subtitle">
              {text.subtitle}
            </div>
          </div>
        </div>
        <ol className="question-layer-steps" data-el="setup-steps">
          {text.steps.map((step) => (
            <li key={step.text} className={`question-layer-step question-layer-step-${step.state}`}>
              <span className="question-layer-step-icon" aria-hidden="true">
                <StepIcon state={step.state} />
              </span>
              <span>{step.text}</span>
            </li>
          ))}
        </ol>
      </div>
      <div className="row approval-card-actions">
        <button type="button" className="btn sm" onClick={() => onAction("reopen")} data-el="step-reopen">
          <ArrowSquareOutIcon size={14} aria-hidden="true" />
          {text.reopen}
        </button>
        <button
          ref={cancelRef}
          type="button"
          className="btn g sm approval-card-deny approval-card-quiet"
          onClick={() => onAction("cancel")}
          data-el="step-cancel"
        >
          {text.cancel}
        </button>
      </div>
    </div>
  );
}

export function QuestionLayerScreen() {
  const [pending, setPending] = useState<Pending | null>(null);
  const [armed, setArmed] = useState(false);
  const current = useRef<Pending | null>(null);
  const denyRef = useRef<HTMLButtonElement | null>(null);

  const settle = useCallback((value: ExecutorAnswer) => {
    const open = current.current;
    if (open?.kind !== "question") return;
    current.current = null;
    setPending(null);
    open.answer(value);
  }, []);

  const act = useCallback((value: ExecutorStepAction) => {
    const open = current.current;
    if (open?.kind !== "step") return;
    current.current = null;
    if (value !== "reopen") setPending(null);
    open.answer(value);
  }, []);

  const close = useCallback(() => {
    const open = current.current;
    current.current = null;
    setPending(null);
    settled(open);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.add("question-layer-page");
    window.polenQuestion = {
      ask: (text) =>
        new Promise<ExecutorAnswer>((resolve) => {
          settled(current.current);
          const next: Pending = { kind: "question", text, answer: resolve };
          current.current = next;
          setArmed(false);
          setPending(next);
        }),
      step: (text) =>
        new Promise<ExecutorStepAction>((resolve) => {
          settled(current.current);
          const next: Pending = { kind: "step", text, answer: resolve };
          current.current = next;
          setPending((shown) => (shown?.kind === "step" && sameStep(shown.text, text) ? shown : next));
        }),
      cancel: close,
    };
    return () => {
      delete window.polenQuestion;
      root.classList.remove("question-layer-page");
      close();
    };
  }, [close]);

  useEffect(() => {
    if (!pending) return;
    denyRef.current?.focus();
    const timer = window.setTimeout(() => setArmed(true), deliberateAnswerMs);
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (pending.kind === "question") settle("deny");
      else act("cancel");
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKey);
    };
  }, [pending, settle, act]);

  if (!pending) return null;
  return (
    <div className="question-layer" data-el="question-layer">
      {pending.kind === "question" ? (
        <QuestionCard text={pending.text} armed={armed} denyRef={denyRef} onAnswer={settle} />
      ) : (
        <StepCard text={pending.text} cancelRef={denyRef} onAction={act} />
      )}
    </div>
  );
}
