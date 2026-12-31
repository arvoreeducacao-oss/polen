export type TextBlockKind =
  | "paragraph"
  | "heading"
  | "quote"
  | "bulletListItem"
  | "numberedListItem"
  | "checkListItem"
  | "toggleListItem"
  | "codeBlock";

const textBlocks: ReadonlySet<string> = new Set([
  "paragraph",
  "heading",
  "quote",
  "bulletListItem",
  "numberedListItem",
  "checkListItem",
  "toggleListItem",
  "codeBlock",
] satisfies TextBlockKind[]);

const lowestHeading = 3;

export function isTextBlock(type: string): boolean {
  return textBlocks.has(type);
}

export function headingOf(block: { type: string; props: unknown }): number | null {
  if (block.type !== "heading" || typeof block.props !== "object" || block.props === null) return null;
  return "level" in block.props && typeof block.props.level === "number" ? block.props.level : 1;
}

export function nextHeading(level: number | null): number | null {
  if (level === null) return 1;
  return level < lowestHeading ? level + 1 : null;
}

export function nextKind(types: readonly string[], wanted: TextBlockKind): TextBlockKind {
  return types.every((type) => type === wanted) ? "paragraph" : wanted;
}

export function linkAddress(typed: string): string {
  const address = typed.trim();
  if (/^(https?:\/\/|mailto:|tel:)/i.test(address)) return address;
  return address.includes("@") && !address.includes("/") ? `mailto:${address}` : `https://${address}`;
}
