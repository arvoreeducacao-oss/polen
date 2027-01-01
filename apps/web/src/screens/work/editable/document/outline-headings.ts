import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { mentionText } from "./mention-text.ts";

export type OutlineHeading = { id: string; depth: number; text: string };

const deepest = 3;

function headingText(heading: ProseMirrorNode): string {
  return heading
    .textBetween(0, heading.content.size, "", (leaf) => (leaf.type.name === "mention" ? mentionText(leaf) : " "))
    .replace(/\s+/g, " ")
    .trim();
}

export function headingsOf(doc: ProseMirrorNode): OutlineHeading[] {
  const found: { id: string; level: number; text: string }[] = [];
  doc.descendants((node, _pos, parent) => {
    if (node.type.name === "heading" && typeof parent?.attrs.id === "string") {
      const text = headingText(node);
      if (text) found.push({ id: parent.attrs.id, level: Number(node.attrs.level) || 1, text });
    }
    return !node.isTextblock && node.type.name !== "table";
  });
  const top = Math.min(...found.map((heading) => heading.level));
  return found.map(({ id, level, text }) => ({ id, depth: Math.min(level - top, deepest), text }));
}

export function sameHeadings(one: readonly OutlineHeading[], other: readonly OutlineHeading[]): boolean {
  return (
    one.length === other.length &&
    one.every(({ id, depth, text }, index) => {
      const against = other[index];
      return against?.id === id && against.depth === depth && against.text === text;
    })
  );
}

export function lastAbove(
  count: number,
  line: number,
  topOf: (index: number) => number,
  isShown: (index: number) => boolean,
): number {
  let low = 0;
  let high = count;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (topOf(middle) <= line) low = middle + 1;
    else high = middle;
  }
  let last = low - 1;
  while (last >= 0 && !isShown(last)) last -= 1;
  return last;
}

export function fewerHeadings(headings: readonly OutlineHeading[], most: number): readonly OutlineHeading[] {
  let shown = headings;
  for (let depth = deepest; depth > 0 && shown.length > most; depth -= 1)
    shown = shown.filter((heading) => heading.depth < depth);
  if (shown.length <= most) return shown;
  const share = most / shown.length;
  return shown.filter((_, index) => Math.floor(index * share) !== Math.floor((index - 1) * share));
}

export function shownFor(
  headings: readonly OutlineHeading[],
  shown: readonly OutlineHeading[],
  read: string | null,
): string | null {
  const visible = new Set(shown.map((heading) => heading.id));
  const at = headings.findIndex((heading) => heading.id === read);
  return headings.slice(0, at + 1).findLast((heading) => visible.has(heading.id))?.id ?? null;
}
