import { agentToolNames } from "@polen/shared";
import type { ProviderToolCall, ProviderTurn, ProviderUserBlock } from "../types.ts";

export function lastUserTurn(turns: ProviderTurn[]): Extract<ProviderTurn, { role: "user" }> | null {
  for (let index = turns.length - 1; index >= 0; index -= 1) {
    const turn = turns[index];
    if (turn?.role === "user") return turn;
  }
  return null;
}

export function turnsTheSessionMissed(
  turns: ProviderTurn[],
  connectionId: string,
  seenSeq: number | null,
): ProviderTurn[] {
  const latest = lastUserTurn(turns);
  return turns.filter((turn) => {
    if (turn === latest) return false;
    if (seenSeq !== null && turn.seq <= seenSeq) return false;
    if (turn.role === "assistant" && turn.connectionId === connectionId && seenSeq !== null) return false;
    return true;
  });
}

export function renderTranscript(turns: ProviderTurn[]): string {
  const lines: string[] = [];
  for (const turn of turns) {
    if (turn.role === "user") {
      const text = turn.blocks
        .map((block) => describeUserBlock(block))
        .filter(Boolean)
        .join("\n");
      lines.push(`User:\n${text}`);
    } else {
      const text = turn.rounds
        .flatMap((round) => [round.text, ...round.toolCalls.flatMap(describeSentMessage)])
        .filter((part) => part.trim())
        .join("\n");
      if (text) lines.push(`Assistant:\n${text}`);
    }
  }
  return lines.join("\n\n");
}

export function withEarlierConversation(missed: ProviderTurn[], prompt: string): string {
  if (missed.length === 0) return prompt;
  return [
    "Here is the conversation so far, for context:",
    "<conversation>",
    renderTranscript(missed),
    "</conversation>",
    "",
    prompt,
  ].join("\n");
}

function describeSentMessage(call: ProviderToolCall): string[] {
  const input = call.input as { text?: unknown } | null;
  if (call.name !== agentToolNames.message || typeof input?.text !== "string") return [];
  return [`[sent with ${agentToolNames.message}] ${input.text}`];
}

function describeUserBlock(block: ProviderUserBlock): string {
  switch (block.type) {
    case "text":
      return block.text;
    case "file_text":
      return `<file name="${block.name}">\n${block.text}\n</file>`;
    case "image":
      return "[image]";
    case "document":
      return block.text ? `<file name="${block.name}">\n${block.text}\n</file>` : `[file ${block.name}]`;
    case "video":
      return `[video ${block.name}]`;
    case "audio":
      return `[audio ${block.name}]`;
  }
}

export function userText(blocks: ProviderUserBlock[]): string {
  return blocks
    .filter((block) => block.type === "text" || block.type === "file_text" || (block.type === "document" && block.text))
    .map((block) => describeUserBlock(block))
    .join("\n\n");
}
