import { maxDriveCommentMentions } from "@polen/shared";

export type MentionMatch = { start: number; query: string };

export type PickedMention = { id: string; name: string };

const typingMention = /(^|\s)@([^\s@]{0,40})$/;

export function mentionAt(text: string, caret: number): MentionMatch | null {
  const found = typingMention.exec(text.slice(0, caret));
  if (!found) return null;
  const query = found[2] ?? "";
  return { start: caret - query.length - 1, query };
}

export function insertMention(
  text: string,
  caret: number,
  match: MentionMatch,
  name: string,
): { text: string; caret: number } {
  const inserted = `@${name} `;
  const after = text.slice(caret).replace(/^\s+/, "");
  return { text: `${text.slice(0, match.start)}${inserted}${after}`, caret: match.start + inserted.length };
}

export function mentionedIds(body: string, picked: readonly PickedMention[]): string[] {
  const ids: string[] = [];
  for (const mention of picked) {
    if (ids.includes(mention.id) || !body.includes(`@${mention.name}`)) continue;
    ids.push(mention.id);
    if (ids.length === maxDriveCommentMentions) break;
  }
  return ids;
}

export type BodyPart = { text: string } | { mention: { id: string; name: string } };

const nameEnd = /[\s.,;:!?)\]}"'\u2019]/;

export function bodyParts(body: string, mentions: readonly { id: string; name: string }[]): BodyPart[] {
  const byLength = [...mentions].filter((mention) => mention.name).sort((a, b) => b.name.length - a.name.length);
  const parts: BodyPart[] = [];
  let plain = "";
  let at = 0;
  while (at < body.length) {
    const startsWord = at === 0 || /\s|\(/.test(body[at - 1] ?? "");
    const found =
      body[at] === "@" && startsWord
        ? byLength.find((mention) => {
            if (!body.startsWith(mention.name, at + 1)) return false;
            const next = body[at + 1 + mention.name.length];
            return next === undefined || nameEnd.test(next);
          })
        : undefined;
    if (!found) {
      plain += body[at];
      at += 1;
      continue;
    }
    if (plain) parts.push({ text: plain });
    plain = "";
    parts.push({ mention: found });
    at += found.name.length + 1;
  }
  if (plain) parts.push({ text: plain });
  return parts;
}
