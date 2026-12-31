import type { ExecutorAnswer, ExecutorQuestionText } from "@polen/shared";

export function layerAnswer(value: unknown, text: ExecutorQuestionText): ExecutorAnswer {
  if (value === "allow") return "allow";
  if (value === "always") return text.always ? "always" : "allow";
  return "deny";
}
