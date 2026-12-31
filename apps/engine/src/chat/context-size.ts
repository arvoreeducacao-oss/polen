import type { ProviderRound, ProviderToolResult, ProviderTurn, ProviderUserBlock } from "../providers/types.ts";

export const contextBudgetTokens = 150_000;
export const contextShareBeforeCompaction = 0.8;
export const maxToolOutputChars = 60_000;
export const summaryToolOutputChars = 8_000;
export const summaryAttachmentChars = 8_000;
export const pdfPageTokens = 2_000;

const charsPerToken = 4;
const mediaTokens = 1_600;

export function compactionThreshold(contextTokens: number | null): number {
  if (contextTokens === null) return contextBudgetTokens;
  return Math.min(contextBudgetTokens, Math.floor(contextTokens * contextShareBeforeCompaction));
}

export function summaryInputLimit(contextTokens: number | null): number {
  if (contextTokens === null) return contextBudgetTokens;
  return Math.floor(contextTokens * contextShareBeforeCompaction);
}

export function textTokens(text: string): number {
  return Math.ceil(text.length / charsPerToken);
}

function blockTokens(block: ProviderUserBlock): number {
  switch (block.type) {
    case "text":
    case "file_text":
      return textTokens(block.text);
    case "document":
      return Math.max(block.text ? textTokens(block.text) : mediaTokens, (block.pages ?? 0) * pdfPageTokens);
    case "image":
    case "video":
    case "audio":
      return mediaTokens;
  }
}

export function roundTokens(round: ProviderRound): number {
  let tokens = textTokens(round.text);
  for (const call of round.toolCalls) tokens += textTokens(call.name + (JSON.stringify(call.input) ?? ""));
  for (const result of round.toolResults)
    tokens += textTokens(result.output) + (result.images?.length ?? 0) * mediaTokens;
  return tokens;
}

export function turnTokens(turn: ProviderTurn): number {
  if (turn.role === "user") return turn.blocks.reduce((sum, block) => sum + blockTokens(block), 0);
  return turn.rounds.reduce((sum, round) => sum + roundTokens(round), 0);
}

export function turnsTokens(turns: ProviderTurn[]): number {
  return turns.reduce((sum, turn) => sum + turnTokens(turn), 0);
}

export function cutToolOutput(output: string, limit: number): string {
  if (output.length <= limit) return output;
  return `${output.slice(0, limit)}\n\n[Output cut: showing ${limit} of ${output.length} characters. If you need the rest, ask the tool for a smaller part, such as a filter, a page or a range.]`;
}

function cutAttachmentText(text: string): string {
  if (text.length <= summaryAttachmentChars) return text;
  return `${text.slice(0, summaryAttachmentChars)}\n\n[File cut for the summary: showing ${summaryAttachmentChars} of ${text.length} characters.]`;
}

function shortenedBlock(block: ProviderUserBlock): ProviderUserBlock {
  switch (block.type) {
    case "document":
      return {
        type: "file_text",
        name: block.name,
        text: block.text
          ? cutAttachmentText(block.text)
          : `[A PDF named "${block.name}" was attached here. Its text could not be read for the summary.]`,
      };
    case "file_text": {
      const text = cutAttachmentText(block.text);
      return text === block.text ? block : { ...block, text };
    }
    case "text":
    case "image":
    case "video":
    case "audio":
      return block;
  }
}

function shortenedResult(result: ProviderToolResult): ProviderToolResult {
  const output = cutToolOutput(result.output, summaryToolOutputChars);
  return output === result.output ? result : { ...result, output };
}

export function shortenedRounds(rounds: ProviderRound[]): ProviderRound[] {
  return rounds.map((round) => ({ ...round, toolResults: round.toolResults.map(shortenedResult) }));
}

export function fitsUncut(turns: ProviderTurn[], limitTokens: number): boolean {
  return turnsTokens(turns) <= limitTokens / 2;
}

export function fittedForSummary(turns: ProviderTurn[], limitTokens: number): ProviderTurn[] {
  if (fitsUncut(turns, limitTokens)) return turns;
  const shortened = turns.map((turn) =>
    turn.role === "assistant"
      ? { ...turn, rounds: shortenedRounds(turn.rounds) }
      : { ...turn, blocks: turn.blocks.map(shortenedBlock) },
  );
  const sizes = shortened.map(turnTokens);
  let total = sizes.reduce((sum, size) => sum + size, 0);
  let start = 0;
  while (start < shortened.length - 1 && total > limitTokens) {
    total -= sizes[start] ?? 0;
    start += 1;
  }
  while (start < shortened.length - 1 && shortened[start]?.role !== "user") start += 1;
  return shortened.slice(start);
}
