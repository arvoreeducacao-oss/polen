import type { ArtifactAuthor } from "@polen/shared";
import type { ChatRepository } from "../../../chat/repository.ts";

export async function turnAuthor(
  chats: Pick<ChatRepository, "streamingModelLabel">,
  conversationId: string,
): Promise<ArtifactAuthor | null> {
  const model = (await chats.streamingModelLabel(conversationId))?.trim().slice(0, 120);
  return model ? { type: "ai", model } : null;
}
