import type { ArtifactSelectionPart, LiveViewStatePart, QuotePart } from "@polen/shared";
import type { FileService } from "../files/service.ts";
import type { ProviderRound, ProviderTurn, ProviderUserBlock } from "../providers/types.ts";
import { lastCompaction, summaryTurn } from "./compaction.ts";
import type { StoredMessage } from "./repository.ts";

export async function buildTurns(history: StoredMessage[], files: FileService): Promise<ProviderTurn[]> {
  const turns: ProviderTurn[] = [];
  const groups = new Map<string, StoredMessage[]>();
  for (const message of history) {
    if (message.compareGroup) {
      const group = groups.get(message.compareGroup) ?? [];
      group.push(message);
      groups.set(message.compareGroup, group);
    }
  }
  const chosen = (message: StoredMessage) => {
    if (!message.compareGroup) return true;
    const group = groups.get(message.compareGroup) ?? [];
    return (group.find((candidate) => candidate.chosen) ?? group[0])?.id === message.id;
  };
  const compacted = [...history]
    .reverse()
    .find(
      (message) =>
        message.role === "assistant" &&
        message.status !== "streaming" &&
        chosen(message) &&
        lastCompaction(message.parts),
    );
  const compaction = compacted ? lastCompaction(compacted.parts) : null;
  for (const message of history) {
    if (compacted && compaction) {
      if (message.seq < compacted.seq) continue;
      if (message.id === compacted.id) {
        turns.push(summaryTurn(compaction.summary, message.seq, false));
        const after = message.rounds.slice(compaction.round);
        if (after.length > 0)
          turns.push({
            role: "assistant",
            rounds: after,
            seq: message.seq,
            connectionId: message.model?.connectionId ?? null,
          });
        continue;
      }
    }
    if (message.role === "user") {
      const blocks = await userBlocks(message, files);
      const previous = turns[turns.length - 1];
      if (previous?.role === "user") {
        turns[turns.length - 1] = { role: "user", blocks: [...previous.blocks, ...blocks], seq: message.seq };
        continue;
      }
      turns.push({ role: "user", blocks, seq: message.seq });
      continue;
    }
    if (message.status === "streaming") continue;
    if (!chosen(message)) continue;
    const rounds = message.rounds.length > 0 ? message.rounds : roundsFromParts(message);
    if (rounds.length === 0) continue;
    turns.push({ role: "assistant", rounds, seq: message.seq, connectionId: message.model?.connectionId ?? null });
  }
  return turns;
}

async function userBlocks(message: StoredMessage, files: FileService): Promise<ProviderUserBlock[]> {
  const blocks: ProviderUserBlock[] = [];
  for (const part of message.parts) {
    if (part.type === "attachment") {
      const block = await files.toProviderBlock(part.fileId);
      if (block) blocks.push(block);
      if (block?.type === "image") blocks.push({ type: "text", text: pictureText(part) });
    }
  }
  for (const part of message.parts) {
    if (part.type === "artifact_selection") blocks.push({ type: "text", text: selectionText(part) });
    if (part.type === "live_view_state") blocks.push({ type: "text", text: viewStateText(part) });
    if (part.type === "quote") blocks.push({ type: "text", text: quoteText(part) });
  }
  for (const part of message.parts) {
    if (part.type === "text" && part.text) blocks.push({ type: "text", text: part.text });
  }
  return blocks;
}

export function pictureText(picture: { name: string; fileId: string }): string {
  return `The picture above is the attached file ${JSON.stringify(picture.name)}, file id ${picture.fileId}. To place it as it is in something you make, use src="moss-file:${picture.fileId}".`;
}

export function selectionText(selection: ArtifactSelectionPart): string {
  return `The person selected ${selection.label} in "${selection.title}" (${selection.artifactId}, version ${selection.version}). Targets: ${selection.targets.join(", ")}. Change only these unless the request says otherwise.`;
}

export function viewStateText(view: LiveViewStatePart): string {
  const state = view.state ? ` Its state: ${JSON.stringify(view.state)}.` : "";
  return `On screen in your live view "${view.title}" (${view.viewId}), the person sees: ${view.label}.${state} "This", "that" or "these" in their message point at what it shows.`;
}

export function quoteText(quote: QuotePart): string {
  return `The person is replying to this earlier message of yours: ${JSON.stringify(quote.text)}. Read what follows as the answer to it.`;
}

function roundsFromParts(message: StoredMessage): ProviderRound[] {
  const text = message.parts
    .filter((part) => part.type === "text")
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("");
  if (!text.trim()) return [];
  return [{ text, toolCalls: [], toolResults: [], native: null }];
}
