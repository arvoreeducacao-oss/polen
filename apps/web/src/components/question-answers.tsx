import { ListChecksIcon, PencilSimpleIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { answeredQuestions, type AnsweredQuestion, type QuestionAnswersPart } from "@polen/shared";
import type { MessageKey, Vars } from "@polen/shared/i18n";
import { useI18n } from "../lib/i18n.tsx";
import { QuestionForm } from "./question-card.tsx";
import "./question-card.css";

type Translate = (key: MessageKey, vars?: Vars) => string;

export function answerText(item: AnsweredQuestion, t: Translate): string {
  if (item.status === "written") return t("question.inWriting");
  if (item.status === "skipped")
    return item.answers.length > 0
      ? t("question.skippedWith", { answer: item.answers.join(", ") })
      : t("question.skippedFree");
  return item.answers.join(", ");
}

export function changedAnswersText(items: AnsweredQuestion[], written: string | null, t: Translate): string {
  const lines = items.map((item) => `- ${item.header}: ${answerText(item, t)}`);
  return [t("question.changed"), ...lines, ...(written ? [written] : [])].join("\n");
}

export function QuestionAnswers({
  part,
  onChange,
}: {
  part: QuestionAnswersPart;
  onChange?: ((text: string) => void) | undefined;
}) {
  const { t } = useI18n();
  const [changing, setChanging] = useState(false);

  if (changing && onChange && part.questions.length > 0) {
    return (
      <div className="question-change">
        <QuestionForm
          questions={part.questions}
          previous={part.answers}
          onCancel={() => setChanging(false)}
          onAnswer={async (body) => {
            const items = answeredQuestions(part.questions, body.answers, body.written);
            onChange(changedAnswersText(items, body.written, t));
            setChanging(false);
          }}
        />
      </div>
    );
  }

  return (
    <div className="msg-u question-answers-row">
      <div className="question-answers" data-el="question-answers">
        <div className="question-answers-head">
          <ListChecksIcon size={14} aria-hidden="true" />
          <span>{t("question.answers")}</span>
          <span className="sp" />
          {onChange && part.questions.length > 0 ? (
            <button
              type="button"
              className="question-answers-change"
              onClick={() => setChanging(true)}
              data-el="question-answers-change"
            >
              <PencilSimpleIcon size={14} aria-hidden="true" />
              {t("question.change")}
            </button>
          ) : null}
        </div>
        {part.items.map((item, index) => (
          <div className="question-answer" key={`${item.header}-${index}`}>
            <span className="question-answer-key">{item.header}</span>
            <span className="question-answer-value" data-status={item.status}>
              {answerText(item, t)}
            </span>
          </div>
        ))}
        {part.written ? <div className="question-answer-written">{part.written}</div> : null}
      </div>
    </div>
  );
}
