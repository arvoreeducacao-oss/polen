import type { Message, MessagePart } from "@polen/shared";

export type ArtifactPartEntry = { messageId: string; part: Extract<MessagePart, { type: "artifact" }> };
export type ScreensPartEntry = { messageId: string; part: Extract<MessagePart, { type: "screens" }> };

export type ArtifactWatch = {
  seen: ReadonlySet<string>;
  known: ReadonlySet<string>;
  live: ReadonlySet<string>;
};

function partKey(entry: ArtifactPartEntry): string {
  return `${entry.part.artifactId}:${entry.part.version}`;
}

function screensKey(entry: ScreensPartEntry): string {
  return `screens:${entry.part.itemId}:${entry.part.screen ?? ""}:${entry.part.version ?? 0}`;
}

export function screensPartsOf(messages: readonly Message[]): ScreensPartEntry[] {
  return messages.flatMap((message) =>
    message.parts.flatMap((part) => (part.type === "screens" ? [{ messageId: message.id, part }] : [])),
  );
}

export function artifactPartsOf(messages: readonly Message[]): ArtifactPartEntry[] {
  return messages.flatMap((message) =>
    message.parts.flatMap((part) => (part.type === "artifact" ? [{ messageId: message.id, part }] : [])),
  );
}

export function watchArtifacts(
  messages: readonly Message[],
  previous: ArtifactWatch | null,
  startedHere = false,
): { watch: ArtifactWatch; fresh: ArtifactPartEntry[]; freshScreens: ScreensPartEntry[] } {
  const live = new Set(previous?.live ?? []);
  for (const message of messages) {
    const appeared = previous ? !previous.known.has(message.id) : startedHere && message.role === "assistant";
    if (message.status === "streaming" || appeared) live.add(message.id);
  }
  const parts = artifactPartsOf(messages);
  const seen = new Set(previous?.seen ?? []);
  const fresh = parts.filter((entry) => live.has(entry.messageId) && !seen.has(partKey(entry)));
  for (const entry of parts) seen.add(partKey(entry));
  const screens = screensPartsOf(messages);
  const freshScreens = screens.filter((entry) => live.has(entry.messageId) && !seen.has(screensKey(entry)));
  for (const entry of screens) seen.add(screensKey(entry));
  return { watch: { seen, known: new Set(messages.map((message) => message.id)), live }, fresh, freshScreens };
}
