import { z } from "zod";
import { roomUserFrom, type RoomUser } from "../document/document-room.ts";

export const presenceSlideField = "slide";

const maxSelected = 50;

const SlidePresence = z.object({
  slideId: z.string().min(1).max(100),
  selected: z.array(z.string().min(1).max(100)).max(maxSelected),
});

export type SlidePresence = z.infer<typeof SlidePresence>;

export type DeckPerson = { key: string; user: RoomUser; slideId: string; selected: string[] };

export function slidePresence(slideId: string, selected: readonly string[]): SlidePresence {
  return { slideId, selected: selected.slice(0, maxSelected) };
}

export function deckPeople(
  states: ReadonlyMap<number, unknown>,
  self: { clientId: number; personId: string },
): DeckPerson[] {
  const people: DeckPerson[] = [];
  for (const [clientId, state] of states) {
    if (clientId === self.clientId || typeof state !== "object" || state === null) continue;
    const user = roomUserFrom(state);
    if (!user || user.personId === self.personId) continue;
    const presence = SlidePresence.safeParse((state as Record<string, unknown>)[presenceSlideField]);
    if (presence.success) people.push({ key: String(clientId), user, ...presence.data });
  }
  return people;
}

export function personColor(user: RoomUser): string {
  return user.model ? "var(--accent)" : `var(--${user.hue})`;
}
