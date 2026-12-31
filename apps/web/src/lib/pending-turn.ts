import type { Message } from "@polen/shared";

export type PendingTurn = { conversationId: string; text: string; after: number };

export type PendingView = { userText: string | null; waiting: boolean };

const idle: PendingView = { userText: null, waiting: false };

export function pendingView(messages: Message[], conversationId: string, pending: PendingTurn | null): PendingView {
  if (!pending || pending.conversationId !== conversationId) return idle;
  const added = messages.slice(pending.after);
  if (added.some((message) => message.role === "assistant")) return idle;
  const userArrived = added.some((message) => message.role === "user");
  return { userText: userArrived || !pending.text.trim() ? null : pending.text, waiting: true };
}

export function handoffText(state: unknown): string | null {
  if (typeof state !== "object" || state === null || !("pendingText" in state)) return null;
  return typeof state.pendingText === "string" ? state.pendingText : null;
}
