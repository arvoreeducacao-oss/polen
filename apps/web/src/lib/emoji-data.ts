import { z } from "zod";
import type { Locale } from "@polen/shared/i18n";
import { agentReactionPattern } from "@polen/shared";

const EmojiRow = z.object({
  label: z.string(),
  unicode: z.string(),
  group: z.number().optional(),
  order: z.number().optional(),
  tags: z.array(z.string()).optional(),
  skins: z.array(z.object({ unicode: z.string() })).optional(),
});

export const emojiGroups = [
  "smileys",
  "people",
  "nature",
  "food",
  "travel",
  "activities",
  "objects",
  "symbols",
  "flags",
] as const;
export type EmojiGroupName = (typeof emojiGroups)[number];

const groupNames: Partial<Record<number, EmojiGroupName>> = {
  0: "smileys",
  1: "people",
  3: "nature",
  4: "food",
  5: "travel",
  6: "activities",
  7: "objects",
  8: "symbols",
  9: "flags",
};

export type EmojiEntry = {
  emoji: string;
  label: string;
  search: string;
  group: EmojiGroupName;
  skins: string[];
};

export function foldText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();
}

export function emojiEntries(raw: unknown): EmojiEntry[] {
  const entries: (EmojiEntry & { order: number })[] = [];
  for (const row of EmojiRow.array().parse(raw)) {
    const group = row.group === undefined ? undefined : groupNames[row.group];
    if (!group || !agentReactionPattern.test(row.unicode)) continue;
    entries.push({
      emoji: row.unicode,
      label: row.label,
      search: foldText([row.label, ...(row.tags ?? [])].join(" ")),
      group,
      skins: (row.skins ?? []).slice(0, 5).map((skin) => skin.unicode),
      order: row.order ?? 0,
    });
  }
  return entries.sort((a, b) => a.order - b.order);
}

export function searchEmoji(entries: EmojiEntry[], query: string): EmojiEntry[] {
  const words = foldText(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return entries;
  const starts = (entry: EmojiEntry, word: string) => ` ${entry.search}`.includes(` ${word}`);
  const found = entries.filter((entry) => entry.emoji === query.trim() || words.every((word) => starts(entry, word)));
  const exact = (entry: EmojiEntry) => (foldText(entry.label).startsWith(words.join(" ")) ? 0 : 1);
  return found.sort((a, b) => exact(a) - exact(b));
}

export function withTone(entry: EmojiEntry, tone: number): string {
  return tone > 0 ? (entry.skins[tone - 1] ?? entry.emoji) : entry.emoji;
}

export async function loadEmoji(locale: Locale): Promise<EmojiEntry[]> {
  const data =
    locale === "pt-BR"
      ? await import("emojibase-data/pt/compact.json")
      : await import("emojibase-data/en/compact.json");
  return emojiEntries(data.default);
}

const recentKey = "polen.emoji.recent";
const toneKey = "polen.emoji.tone";
export const maxRecentEmoji = 18;

export function recentEmoji(): string[] {
  try {
    const parsed = z.array(z.string()).safeParse(JSON.parse(window.localStorage.getItem(recentKey) ?? "[]"));
    return parsed.success
      ? parsed.data.filter((emoji) => agentReactionPattern.test(emoji)).slice(0, maxRecentEmoji)
      : [];
  } catch {
    return [];
  }
}

export function rememberEmoji(emoji: string): void {
  try {
    const next = [emoji, ...recentEmoji().filter((item) => item !== emoji)].slice(0, maxRecentEmoji);
    window.localStorage.setItem(recentKey, JSON.stringify(next));
  } catch {
    return;
  }
}

export function storedTone(): number {
  try {
    const tone = Number(window.localStorage.getItem(toneKey) ?? 0);
    return Number.isInteger(tone) && tone >= 0 && tone <= 5 ? tone : 0;
  } catch {
    return 0;
  }
}

export function rememberTone(tone: number): void {
  try {
    window.localStorage.setItem(toneKey, String(tone));
  } catch {
    return;
  }
}
