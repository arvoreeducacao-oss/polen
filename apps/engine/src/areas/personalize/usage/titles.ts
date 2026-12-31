import { costMicros } from "@polen/shared";
import type { TitleWriter } from "../../../chat/chat-service.ts";
import type { ChatRepository } from "../../../chat/repository.ts";
import type { ConnectionService } from "../../../connections/service.ts";
import type { UsageRecorder } from "../../../usage/recorder.ts";
import type { UsageService } from "./service.ts";

const titleTimeoutMs = 45_000;
const maxQuestionCharacters = 2000;
const maxAnswerCharacters = 1000;

const titleSystemPrompt =
  "You name chats. Reply with a title of two to six words for the chat below, in the language of the person's message. Reply with the title only: no quotes, no final period, no markdown.";

function escapeText(value: string): string {
  return value.replace(/[<>&]/g, (character) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" })[character] ?? character);
}

export function aiTitleWriter(options: {
  usage: UsageService;
  connections: ConnectionService;
  repository: ChatRepository;
  recorder: UsageRecorder;
}): TitleWriter {
  const { usage, connections, repository, recorder } = options;
  return async ({ conversationId, question, answer }) => {
    const conversation = await repository.getConversation(conversationId);
    if (!conversation || conversation.incognito) return null;
    const selection = (await usage.jobs()).titles;
    if (!selection) return null;
    const connection = await connections.get(selection.connectionId);
    const option = await connections.findModel(selection.connectionId, selection.modelId);
    if (!connection || connection.status !== "ready" || !option) return null;
    if (await usage.blocks(selection)) return null;

    const adapter = connections.adapterFor(connection);
    const chat = [
      `<message>${escapeText(question.slice(0, maxQuestionCharacters))}</message>`,
      answer ? `<answer>${escapeText(answer.slice(0, maxAnswerCharacters))}</answer>` : "",
    ].join("\n");
    let title = "";
    for await (const event of adapter.stream({
      modelId: selection.modelId,
      system: titleSystemPrompt,
      turns: [{ role: "user", blocks: [{ type: "text", text: chat }], seq: 0 }],
      pendingRounds: [],
      tools: [],
      effort: null,
      supportsEffort: false,
      webSearch: false,
      conversationId: `${conversationId}-title`,
      toolBridge: null,
      signal: AbortSignal.timeout(titleTimeoutMs),
    })) {
      if (event.type === "text") title += event.text;
      if (event.type === "usage")
        await recorder.record({
          connectionId: selection.connectionId,
          modelId: selection.modelId,
          purpose: "title",
          inputTokens: event.inputTokens,
          outputTokens: event.outputTokens,
          costMicros:
            event.costUsd !== null
              ? Math.round(event.costUsd * 1_000_000)
              : costMicros(
                  event.inputTokens,
                  event.outputTokens,
                  option.inputPerMillionUsd,
                  option.outputPerMillionUsd,
                ),
        });
      if (event.type === "usage_window") await connections.recordUsageWindow(selection.connectionId, event.window);
    }
    return title.trim() || null;
  };
}
