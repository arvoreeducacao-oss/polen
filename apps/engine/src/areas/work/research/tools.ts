import { z } from "zod";
import type { ProviderId } from "@polen/shared";
import type { ChatRepository } from "../../../chat/repository.ts";
import type { ToolHandler } from "../../../chat/turn-runner.ts";
import { parseToolInput, toolDefinition } from "../tool-schema.ts";
import { parseSteps, type ResearchRepository } from "./repository.ts";

export const searchingProviders = new Set<ProviderId>(["anthropic", "claude_code"]);

const PlanInput = z.object({
  steps: z
    .array(z.string().trim().min(3).max(160))
    .min(2)
    .max(8)
    .describe("What you will find out, in order, in the person's language."),
});

const Source = z.object({ url: z.url().max(2000), title: z.string().max(300) });

const ProgressInput = z.object({
  step: z.number().int().min(1).describe("The step number, starting at 1."),
  status: z.enum(["running", "done"]),
  sources: z
    .array(Source)
    .max(25)
    .optional()
    .describe("Pages you read and will rely on in this step, with their title."),
});

export function researchInstructions(canSearch: boolean): string {
  const lines = [
    "Research mode is on: the person wants a thorough report built from many sources.",
    "1. Before anything else, call research_plan with 3 to 6 short steps, in the person's language.",
    "2. For each step, call research_progress with status running, search the web several times with different queries, read the most useful pages, then call research_progress with status done and the sources you will rely on (url and title).",
    "3. Search widely: aim for ten or more distinct sources overall, and prefer primary sources such as official documents, the organizations themselves and original data.",
    "4. If research_progress tells you to stop, do not search again and write the report right away with what you have.",
    "5. The report: open with a two-sentence answer, then sections with headings, tables where they help, and a short list of what is still uncertain. Cite every factual claim with the number research_progress gave its source, in square brackets, like [3] or [2][5]. Use only those numbers. Do not add a separate source list at the end; the interface shows the sources with their numbers.",
  ];
  if (!canSearch) {
    lines.push(
      "This model has no web search here. Tell the person in one sentence that research needs a model with web search, such as Claude through a key or a plan, and answer from what you know, marking it as unverified.",
    );
  }
  return lines.join("\n");
}

async function streamingMessageId(chats: ChatRepository, conversationId: string): Promise<string | null> {
  const history = await chats.listMessages(conversationId);
  const streaming = history.filter((message) => message.role === "assistant" && message.status === "streaming");
  return streaming[streaming.length - 1]?.id ?? null;
}

export function researchTools(options: { research: ResearchRepository; chats: ChatRepository }): ToolHandler[] {
  const { research, chats } = options;
  return [
    {
      definition: toolDefinition(
        "research_plan",
        "Start a research run with the steps you will follow. The person sees the plan and its progress.",
        PlanInput,
      ),
      run: async (input, context) => {
        const parsed = parseToolInput(PlanInput, input);
        if (!parsed.ok) return { output: parsed.message, isError: true };
        const messageId = await streamingMessageId(chats, context.conversationId);
        if (!messageId) return { output: "There is no answer in progress.", isError: true };
        await research.start(context.conversationId, messageId, parsed.data.steps);
        return {
          output: `Plan saved with ${parsed.data.steps.length} steps. Call research_progress with step 1 and status running, then search.`,
          isError: false,
        };
      },
    },
    {
      definition: toolDefinition(
        "research_progress",
        "Report progress on a research step and register the sources you used. Returns the number to cite for each source, and tells you when to stop and write.",
        ProgressInput,
      ),
      run: async (input, context) => {
        const parsed = parseToolInput(ProgressInput, input);
        if (!parsed.ok) return { output: parsed.message, isError: true };
        const messageId = await streamingMessageId(chats, context.conversationId);
        const run = messageId ? await research.forMessage(messageId) : null;
        if (!run) return { output: "Call research_plan first.", isError: true };
        const steps = parseSteps(run.stepsJson);
        if (parsed.data.step > steps.length) {
          return { output: `The plan has ${steps.length} steps.`, isError: true };
        }
        const { run: updated, added } = await research.progress(run, {
          step: parsed.data.step,
          status: parsed.data.status,
          sources: parsed.data.sources ?? [],
        });
        const lines: string[] = [];
        if (added.length > 0) {
          lines.push(`Cite these as: ${added.map((source) => `[${source.number}] ${source.url}`).join("; ")}.`);
        }
        const remaining = parseSteps(updated.stepsJson).findIndex((step) => step.status !== "done");
        if (updated.wrapUp) {
          lines.push(
            "The person asked you to stop researching. Do not search again. Write the final report now with what you have.",
          );
        } else if (remaining === -1) {
          lines.push("Every step is done. Write the final report now.");
        } else if (parsed.data.status === "done") {
          lines.push(`Continue with step ${remaining + 1}.`);
        } else {
          lines.push("Search now, then mark the step done with its sources.");
        }
        return { output: lines.join("\n"), isError: false };
      },
    },
  ];
}
