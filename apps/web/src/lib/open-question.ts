import { api } from "./api.ts";

type WrittenAnswer = (text: string) => Promise<void>;

const answerers = new Map<string, WrittenAnswer>();

export function registerWrittenAnswer(approvalId: string, answer: WrittenAnswer): () => void {
  answerers.set(approvalId, answer);
  return () => {
    if (answerers.get(approvalId) === answer) answerers.delete(approvalId);
  };
}

export async function answerInWriting(approvalId: string, text: string): Promise<void> {
  const answer = answerers.get(approvalId);
  if (answer) return answer(text);
  await api.answerQuestions(approvalId, { answers: [], written: text.trim() });
}
