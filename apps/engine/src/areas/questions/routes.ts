import { Hono } from "hono";
import { AnswerQuestionsBody } from "@polen/shared";
import { parseJson } from "../../http/validation.ts";
import type { QuestionPrompts } from "./prompts.ts";

export function questionRoutes(prompts: QuestionPrompts): Hono {
  const app = new Hono();
  app.post("/:approvalId/answers", async (c) => {
    const body = await parseJson(c, AnswerQuestionsBody);
    const result = await prompts.answer(c.req.param("approvalId"), body);
    if (result === "not_found") return c.json({ error: "not_found" }, 404);
    if (result === "invalid") return c.json({ error: "invalid_answers" }, 400);
    return c.json({ ok: true });
  });
  return app;
}
