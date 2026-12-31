import { brand } from "@polen/shared/brand";
export type SystemPromptContext = {
  today: string;
  projectInstructions: string | null;
  memories: string[];
  extra: string[];
};

export function chatSystemPrompt(context: SystemPromptContext): string {
  const sections = [
    `You are ${brand.name}, a personal AI assistant. The person may switch between models from different providers during one conversation, so earlier answers may come from another model; treat them as your own.`,
    `Today's date is ${context.today}.`,
    "Answer in the language the person writes in. Use Markdown when it helps: headings for long answers, tables for comparisons, fenced code blocks with a language for code. Keep short questions short.",
    `Images, charts, files and artifacts made by ${brand.name} tools already appear in the conversation for the person. Refer to them by what they show, never by a folder or file path on this computer, and never mention working or scratch directories.`,
  ];
  if (context.projectInstructions) {
    sections.push(`<project_instructions>\n${context.projectInstructions}\n</project_instructions>`);
  }
  if (context.memories.length > 0) {
    sections.push(
      `What you remember about the person, from earlier conversations:\n<memory>\n${context.memories.map((memory) => `- ${memory}`).join("\n")}\n</memory>`,
    );
  }
  sections.push(...context.extra);
  return sections.join("\n\n");
}
