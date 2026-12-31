import type { CompactionPart, MessagePart } from "@polen/shared";
import type { ProviderEvent, ProviderTurn, ProviderUserBlock } from "../providers/types.ts";

export const compactionRequest = [
  "The context window is almost full. Write a summary that will replace everything above, so the work can go on from the summary alone.",
  "Include: what the person asked for, in their own words where it matters; decisions, preferences and constraints they gave;",
  "what was done, with the concrete results (names, ids, links, numbers, file names, sheet ranges, page addresses);",
  "where the work stands right now, including the last step taken and anything open, such as pages or files;",
  "what is left to do, in order; and anything that failed, with the reason.",
  "Write in the language the person uses. Do not call tools. Reply with the summary only.",
].join(" ");

const resumeAfterCompaction = "Continue the work from where it stopped. Do not redo steps the summary lists as done.";

type UserTurn = Extract<ProviderTurn, { role: "user" }>;

export function summaryTurn(summary: string, seq: number, resume: boolean): UserTurn {
  const blocks: ProviderUserBlock[] = [
    {
      type: "text",
      text: `Earlier messages of this conversation were replaced by this summary to fit the context window.\n\n<summary>\n${summary}\n</summary>`,
    },
  ];
  if (resume) blocks.push({ type: "text", text: resumeAfterCompaction });
  return { role: "user", blocks, seq };
}

export function summaryWithLatestRequest(summary: string, latest: UserTurn): UserTurn {
  const turn = summaryTurn(summary, latest.seq, false);
  return { ...turn, blocks: [...turn.blocks, ...latest.blocks] };
}

export function withCompactionRequest(turns: ProviderTurn[], seq: number): ProviderTurn[] {
  const request: ProviderUserBlock = { type: "text", text: compactionRequest };
  const last = turns.at(-1);
  if (last?.role === "user") return [...turns.slice(0, -1), { ...last, blocks: [...last.blocks, request] }];
  return [...turns, { role: "user", blocks: [request], seq }];
}

export function lastCompaction(parts: MessagePart[]): (CompactionPart & { summary: string }) | null {
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const part = parts[index];
    if (part?.type === "compaction" && part.status === "done" && part.summary)
      return { ...part, summary: part.summary };
  }
  return null;
}

export async function collectSummary(
  stream: AsyncGenerator<ProviderEvent>,
  onUsage: (event: Extract<ProviderEvent, { type: "usage" }>) => Promise<void>,
): Promise<string> {
  let text = "";
  for await (const event of stream) {
    if (event.type === "text") text += event.text;
    if (event.type === "usage") await onUsage(event);
  }
  return text.trim();
}
