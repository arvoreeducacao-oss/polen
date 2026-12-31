import { designFrameNumber, type Design, type DesignFrame } from "@polen/shared";

export type TextMatch = readonly (readonly [start: number, end: number])[];

export type GoToFrame = {
  frame: DesignFrame;
  number: number;
  section: string | null;
  name: TextMatch | null;
  route: TextMatch | null;
};

export type GoToSection = { id: string; name: string; count: number; match: TextMatch | null };

export type GoToResults = { frames: GoToFrame[]; sections: GoToSection[] };

export const goToFrameLimit = 50;

const numberQueryPattern = /^#?(\d{1,6})$/;

function folded(text: string): { text: string; origin: number[] } {
  let out = "";
  const origin: number[] = [];
  Array.from(text).forEach((char, index) => {
    const plain = char.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
    for (const piece of plain) {
      out += piece;
      origin.push(index);
    }
  });
  return { text: out, origin };
}

export function findInText(text: string, query: string): TextMatch | null {
  const words = query
    .trim()
    .split(/\s+/)
    .map((word) => folded(word).text)
    .filter(Boolean);
  if (words.length === 0) return null;
  const haystack = folded(text);
  const chars = Array.from(text);
  const offset = (index: number) => chars.slice(0, index).join("").length;
  const ranges: (readonly [number, number])[] = [];
  for (const word of words) {
    const at = haystack.text.indexOf(word);
    if (at < 0) return null;
    const start = haystack.origin[at] ?? 0;
    const last = haystack.origin[at + word.length - 1] ?? start;
    ranges.push([offset(start), offset(last + 1)]);
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: (readonly [number, number])[] = [];
  for (const range of ranges) {
    const previous = merged.at(-1);
    if (previous && range[0] <= previous[1]) merged[merged.length - 1] = [previous[0], Math.max(previous[1], range[1])];
    else merged.push(range);
  }
  return merged;
}

export function goToResults(design: Pick<Design, "frames" | "sections">, query: string): GoToResults {
  const sections = design.sections ?? [];
  const sectionName = new Map(sections.map((section) => [section.id, section.name] as const));
  const counts = new Map<string, number>();
  for (const frame of design.frames) {
    if (frame.section) counts.set(frame.section, (counts.get(frame.section) ?? 0) + 1);
  }
  const trimmed = query.trim();
  const wantedNumber = numberQueryPattern.exec(trimmed);
  const ranked: { hit: GoToFrame; rank: number }[] = [];
  for (const frame of design.frames) {
    const number = designFrameNumber(design, frame);
    const section = frame.section ? (sectionName.get(frame.section) ?? null) : null;
    const name = findInText(frame.name, trimmed);
    const route = frame.route ? findInText(frame.route, trimmed) : null;
    const hit = { frame, number, section, name, route };
    if (!trimmed) ranked.push({ hit, rank: 0 });
    else if (wantedNumber && Number(wantedNumber[1]) === number) ranked.push({ hit, rank: 0 });
    else if (name) ranked.push({ hit, rank: name[0]?.[0] === 0 ? 1 : 2 });
    else if (route) ranked.push({ hit, rank: 3 });
  }
  ranked.sort((a, b) => a.rank - b.rank || a.hit.number - b.hit.number);
  const sectionHits: GoToSection[] = [];
  for (const section of sections) {
    const count = counts.get(section.id) ?? 0;
    if (count === 0) continue;
    const match = findInText(section.name, trimmed);
    if (trimmed && !match) continue;
    sectionHits.push({ id: section.id, name: section.name, count, match });
  }
  return { frames: ranked.slice(0, goToFrameLimit).map((entry) => entry.hit), sections: sectionHits };
}
