import { canDo, type DriveItem } from "@polen/shared";
import { ApiError } from "../../lib/api.ts";

export function toggleSelection(selected: ReadonlySet<string>, itemId: string): Set<string> {
  const next = new Set(selected);
  if (next.has(itemId)) next.delete(itemId);
  else next.add(itemId);
  return next;
}

export function selectRange(
  order: readonly string[],
  selected: ReadonlySet<string>,
  anchor: string | null,
  itemId: string,
): Set<string> {
  const from = anchor === null ? -1 : order.indexOf(anchor);
  const to = order.indexOf(itemId);
  if (from === -1 || to === -1) return toggleSelection(selected, itemId);
  const next = new Set(selected);
  for (const id of order.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(id);
  return next;
}

export function itemsToDrag(selected: ReadonlySet<string>, dragged: string): string[] {
  return selected.has(dragged) ? [...selected] : [dragged];
}

export function canDropOn(target: DriveItem, moving: readonly string[]): boolean {
  return target.kind === "folder" && !moving.includes(target.id) && canDo(target.access, "write", target.kind);
}

export type MoveOutcome = "moved" | "cancelled" | "failed" | "held";

export async function moveWithConfirmation(input: {
  itemIds: string[];
  destination: { id: string | null; title: string };
  move: (itemIds: string[], parentId: string | null, confirmAccessChange: boolean) => Promise<unknown>;
  confirm: (folderTitle: string) => boolean | Promise<boolean>;
}): Promise<MoveOutcome> {
  try {
    await input.move(input.itemIds, input.destination.id, false);
    return "moved";
  } catch (error) {
    if (error instanceof ApiError && error.code === "held") return "held";
    if (!(error instanceof ApiError) || error.code !== "access_change_unconfirmed") return "failed";
  }
  if (!(await input.confirm(input.destination.title))) return "cancelled";
  try {
    await input.move(input.itemIds, input.destination.id, true);
    return "moved";
  } catch (error) {
    return error instanceof ApiError && error.code === "held" ? "held" : "failed";
  }
}
