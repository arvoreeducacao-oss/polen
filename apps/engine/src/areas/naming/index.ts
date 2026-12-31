import { z } from "zod";
import { nameConversationToolName } from "@polen/shared";
import { headline } from "../../chat/chat-service.ts";
import type { ChatRepository } from "../../chat/repository.ts";
import type { StreamHub } from "../../chat/stream-hub.ts";
import type { ToolHandler } from "../../chat/turn-runner.ts";
import type { AreaContext, AreaModule } from "../context.ts";
import { parseToolInput, toolDefinition } from "../work/tool-schema.ts";

const NameConversationInput = z.object({
  title: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .describe("A short name for the chat, two to six words, in the language the person writes in."),
});

export const namingInstructions = [
  `When the subject of this chat becomes clear, or the chat moves on to a different subject for good, call ${nameConversationToolName} with a short name for it. Do not call it again while the subject stays the same, and do not mention the name in your answer.`,
];

export function nameConversationTool(deps: { repository: ChatRepository; hub: StreamHub }): ToolHandler {
  return {
    definition: toolDefinition(
      nameConversationToolName,
      "Name this chat in the sidebar. A name the person gave the chat is kept, and the tool says so.",
      NameConversationInput,
    ),
    run: async (input, { conversationId }) => {
      const parsed = parseToolInput(NameConversationInput, input);
      if (!parsed.ok) return { output: parsed.message, isError: true };
      const conversation = await deps.repository.getConversation(conversationId);
      if (!conversation) return { output: "This chat no longer exists.", isError: true };
      if (await deps.repository.titleByPerson(conversationId)) {
        return { output: `The person named this chat "${conversation.title}". The name stays.`, isError: false };
      }
      const title = headline(parsed.data.title);
      if (!title) return { output: "Give the chat a name with words in it.", isError: true };
      if (title === conversation.title) return { output: `The chat is already named "${title}".`, isError: false };
      await deps.repository.updateConversation(conversationId, { title });
      deps.hub.publish(conversationId, { type: "title", conversationId, title });
      return { output: `Named the chat "${title}".`, isError: false };
    },
  };
}

export function registerConversationNaming(context: AreaContext): AreaModule {
  return {
    routes: [],
    contributors: [
      async (conversationId: string) => {
        const conversation = await context.repository.getConversation(conversationId);
        if (!conversation || conversation.kind !== "chat") return { instructions: [], tools: [] };
        return {
          instructions: namingInstructions,
          tools: [nameConversationTool({ repository: context.repository, hub: context.hub })],
        };
      },
    ],
  };
}
