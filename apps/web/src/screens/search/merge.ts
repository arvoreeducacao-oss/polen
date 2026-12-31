import type { Conversation, DriveLink, DriveSearchResult } from "@polen/shared";

export type LocalResult = { conversation: Conversation; snippet: string | null };

export type MergedResult =
  { source: "local"; key: string; local: LocalResult } | { source: "drive"; key: string; drive: DriveSearchResult };

export function mergeResults(
  local: readonly LocalResult[],
  drive: readonly DriveSearchResult[],
  links: readonly DriveLink[],
): MergedResult[] {
  const shownLocally = new Set(local.map((result) => result.conversation.id));
  const savedFromHere = new Set(
    links.filter((link) => link.kind === "conversation" && shownLocally.has(link.localId)).map((link) => link.itemId),
  );
  const fromDrive = drive.filter((result) => !savedFromHere.has(result.item.id));
  const merged: MergedResult[] = [];
  for (let index = 0; index < Math.max(local.length, fromDrive.length); index += 1) {
    const driveResult = fromDrive[index];
    const localResult = local[index];
    if (driveResult) merged.push({ source: "drive", key: `drive:${driveResult.item.id}`, drive: driveResult });
    if (localResult) merged.push({ source: "local", key: `local:${localResult.conversation.id}`, local: localResult });
  }
  return merged;
}

function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

export function queryWords(query: string): string[] {
  return [...new Set(fold(query).match(/[\p{L}\p{N}]+/gu) ?? [])].slice(0, 12);
}

export function highlightParts(text: string, words: readonly string[]): { text: string; match: boolean }[] {
  if (words.length === 0 || text.length === 0) return text ? [{ text, match: false }] : [];
  const chars = [...text];
  let flat = "";
  const charAt: number[] = [];
  chars.forEach((char, index) => {
    for (const piece of fold(char)) {
      flat += piece;
      charAt.push(index);
    }
  });
  const marked = new Array<boolean>(chars.length).fill(false);
  for (const word of words) {
    let from = 0;
    for (;;) {
      const at = flat.indexOf(word, from);
      if (at < 0) break;
      const startsWord = at === 0 || !/[\p{L}\p{N}]/u.test(flat[at - 1] ?? "");
      if (startsWord) {
        for (let position = at; position < at + word.length; position += 1) {
          const charIndex = charAt[position];
          if (charIndex !== undefined) marked[charIndex] = true;
        }
      }
      from = at + word.length;
    }
  }
  const parts: { text: string; match: boolean }[] = [];
  chars.forEach((char, index) => {
    const match = marked[index] ?? false;
    const last = parts.at(-1);
    if (last && last.match === match) last.text += char;
    else parts.push({ text: char, match });
  });
  return parts;
}
