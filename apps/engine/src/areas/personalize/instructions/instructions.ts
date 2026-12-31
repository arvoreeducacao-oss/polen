import { Hono } from "hono";
import { PersonalInstructions, PersonalInstructionsPatch, type AnswerStyle } from "@polen/shared";
import type { PromptContributor } from "../../../chat/chat-service.ts";
import { parseJson } from "../../../http/validation.ts";
import { Preferences, type SettingsService } from "../../../settings/service.ts";

export const personalInstructionsKey = "personal_instructions";

const styleGuides: Record<AnswerStyle, string | null> = {
  default: null,
  concise: "Keep answers short and direct. Skip preambles and recaps unless asked.",
  detailed: "Give thorough answers that explain the reasoning, with examples when they help.",
  formal: "Use a formal, professional tone.",
  casual: "Use a relaxed, friendly tone, like a colleague.",
};

function escapeText(value: string): string {
  return value.replace(/[<>&]/g, (character) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" })[character] ?? character);
}

export async function readInstructions(settings: SettingsService): Promise<PersonalInstructions> {
  return settings.read(personalInstructionsKey, PersonalInstructions);
}

export function instructionsPrompt(name: string, value: PersonalInstructions): string[] {
  const lines: string[] = [];
  if (name.trim()) lines.push(`The person's name is ${escapeText(name.trim())}.`);
  if (value.about.trim())
    lines.push(`What the person wants you to know about them:\n<about>\n${escapeText(value.about.trim())}\n</about>`);
  if (value.instructions.trim())
    lines.push(
      `How the person wants you to answer. Follow it unless a request says otherwise:\n<answer_instructions>\n${escapeText(value.instructions.trim())}\n</answer_instructions>`,
    );
  const style = styleGuides[value.style];
  if (style) lines.push(style);
  return lines;
}

export function instructionsContributor(settings: SettingsService): PromptContributor {
  return async () => {
    const preferences = await settings.read("preferences", Preferences);
    return { instructions: instructionsPrompt(preferences.name, await readInstructions(settings)), tools: [] };
  };
}

export function instructionsRoutes(settings: SettingsService): Hono {
  const app = new Hono();
  app.get("/", async (c) => c.json({ instructions: await readInstructions(settings) }));
  app.put("/", async (c) => {
    const patch = await parseJson(c, PersonalInstructionsPatch);
    const next = PersonalInstructions.parse({ ...(await readInstructions(settings)), ...patch });
    await settings.write(personalInstructionsKey, next);
    return c.json({ instructions: next });
  });
  return app;
}
