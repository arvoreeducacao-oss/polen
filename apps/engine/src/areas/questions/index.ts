import type { AreaContext, AreaModule } from "../context.ts";
import { QuestionPrompts } from "./prompts.ts";
import { questionRoutes } from "./routes.ts";
import { askQuestionTool, questionInstructions } from "./tools.ts";

export function registerQuestions(context: AreaContext): AreaModule {
  const prompts = new QuestionPrompts({ approvals: context.approvals });
  const tool = askQuestionTool(prompts);
  return {
    routes: [{ path: "/questions", app: questionRoutes(prompts) }],
    contributors: [async () => ({ instructions: [questionInstructions], tools: [tool] })],
  };
}
