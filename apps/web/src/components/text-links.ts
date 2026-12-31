export type TextLinkKind = "web" | "mail" | "phone" | "channel";

export type TextLink = { kind: TextLinkKind; text: string; href: string };

export type TextPiece = string | TextLink;

export type KnownChannels = ReadonlyMap<string, string>;

export type LinkedSource = { title: string; detail: string; url: string | null };

const webPattern = String.raw`https?:\/\/[^\s<>"'()]*[^\s<>"'().,;:!?]`;
const mailPattern = String.raw`(?<![\w.+-])[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?![\w-])`;
const phonePattern = String.raw`(?<![\w+])\+\d{1,3}(?:[ .-]?\(?\d{2,5}\)?){2,5}(?![\w-])`;
const channelPattern = String.raw`(?<![\w&/#])#[a-z][a-z0-9_-]{0,79}(?![\w-])`;
const anyLink = new RegExp(`(${webPattern})|(${mailPattern})|(${phonePattern})|(${channelPattern})`, "gi");
const channelInSource = new RegExp(channelPattern, "gi");
const secureUrl = /^https:\/\/[^\s]+$/i;
const slackChannel = /^(https:\/\/[a-z0-9-]+\.slack\.com\/archives\/[a-z0-9]+)(?:[/?#]|$)/i;

function phoneLink(text: string): TextLink | null {
  const digits = text.replace(/\D/g, "");
  if (digits.length < 8 || digits.length > 15) return null;
  return { kind: "phone", text, href: `https://wa.me/${digits}` };
}

function linkOf(match: RegExpMatchArray, channels: KnownChannels): TextLink | null {
  const [text, web, mail, phone, channel] = match;
  if (web) return { kind: "web", text, href: web };
  if (mail) return { kind: "mail", text, href: `mailto:${mail}` };
  if (phone) return phoneLink(phone);
  if (channel) {
    const href = channels.get(channel.slice(1).toLowerCase());
    return href ? { kind: "channel", text, href } : null;
  }
  return null;
}

export function channelLinks(sources: readonly LinkedSource[]): Map<string, string> {
  const links = new Map<string, string>();
  for (const source of sources) {
    if (!source.url || !secureUrl.test(source.url)) continue;
    const href = slackChannel.exec(source.url)?.[1] ?? source.url;
    for (const match of `${source.title} ${source.detail}`.matchAll(channelInSource)) {
      const name = match[0].slice(1).toLowerCase();
      if (!links.has(name)) links.set(name, href);
    }
  }
  return links;
}

export function linkPieces(text: string, channels: KnownChannels): TextPiece[] {
  const pieces: TextPiece[] = [];
  let last = 0;
  for (const match of text.matchAll(anyLink)) {
    const link = linkOf(match, channels);
    if (!link) continue;
    if (match.index > last) pieces.push(text.slice(last, match.index));
    pieces.push(link);
    last = match.index + match[0].length;
  }
  if (last < text.length) pieces.push(text.slice(last));
  return pieces;
}

type MarkdownNode = { type: string; value?: string; url?: string; children?: MarkdownNode[] };

function markdownNodes(text: string, channels: KnownChannels): MarkdownNode[] {
  return linkPieces(text, channels).map((piece) =>
    typeof piece === "string"
      ? { type: "text", value: piece }
      : { type: "link", url: piece.href, children: [{ type: "text", value: piece.text }] },
  );
}

function linkChildren(node: MarkdownNode, channels: KnownChannels): void {
  if (!node.children || node.type === "link" || node.type === "linkReference") return;
  node.children = node.children.flatMap((child) => {
    if (child.type === "text" && typeof child.value === "string") return markdownNodes(child.value, channels);
    linkChildren(child, channels);
    return [child];
  });
}

export function remarkTextLinks(options: { channels: KnownChannels }) {
  return (tree: MarkdownNode) => {
    linkChildren(tree, options.channels);
  };
}
