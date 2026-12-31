const mentionPattern = /<@([A-Z0-9]{1,32})(?:\|[^>]*)?>/g;
const channelPattern = /<#[A-Z0-9]{1,32}\|([^>]*)>/g;
const linkPattern = /<((?:https?|mailto):[^|>\s]+)(?:\|([^>]*))?>/g;
const specialPattern = /<![a-z]+(?:\^[A-Z0-9]+)?(?:\|([^>]*))?>/g;

function decodeEntities(text: string): string {
  return text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

export function readableSlackText(text: string, names: ReadonlyMap<string, string>, botUserId: string): string {
  return decodeEntities(
    text
      .replace(mentionPattern, (_match, id: string) => (id === botUserId ? "" : `@${names.get(id) ?? id}`))
      .replace(channelPattern, (_match, name: string) => `#${name}`)
      .replace(linkPattern, (_match, url: string, label: string | undefined) => (label ? `${label} (${url})` : url))
      .replace(specialPattern, (_match, label: string | undefined) => (label ? `@${label}` : "")),
  )
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

export function mentionedIds(text: string): string[] {
  return [...new Set([...text.matchAll(mentionPattern)].map((match) => match[1] ?? ""))].filter(Boolean);
}

function escapeSlack(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function safeLink(url: string): string | null {
  try {
    const parsed = new URL(url);
    return ["https:", "http:", "mailto:"].includes(parsed.protocol) ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export function slackLink(url: string, label: string): string {
  const safe = safeLink(url);
  return safe ? `<${escapeSlack(safe)}|${escapeSlack(label).replace(/\|/g, "/")}>` : escapeSlack(label);
}

export function slackPlain(text: string): string {
  return escapeSlack(text);
}

export function markdownToSlack(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  let fenced = false;
  const converted = lines.map((line) => {
    if (/^\s*```/.test(line)) {
      fenced = !fenced;
      return "```";
    }
    if (fenced) return escapeSlack(line);
    const plain = line.replace(/\uE000/g, "");
    const heading = /^\s{0,3}#{1,6}\s+(.*)$/.exec(plain);
    const body = heading ? `**${heading[1] ?? ""}**` : plain;
    const links: string[] = [];
    const withLinks = body.replace(
      /\[([^\]\n]{1,300})\]\(((?:[^()\s]|\([^()\s]*\)){1,2000})\)/g,
      (_match, label: string, url: string) => {
        links.push(slackLink(url, label));
        return `\uE000${links.length - 1}\uE000`;
      },
    );
    const formatted = escapeSlack(withLinks)
      .replace(/^(\s*)[-*+]\s+/, "$1• ")
      .replace(/\*\*([^*\n]+)\*\*/g, "*$1*")
      .replace(/__([^_\n]+)__/g, "*$1*")
      .replace(/~~([^~\n]+)~~/g, "~$1~");
    return formatted.replace(/\uE000(\d+)\uE000/g, (_match, index: string) => links[Number(index)] ?? "");
  });
  return converted.join("\n");
}
