import { z } from "zod";
import {
  ApprovalQuestion,
  askQuestionToolName,
  maxQuestionOptions,
  maxQuestionPreviewChars,
  maxQuestions,
  minQuestionOptions,
} from "@polen/shared";
import type { ToolHandler } from "../../chat/turn-runner.ts";
import { parseToolInput } from "../work/tool-schema.ts";
import { questionOutcomeText, type QuestionPrompts } from "./prompts.ts";

const AskQuestionInput = z.object({ questions: ApprovalQuestion.shape.questions });

export const questionInstructions = `When a choice changes the work and you cannot settle it from the conversation, its files or your memory, call ${askQuestionToolName} instead of listing the options in your answer and stopping. It shows the person a card with clickable options and gives you the answers in this same reply. Ask everything you need in one call, and do not ask what the person already said. Never use it to ask permission for an action or for a secret.`;

export function askQuestionTool(prompts: QuestionPrompts): ToolHandler {
  return {
    definition: {
      name: askQuestionToolName,
      description: `Stop and ask the person 1 to ${maxQuestions} questions, each with ${minQuestionOptions} to ${maxQuestionOptions} options they click, and wait for the answers. The person can also skip, which means "go on with your recommended option", type their own answer, or write in the chat. Write every text in the person's language, as a sentence of someone deciding, without technical terms.`,
      inputSchema: {
        properties: {
          questions: {
            type: "array",
            minItems: 1,
            maxItems: maxQuestions,
            items: {
              type: "object",
              properties: {
                header: {
                  type: "string",
                  description: "A short tag for the question, one to three words, up to 24 characters, such as Focus.",
                },
                question: { type: "string", description: "The full question, ending with a question mark." },
                multiple: {
                  type: "boolean",
                  description: "True when the person may pick more than one option. Defaults to false.",
                },
                options: {
                  type: "array",
                  minItems: minQuestionOptions,
                  maxItems: maxQuestionOptions,
                  items: {
                    type: "object",
                    properties: {
                      label: { type: "string", description: "The option in a few words, up to 80 characters." },
                      description: {
                        type: "string",
                        description: "One line on what happens if the person picks it, up to 160 characters.",
                      },
                      recommended: {
                        type: "boolean",
                        description:
                          "True for the option you recommend. It comes picked already. At most one when multiple is false.",
                      },
                      preview: {
                        type: "object",
                        description: `Only when the choice is visual, such as a cover, a layout or a code snippet: what this option looks like, shown beside the options. html is a small self-contained page with inline CSS, no scripts and no outside images or fonts; text is shown as is, in a monospace font. Up to ${maxQuestionPreviewChars} characters.`,
                        properties: {
                          format: { type: "string", enum: ["html", "text"] },
                          content: { type: "string" },
                        },
                        required: ["format", "content"],
                      },
                    },
                    required: ["label"],
                  },
                },
              },
              required: ["header", "question", "options"],
            },
          },
        },
        required: ["questions"],
      },
    },
    quiet: true,
    run: async (raw, context) => {
      const parsed = parseToolInput(AskQuestionInput, raw);
      if (!parsed.ok) return { output: parsed.message, isError: true };
      const questions = parsed.data.questions;
      const outcome = await prompts.ask({ conversationId: context.conversationId, questions, signal: context.signal });
      return {
        output: questionOutcomeText(outcome, questions),
        isError: false,
        ...(outcome.kind === "answered" ? { parts: [outcome.part] } : {}),
      };
    },
  };
}
