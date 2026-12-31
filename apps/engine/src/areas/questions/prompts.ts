import {
  answeredQuestions,
  recommendedPicks,
  type AnswerQuestionsBody,
  type Question,
  type QuestionAnswer,
  type QuestionAnswersPart,
} from "@polen/shared";
import type { ApprovalService } from "../../approvals/service.ts";
import { newId } from "../../ids.ts";

export type QuestionOutcome =
  | { kind: "answered"; part: QuestionAnswersPart }
  | { kind: "skipped" }
  | { kind: "timed_out" }
  | { kind: "stopped" }
  | { kind: "unavailable" };

export type QuestionAsk = {
  conversationId: string;
  questions: Question[];
  signal: AbortSignal;
};

export type AnswerResult = "answered" | "not_found" | "invalid";

export const questionWaitMs = 30 * 60_000;

export class QuestionPrompts {
  private readonly approvals: ApprovalService;
  private readonly waitMs: number;
  private readonly received = new Map<string, AnswerQuestionsBody>();

  constructor(options: { approvals: ApprovalService; waitMs?: number }) {
    this.approvals = options.approvals;
    this.waitMs = options.waitMs ?? questionWaitMs;
  }

  async ask(input: QuestionAsk): Promise<QuestionOutcome> {
    const timeout = AbortSignal.timeout(this.waitMs);
    const signal = AbortSignal.any([input.signal, timeout]);
    const first = input.questions[0]?.question ?? "";
    let approvalId: string | null = null;
    const decision = await this.approvals.request(
      {
        conversationId: input.conversationId,
        messageId: null,
        kind: "question",
        title: first,
        message: { key: "question.waiting", params: { question: first } },
        detail: "",
        source: "",
        scopeKey: newId("question"),
        needsPerson: true,
        question: { questions: input.questions },
      },
      signal,
      (approval) => {
        approvalId = approval.id;
      },
    );
    if (approvalId === null) return { kind: "unavailable" };
    const body = this.received.get(approvalId);
    this.received.delete(approvalId);
    if (decision !== "deny" && body) {
      const answers = input.questions.map((_, index) => body.answers[index] ?? emptyAnswer(body.written));
      return {
        kind: "answered",
        part: {
          type: "question_answers",
          approvalId,
          items: answeredQuestions(input.questions, answers, body.written),
          written: body.written,
          questions: input.questions,
          answers,
        },
      };
    }
    if (input.signal.aborted) return { kind: "stopped" };
    if (timeout.aborted) return { kind: "timed_out" };
    return { kind: "skipped" };
  }

  async answer(approvalId: string, body: AnswerQuestionsBody): Promise<AnswerResult> {
    const approval = this.approvals.pendingById(approvalId);
    const questions = approval?.kind === "question" ? approval.question?.questions : null;
    if (!questions) return "not_found";
    if (!answersFit(questions, body)) return "invalid";
    this.received.set(approvalId, body);
    const settled = await this.approvals.settleQuestion(approvalId, "allow_once");
    if (settled) return "answered";
    this.received.delete(approvalId);
    return "not_found";
  }
}

function emptyAnswer(written: string | null): QuestionAnswer {
  return { picked: [], other: null, skipped: written === null };
}

export function answersFit(questions: Question[], body: AnswerQuestionsBody): boolean {
  if (body.answers.length > questions.length) return false;
  if (body.written === null && body.answers.length < questions.length) return false;
  return body.answers.every((answer, index) => {
    const question = questions[index];
    if (!question) return false;
    if (answer.picked.some((pick) => pick >= question.options.length)) return false;
    if (new Set(answer.picked).size !== answer.picked.length) return false;
    const chosen = answer.picked.length + (answer.other ? 1 : 0);
    if (answer.skipped) return chosen === 0;
    if (!question.multiple && chosen > 1) return false;
    return chosen > 0 || body.written !== null;
  });
}

function quoted(text: string): string {
  return JSON.stringify(text);
}

function recommendedLine(question: Question): string {
  const labels = recommendedPicks(question).flatMap((pick) => {
    const option = question.options[pick];
    return option ? [quoted(option.label)] : [];
  });
  return labels.length > 0
    ? `skipped; go on with your recommended ${labels.length > 1 ? "options" : "option"} ${labels.join(", ")}`
    : "skipped; choose what fits best";
}

function answerLine(question: Question, answer: QuestionAnswer, written: string | null): string {
  if (answer.skipped) return recommendedLine(question);
  const picked = answer.picked.flatMap((pick) => {
    const option = question.options[pick];
    return option ? [quoted(option.label)] : [];
  });
  const other = answer.other?.trim() ? [`in their own words: ${quoted(answer.other.trim())}`] : [];
  const chosen = [...picked, ...other];
  if (chosen.length > 0) return chosen.join("; ");
  return written !== null ? "not picked; see what they wrote below" : recommendedLine(question);
}

export function questionOutcomeText(outcome: QuestionOutcome, questions: Question[]): string {
  const fallback = questions
    .map((question, index) => `${index + 1}. ${question.header}: ${recommendedLine(question)}`)
    .join("\n");
  switch (outcome.kind) {
    case "answered": {
      const lines = questions.map((question, index) => {
        const answer = outcome.part.answers[index] ?? emptyAnswer(outcome.part.written);
        return `${index + 1}. ${question.header} (${question.question}): ${answerLine(question, answer, outcome.part.written)}`;
      });
      const written = outcome.part.written
        ? `\nInstead of picking in the card, the person wrote: ${quoted(outcome.part.written)}. Take it as their answer to what they did not pick.`
        : "";
      const skippedAny = outcome.part.answers.some((answer) => answer.skipped);
      const say = skippedAny ? " Where they skipped, say in your answer which option you used." : "";
      return `The person answered:\n${lines.join("\n")}${written}\nGo on with the work using these answers in this same reply, and do not ask them again.${say}`;
    }
    case "skipped":
      return `The person skipped the questions. Go on with the work and say in your answer which option you used for each:\n${fallback}`;
    case "timed_out":
      return `Nobody answered the questions in time. Go on with the work and say in your answer which option you used for each:\n${fallback}`;
    case "unavailable":
      return `No one can answer questions in this conversation. Go on with the work and say in your answer which option you used for each:\n${fallback}`;
    case "stopped":
      return "The person stopped this reply before answering.";
  }
}
