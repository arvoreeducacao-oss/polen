const minCharsPerMs = 0.06;
const catchUpMs = 280;

export function nextRevealLength(shown: number, target: number, elapsedMs: number): number {
  if (shown >= target) return target;
  const backlog = target - shown;
  const perMs = Math.max(minCharsPerMs, backlog / catchUpMs);
  return Math.min(target, shown + Math.max(1, Math.round(perMs * Math.max(0, elapsedMs))));
}

const openingMarker = /(^|[\s([{"'])(\*{1,3}|_{1,3}|~{1,2}|`{1,3})$/;
const listBullet = /^\s*\*\s/;
const unfinishedLink = /\[([^\]\n]*)\]\([^)\s]*$/;
const loneBlockMarker = /^\s{0,3}(#{1,6}|[-=]+|>)\s*$/;
const tableDelimiter = /^\s*\|?\s*:?-{3,}/;

function openFences(text: string): boolean {
  return (text.match(/^\s{0,3}(```|~~~)/gm) ?? []).length % 2 === 1;
}

function withoutCodeSpans(line: string): string {
  return line.replace(/`[^`]*`/g, "");
}

function healLine(line: string): string {
  let healed = line.replace(unfinishedLink, "$1").replace(openingMarker, "$1");
  if ((healed.match(/`/g) ?? []).length % 2 === 1) healed = `${healed}\``;
  const plain = withoutCodeSpans(healed).replace(listBullet, "");
  const bold = (plain.match(/\*\*/g) ?? []).length % 2 === 1;
  const italic = (plain.replace(/\*\*/g, "").match(/\*/g) ?? []).length % 2 === 1;
  if (italic) healed = `${healed.trimEnd()}*`;
  if (bold) healed = `${healed.trimEnd()}**`;
  return healed;
}

function dropUnfinishedTable(lines: string[]): string[] {
  let start = lines.length;
  while (start > 0 && lines[start - 1]?.trimStart().startsWith("|")) start -= 1;
  if (start === lines.length) return lines;
  const table = lines.slice(start);
  if (!table.some((line) => tableDelimiter.test(line))) return lines.slice(0, start);
  const last = table[table.length - 1] ?? "";
  return last.trimEnd().endsWith("|") ? lines : lines.slice(0, -1);
}

export function healStreamingMarkdown(text: string): string {
  if (!text || openFences(text)) return text;
  const lines = dropUnfinishedTable(text.split("\n"));
  const last = lines[lines.length - 1];
  if (last === undefined) return "";
  if (loneBlockMarker.test(last)) return lines.slice(0, -1).join("\n");
  lines[lines.length - 1] = healLine(last);
  return lines.join("\n");
}
