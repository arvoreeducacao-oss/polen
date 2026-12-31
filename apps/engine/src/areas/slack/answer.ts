import {
  maxSlackAnswerChars,
  maxTurnProgressChars,
  maxTurnReportToolNameChars,
  maxTurnReportTools,
  nameConversationToolName,
  type Message,
  type MessagePart,
  type SlackTurnReport,
  type SlackTurnStart,
} from "@polen/shared";
import { meetingRoomMark } from "./instructions.ts";

const toolsWithoutPersonData = new Set(["web_search", nameConversationToolName]);
const cutShortNotices: ReadonlySet<string> = new Set(["refused", "step_limit", "context_full"]);

export function partsUsePersonData(parts: readonly MessagePart[]): boolean {
  return parts.some(
    (part) =>
      (part.type === "tool" && !toolsWithoutPersonData.has(part.name)) ||
      part.type === "skill" ||
      part.type === "artifact" ||
      part.type === "attachment",
  );
}

export function answerOf(parts: readonly MessagePart[]): string | null {
  const text = parts
    .flatMap((part) => (part.type === "text" ? [part.text.trim()] : []))
    .filter((chunk) => chunk.length > 0)
    .join("\n\n");
  if (!text) return null;
  return text.length > maxSlackAnswerChars ? `${text.slice(0, maxSlackAnswerChars - 1).trimEnd()}…` : text;
}

const roomLine = new RegExp(`^[\\s*_]*${meetingRoomMark}`);

export function withoutRoomLine(parts: readonly MessagePart[]): MessagePart[] | null {
  const index = parts.findLastIndex((part) => part.type === "text" && part.text.trim().length > 0);
  const last = parts[index];
  if (!last || last.type !== "text") return null;
  const lines = last.text.trimEnd().split("\n");
  if (!roomLine.test(lines.at(-1) ?? "")) return null;
  const kept = [...parts];
  kept[index] = { ...last, text: lines.slice(0, -1).join("\n").trimEnd() };
  return kept;
}

export function progressOf(parts: readonly MessagePart[]): string | null {
  let pending: string | null = null;
  let progress: string | null = null;
  for (const part of parts) {
    if (part.type === "text") {
      const line = part.text
        .split("\n")
        .map((candidate) => candidate.replace(/\s+/g, " ").trim())
        .find((candidate) => candidate.length > 0);
      if (line) pending = line;
    } else if (part.type === "tool" && part.name !== nameConversationToolName) {
      if (pending) progress = pending;
      pending = null;
    }
  }
  if (!progress) return null;
  return progress.length > maxTurnProgressChars
    ? `${progress.slice(0, maxTurnProgressChars - 1).trimEnd()}…`
    : progress;
}

export function cutShortCode(parts: readonly MessagePart[]): string | null {
  for (const part of parts) if (part.type === "notice" && cutShortNotices.has(part.code)) return part.code;
  return null;
}

export function turnReportOf(message: Pick<Message, "parts" | "model" | "usage">): SlackTurnReport {
  const tools = message.parts.flatMap((part) =>
    part.type === "tool" && part.name.length > 0
      ? [
          {
            name: part.name.slice(0, maxTurnReportToolNameChars),
            failed: part.status === "error" || part.status === "denied",
          },
        ]
      : [],
  );
  const cost = message.usage?.costMicros ?? null;
  return {
    model: message.model?.modelId.slice(0, 200) ?? null,
    tools: tools.slice(0, maxTurnReportTools),
    inputTokens: message.usage ? Math.max(0, message.usage.inputTokens) : null,
    outputTokens: message.usage ? Math.max(0, message.usage.outputTokens) : null,
    costMicros: cost === null ? null : Math.max(0, cost),
  };
}

function escapeText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeAttribute(value: string): string {
  return escapeText(value)
    .replace(/"/g, "&quot;")
    .replace(/[\r\n\t]+/g, " ");
}

export function slackTurnText(turn: SlackTurnStart): string {
  if (turn.thread.length === 0) return turn.text;
  const messages = turn.thread.map(
    (message) => `<message author="${escapeAttribute(message.author)}">${escapeText(message.text)}</message>`,
  );
  return `${turn.text}\n\n<slack_thread>\n${messages.join("\n")}\n</slack_thread>`;
}
