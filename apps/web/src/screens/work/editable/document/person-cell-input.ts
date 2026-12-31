export type PersonCellTyping = { query: string };

export function typingFromKey(event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey">): PersonCellTyping | null {
  if (event.metaKey || event.ctrlKey) return null;
  if (event.key === "Dead") return { query: "" };
  return event.key.length === 1 ? { query: event.key.trim() } : null;
}

export function typingFromInput(event: Pick<InputEvent, "inputType" | "data">): PersonCellTyping | null {
  return event.inputType.startsWith("insert") ? { query: event.data?.trim() ?? "" } : null;
}

const maxTransferredQuery = 100;

export function typingFromTransfer(text: string | undefined): PersonCellTyping {
  const firstLine = (text ?? "").split(/\r?\n/).find((line) => line.trim() !== "") ?? "";
  return { query: firstLine.trim().slice(0, maxTransferredQuery) };
}
