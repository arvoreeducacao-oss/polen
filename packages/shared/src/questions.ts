import { z } from "zod";
import { bridgeToolName } from "./bridge-tools.ts";

export const askQuestionToolName = "ask_question";

export const maxQuestions = 4;
export const minQuestionOptions = 2;
export const maxQuestionOptions = 4;
export const maxQuestionPreviewChars = 8_000;
export const maxWrittenAnswerChars = 4_000;

export const QuestionPreview = z.object({
  format: z.enum(["html", "text"]),
  content: z.string().trim().min(1).max(maxQuestionPreviewChars),
});
export type QuestionPreview = z.infer<typeof QuestionPreview>;

export const QuestionOption = z.object({
  label: z.string().trim().min(1).max(80),
  description: z.string().trim().max(160).nullish(),
  recommended: z.boolean().optional(),
  preview: QuestionPreview.nullish(),
});
export type QuestionOption = z.infer<typeof QuestionOption>;

export const Question = z
  .object({
    header: z.string().trim().min(1).max(24),
    question: z.string().trim().min(1).max(240),
    multiple: z.boolean().default(false),
    options: z.array(QuestionOption).min(minQuestionOptions).max(maxQuestionOptions),
  })
  .refine(
    (question) =>
      new Set(question.options.map((option) => option.label.toLowerCase())).size === question.options.length,
    {
      message: "Each option needs its own label.",
      path: ["options"],
    },
  )
  .refine((question) => question.multiple || question.options.filter((option) => option.recommended).length <= 1, {
    message: "A question with one answer can recommend only one option.",
    path: ["options"],
  });
export type Question = z.infer<typeof Question>;

export const ApprovalQuestion = z.object({
  questions: z.array(Question).min(1).max(maxQuestions),
});
export type ApprovalQuestion = z.infer<typeof ApprovalQuestion>;

export const QuestionAnswer = z
  .object({
    picked: z
      .array(
        z
          .number()
          .int()
          .min(0)
          .max(maxQuestionOptions - 1),
      )
      .max(maxQuestionOptions)
      .default([]),
    other: z.string().trim().max(2_000).nullable().default(null),
    skipped: z.boolean().default(false),
  })
  .strict();
export type QuestionAnswer = z.infer<typeof QuestionAnswer>;

export const AnswerQuestionsBody = z
  .object({
    answers: z.array(QuestionAnswer).max(maxQuestions),
    written: z.string().trim().max(maxWrittenAnswerChars).nullable().default(null),
  })
  .strict();
export type AnswerQuestionsBody = z.infer<typeof AnswerQuestionsBody>;

export const AnsweredQuestionStatus = z.enum(["answered", "skipped", "written"]);
export type AnsweredQuestionStatus = z.infer<typeof AnsweredQuestionStatus>;

export const AnsweredQuestion = z.object({
  header: z.string(),
  question: z.string(),
  answers: z.array(z.string()),
  status: AnsweredQuestionStatus,
});
export type AnsweredQuestion = z.infer<typeof AnsweredQuestion>;

export const QuestionAnswersPart = z.object({
  type: z.literal("question_answers"),
  approvalId: z.string(),
  items: z.array(AnsweredQuestion).max(maxQuestions),
  written: z.string().nullable(),
  questions: z.array(Question).max(maxQuestions),
  answers: z.array(QuestionAnswer).max(maxQuestions),
});
export type QuestionAnswersPart = z.infer<typeof QuestionAnswersPart>;

export function isAskQuestionTool(name: string): boolean {
  return bridgeToolName(name) === askQuestionToolName;
}

export function recommendedPicks(question: Question): number[] {
  return question.options.flatMap((option, index) => (option.recommended ? [index] : []));
}

export function answerIsComplete(answer: QuestionAnswer | undefined): boolean {
  if (!answer) return false;
  if (answer.skipped) return true;
  return answer.picked.length > 0 || Boolean(answer.other?.trim());
}

export function answeredQuestions(
  questions: Question[],
  answers: QuestionAnswer[],
  written: string | null,
): AnsweredQuestion[] {
  return questions.map((question, index) => {
    const answer = answers[index];
    const base = { header: question.header, question: question.question };
    if (!answer || !answerIsComplete(answer)) {
      if (written) return { ...base, answers: [], status: "written" as const };
      return { ...base, answers: recommendedLabels(question), status: "skipped" as const };
    }
    if (answer.skipped) return { ...base, answers: recommendedLabels(question), status: "skipped" as const };
    const labels = answer.picked.flatMap((pick) => {
      const option = question.options[pick];
      return option ? [option.label] : [];
    });
    const other = answer.other?.trim();
    return { ...base, answers: other ? [...labels, other] : labels, status: "answered" as const };
  });
}

function recommendedLabels(question: Question): string[] {
  return recommendedPicks(question).flatMap((pick) => {
    const option = question.options[pick];
    return option ? [option.label] : [];
  });
}
