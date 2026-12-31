import type { AttachmentPart, MessagePart, MessageRole } from "@polen/shared";

type MessageWithParts = { role: MessageRole; parts: MessagePart[] };

export type ConversationFileSource = { listMessages: (conversationId: string) => Promise<MessageWithParts[]> };

export function filesOfMessages(messages: readonly MessageWithParts[]): AttachmentPart[] {
  const found: AttachmentPart[] = [];
  for (const message of messages) {
    for (const part of message.parts) {
      if (part.type !== "attachment") continue;
      if (message.role === "user" || part.origin === "connector") found.push(part);
    }
  }
  return found;
}

export async function conversationFiles(
  source: ConversationFileSource,
  conversationId: string,
): Promise<AttachmentPart[]> {
  return filesOfMessages(await source.listMessages(conversationId));
}
