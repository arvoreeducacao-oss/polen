export function quoteExcerpt(text: string): string {
  return text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`~]+|^\s*(?:#+|>|[-+])\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}
