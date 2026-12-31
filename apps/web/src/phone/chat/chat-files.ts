import type { AttachmentPart, Message, MessagePart, ScreensPart } from "@polen/shared";

type ArtifactPart = Extract<MessagePart, { type: "artifact" }>;

export type ChatFiles = { made: (ArtifactPart | ScreensPart)[]; sent: AttachmentPart[] };

export function filesOfChat(messages: readonly Message[]): ChatFiles {
  const made = new Map<string, ArtifactPart | ScreensPart>();
  const sent = new Map<string, AttachmentPart>();
  for (const message of messages) {
    for (const part of message.parts) {
      if (part.type === "attachment") sent.set(part.fileId, part);
      else if (part.type === "artifact" || part.type === "screens") {
        const key = part.type === "artifact" ? part.artifactId : `screens:${part.itemId}`;
        made.delete(key);
        made.set(key, part);
      }
    }
  }
  return { made: [...made.values()].reverse(), sent: [...sent.values()].reverse() };
}

const dayMs = 86_400_000;

export function sinceDay(locale: string, iso: string, now: Date = new Date()): string {
  const at = new Date(iso);
  const midnight = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const days = Math.round((midnight(at) - midnight(now)) / dayMs);
  if (days >= -1) return new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(Math.min(days, 0), "day");
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "long",
    ...(at.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  }).format(at);
}
