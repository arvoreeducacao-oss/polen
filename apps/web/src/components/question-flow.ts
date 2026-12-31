import { recommendedPicks, type AnswerQuestionsBody, type Question, type QuestionAnswer } from "@polen/shared";

export type QuestionDraft = { picked: number[]; other: string; otherOpen: boolean };

export type QuestionFlow = { step: number; drafts: QuestionDraft[] };

function freshDraft(question: Question): QuestionDraft {
  return { picked: recommendedPicks(question), other: "", otherOpen: false };
}

export function startFlow(questions: Question[], previous?: QuestionAnswer[]): QuestionFlow {
  return {
    step: 0,
    drafts: questions.map((question, index) => {
      const before = previous?.[index];
      if (!before || before.skipped) return freshDraft(question);
      const other = before.other?.trim() ?? "";
      return {
        picked: before.picked.filter((pick) => pick < question.options.length),
        other,
        otherOpen: other.length > 0,
      };
    }),
  };
}

function updateDraft(flow: QuestionFlow, change: (draft: QuestionDraft) => QuestionDraft): QuestionFlow {
  return {
    ...flow,
    drafts: flow.drafts.map((draft, index) => (index === flow.step ? change(draft) : draft)),
  };
}

export function pickOption(flow: QuestionFlow, question: Question, option: number): QuestionFlow {
  if (option < 0 || option >= question.options.length) return flow;
  return updateDraft(flow, (draft) => {
    if (!question.multiple) return { ...draft, picked: [option], otherOpen: false };
    const picked = draft.picked.includes(option)
      ? draft.picked.filter((pick) => pick !== option)
      : [...draft.picked, option].sort((a, b) => a - b);
    return { ...draft, picked };
  });
}

export function openOther(flow: QuestionFlow, question: Question): QuestionFlow {
  return updateDraft(flow, (draft) => ({
    ...draft,
    picked: question.multiple ? draft.picked : [],
    otherOpen: question.multiple ? !draft.otherOpen : true,
  }));
}

export function writeOther(flow: QuestionFlow, text: string): QuestionFlow {
  return updateDraft(flow, (draft) => ({ ...draft, other: text }));
}

export function draftAnswer(draft: QuestionDraft): QuestionAnswer {
  const other = draft.otherOpen ? draft.other.trim() : "";
  return { picked: [...draft.picked], other: other || null, skipped: false };
}

export function draftReady(draft: QuestionDraft | undefined): boolean {
  if (!draft) return false;
  return draft.picked.length > 0 || (draft.otherOpen && draft.other.trim().length > 0);
}

export function goTo(flow: QuestionFlow, step: number): QuestionFlow {
  if (step < 0 || step >= flow.drafts.length || step > flow.step) return flow;
  return { ...flow, step };
}

export function advance(flow: QuestionFlow): QuestionFlow {
  if (!draftReady(flow.drafts[flow.step])) return flow;
  return { ...flow, step: Math.min(flow.step + 1, flow.drafts.length - 1) };
}

export function isLastStep(flow: QuestionFlow): boolean {
  return flow.step >= flow.drafts.length - 1;
}

export function answersBody(flow: QuestionFlow): AnswerQuestionsBody {
  return { answers: flow.drafts.map(draftAnswer), written: null };
}

export function skipBody(flow: QuestionFlow): AnswerQuestionsBody {
  return {
    answers: flow.drafts.map((draft, index) =>
      index < flow.step && draftReady(draft) ? draftAnswer(draft) : { picked: [], other: null, skipped: true },
    ),
    written: null,
  };
}

export function writtenBody(flow: QuestionFlow, text: string): AnswerQuestionsBody {
  return {
    answers: flow.drafts.slice(0, flow.step).filter(draftReady).map(draftAnswer),
    written: text.trim(),
  };
}

export function draftSummary(question: Question, draft: QuestionDraft | undefined): string {
  if (!draft) return question.header;
  const labels = draft.picked.flatMap((pick) => {
    const option = question.options[pick];
    return option ? [option.label] : [];
  });
  const other = draft.otherOpen ? draft.other.trim() : "";
  const all = other ? [...labels, other] : labels;
  return all.length > 0 ? all.join(", ") : question.header;
}

export function hasPreviews(question: Question | undefined): boolean {
  return Boolean(question?.options.some((option) => option.preview));
}

export function shownPreview(
  question: Question,
  draft: QuestionDraft | undefined,
  hovered: number | null,
): number | null {
  const candidates = [hovered, draft?.picked[0] ?? null, 0];
  for (const candidate of candidates) {
    if (candidate === null) continue;
    if (question.options[candidate]?.preview) return candidate;
  }
  const first = question.options.findIndex((option) => option.preview);
  return first === -1 ? null : first;
}

const previewPolicy = [
  "default-src 'none'",
  "script-src 'none'",
  "style-src 'unsafe-inline'",
  "img-src data:",
  "font-src data:",
  "media-src data:",
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ");

export function previewDocument(content: string): string {
  const body = content.replace(/<\s*(meta|base|link|script|iframe|object|embed)\b[^>]*>/gi, "");
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${previewPolicy}"><meta name="viewport" content="width=device-width, initial-scale=1"><style>html,body{margin:0;padding:0;font-family:system-ui,sans-serif;color:#1f1d18;background:#fefefc}</style></head><body>${body}</body></html>`;
}
