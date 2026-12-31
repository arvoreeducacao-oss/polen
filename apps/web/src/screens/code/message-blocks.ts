import type { MessagePart, ScreensPart, ToolPart } from "@polen/shared";
import { answerArtifacts, type AnswerArtifact } from "../../lib/work-timeline.ts";

export type MessageBlock =
  | { type: "tools"; parts: ToolPart[] }
  | { type: "text"; text: string; index: number }
  | { type: "reasoning"; text: string }
  | { type: "notice"; part: Extract<MessagePart, { type: "notice" }> }
  | { type: "artifact"; artifact: AnswerArtifact }
  | { type: "screens"; part: ScreensPart };

export function messageBlocks(parts: readonly MessagePart[]): MessageBlock[] {
  const blocks: MessageBlock[] = [];
  const artifacts = answerArtifacts(parts);
  const lastScreens = new Map(
    parts.flatMap((part, index) => (part.type === "screens" ? [[part.itemId, index] as const] : [])),
  );
  parts.forEach((part: MessagePart | undefined, index) => {
    if (!part) return;
    const last = blocks[blocks.length - 1];
    if (part.type === "tool") {
      if (last?.type === "tools") last.parts.push(part);
      else blocks.push({ type: "tools", parts: [part] });
    } else if (part.type === "text" && part.text.trim()) {
      blocks.push({ type: "text", text: part.text, index });
    } else if (part.type === "reasoning" && part.text.trim()) {
      if (last?.type === "reasoning") last.text += part.text;
      else blocks.push({ type: "reasoning", text: part.text });
    } else if (part.type === "notice") {
      blocks.push({ type: "notice", part });
    } else if (part.type === "artifact") {
      const artifact = artifacts.get(part.artifactId);
      if (artifact?.firstIndex === index) blocks.push({ type: "artifact", artifact });
    } else if (part.type === "screens" && lastScreens.get(part.itemId) === index) {
      blocks.push({ type: "screens", part });
    }
  });
  return blocks;
}

export const sidePanelKeys = ["artifact", "v", "changes", "versions", "screens", "proposal", "screen"] as const;

export function sidePanelOpen(params: URLSearchParams): boolean {
  return params.has("artifact") || params.has("screens");
}

export function withoutSidePanel(params: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const key of sidePanelKeys) next.delete(key);
  return next;
}
