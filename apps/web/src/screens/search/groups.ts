import type { DriveItemKind, DriveLink, DriveOpened, ListedConversation } from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { dateGroupOf, dateGroups, type DateGroup } from "../files/my-files.ts";
import { dateGroupLabel } from "../files/recent.ts";
import type { MergedResult } from "./merge.ts";

export type ResultGroupId = "conversation" | "artifact" | "project" | "file" | "more";

export type ResultGroup = { id: ResultGroupId; label: MessageKey; results: MergedResult[] };

const groupOfKind: Record<DriveItemKind, ResultGroupId> = {
  conversation: "conversation",
  file: "file",
  artifact: "artifact",
  project: "project",
  folder: "more",
  page: "more",
  screens: "more",
};

const groupLabels: Record<ResultGroupId, MessageKey> = {
  conversation: "drive.search.kind.conversation",
  artifact: "drive.search.kind.artifact",
  project: "drive.search.kind.project",
  file: "drive.search.kind.file",
  more: "phoneScreens.search.more",
};

const filterOrder: readonly ResultGroupId[] = ["conversation", "artifact", "project", "file", "more"];

export function resultGroups(results: readonly MergedResult[], order = filterOrder): ResultGroup[] {
  return order.flatMap((id) => {
    const inside = results.filter(
      (result) => (result.source === "local" ? "conversation" : groupOfKind[result.drive.item.kind]) === id,
    );
    return inside.length > 0 ? [{ id, label: groupLabels[id], results: inside }] : [];
  });
}

export const groupPreview = 4;

export function shownInGroup(group: ResultGroup, grouped: boolean): { results: MergedResult[]; cut: boolean } {
  const cut = grouped && group.id !== "more" && group.results.length > groupPreview;
  return { results: cut ? group.results.slice(0, groupPreview) : group.results, cut };
}

export type RecentRow =
  | { source: "chat"; key: string; at: string; chat: ListedConversation }
  | { source: "drive"; key: string; at: string; opened: DriveOpened };

export type RecentGroup = { id: "pinned" | DateGroup; label: MessageKey; rows: RecentRow[] };

const recentLimit = 12;

function chatRow(chat: ListedConversation): RecentRow {
  return { source: "chat", key: `chat:${chat.id}`, at: chat.updatedAt, chat };
}

function openedRow(opened: DriveOpened): RecentRow {
  return { source: "drive", key: `drive:${opened.itemId}`, at: opened.openedAt, opened };
}

function byDate(rows: readonly RecentRow[], now: number): RecentGroup[] {
  return dateGroups.flatMap((id) => {
    const inside = rows.filter((row) => dateGroupOf(row.at, now) === id);
    return inside.length > 0 ? [{ id, label: dateGroupLabel[id], rows: inside }] : [];
  });
}

export function chatGroups(chats: readonly ListedConversation[], now: number): RecentGroup[] {
  const pinned = chats.filter((chat) => chat.pinned).map(chatRow);
  const others = chats.filter((chat) => !chat.pinned).map(chatRow);
  return [
    ...(pinned.length > 0 ? [{ id: "pinned" as const, label: "search.chats.pinned" as const, rows: pinned }] : []),
    ...byDate(others, now),
  ];
}

export function openedGroups(opened: readonly DriveOpened[], kind: DriveItemKind, now: number): RecentGroup[] {
  return byDate(opened.filter((item) => item.kind === kind).map(openedRow), now);
}

export function recentGroups(
  chats: readonly ListedConversation[],
  opened: readonly DriveOpened[],
  links: readonly DriveLink[],
  now: number,
): RecentGroup[] {
  const listed = new Set(chats.map((chat) => chat.id));
  const savedFromHere = new Set(
    links.filter((link) => link.kind === "conversation" && listed.has(link.localId)).map((link) => link.itemId),
  );
  const rows = [...chats.map(chatRow), ...opened.filter((item) => !savedFromHere.has(item.itemId)).map(openedRow)].sort(
    (one, other) => Date.parse(other.at) - Date.parse(one.at),
  );
  return byDate(rows.slice(0, recentLimit), now);
}
