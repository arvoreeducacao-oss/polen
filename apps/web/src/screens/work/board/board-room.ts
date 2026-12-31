import { z } from "zod";
import { roomUserFrom, type RoomUser } from "../editable/document/document-room.ts";

export const presenceBoardField = "board";

const coordinate = z.number().finite().min(-10_000_000).max(10_000_000);
const maxSelected = 200;

const BoardPresence = z.object({
  pointer: z.object({ x: coordinate, y: coordinate }).nullable(),
  button: z.enum(["up", "down"]),
  selected: z.array(z.string().min(1).max(100)).max(maxSelected),
});

export type BoardPresence = z.infer<typeof BoardPresence>;

export type BoardCollaborator = {
  id: string;
  username: string;
  color: { background: string; stroke: string };
  pointer?: { x: number; y: number; tool: "pointer" };
  button: "up" | "down";
  selectedElementIds: Record<string, true>;
};

export function boardPresence(
  pointer: { x: number; y: number } | null,
  button: "up" | "down",
  selected: readonly string[],
): BoardPresence {
  return { pointer, button, selected: selected.slice(0, maxSelected) };
}

function collaboratorOf(user: RoomUser, presence: BoardPresence | null): BoardCollaborator {
  return {
    id: user.personId,
    username: user.name,
    color: { background: user.color, stroke: user.color },
    ...(presence?.pointer ? { pointer: { ...presence.pointer, tool: "pointer" as const } } : {}),
    button: presence?.button ?? "up",
    selectedElementIds: Object.fromEntries((presence?.selected ?? []).map((id) => [id, true as const])),
  };
}

export function boardCollaborators(
  states: ReadonlyMap<number, unknown>,
  self: { clientId: number; personId: string },
): Map<string, BoardCollaborator> {
  const collaborators = new Map<string, BoardCollaborator>();
  for (const [clientId, state] of states) {
    if (clientId === self.clientId || typeof state !== "object" || state === null) continue;
    const user = roomUserFrom(state);
    if (!user || user.personId === self.personId) continue;
    const parsed = BoardPresence.safeParse((state as Record<string, unknown>)[presenceBoardField]);
    collaborators.set(String(clientId), collaboratorOf(user, parsed.success ? parsed.data : null));
  }
  return collaborators;
}

export function removedInRoom(shown: readonly { id: string }[], next: readonly { id: string }[]): Set<string> {
  const kept = new Set(next.map((element) => element.id));
  return new Set(shown.filter((element) => !kept.has(element.id)).map((element) => element.id));
}
