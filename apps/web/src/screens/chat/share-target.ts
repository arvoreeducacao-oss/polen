import type { Conversation, Message } from "@polen/shared";
import type { SaveTarget } from "../drive/save-dialog.tsx";

export function shareTargetOf(
  conversation: Pick<Conversation, "id" | "kind" | "incognito">,
  messages: readonly Message[],
  title: string,
): SaveTarget | null {
  if (conversation.incognito || conversation.kind !== "chat") return null;
  return {
    kind: "conversation",
    id: conversation.id,
    title,
    messages: messages.filter((message) => message.status === "done").length,
    attachments: messages.flatMap((message) =>
      message.parts.flatMap((part) => {
        if (part.type === "attachment") return [part.name];
        if (part.type === "artifact" && part.kind === "image") return [part.title];
        return [];
      }),
    ),
  };
}
