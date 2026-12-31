import type { HtmlDeckFont } from "./deck.ts";

export type HtmlDeckFontFile = { file: string; weight: string; style: "normal" | "italic" };

const font = (pack: string, weight: string, italic: boolean): HtmlDeckFontFile[] => [
  { file: `@fontsource-variable/${pack}/files/${pack}-latin-wght-normal.woff2`, weight, style: "normal" },
  ...(italic
    ? [{ file: `@fontsource-variable/${pack}/files/${pack}-latin-wght-italic.woff2`, weight, style: "italic" as const }]
    : []),
];

export const htmlDeckFontFiles: Record<HtmlDeckFont, HtmlDeckFontFile[]> = {
  Figtree: font("figtree", "300 900", true),
  Geist: font("geist", "100 900", true),
  "Geist Mono": font("geist-mono", "100 900", false),
  Inter: font("inter", "100 900", true),
  Fraunces: font("fraunces", "100 900", true),
  "Space Grotesk": font("space-grotesk", "300 700", false),
  "Playfair Display": font("playfair-display", "400 900", true),
  "Bricolage Grotesque": font("bricolage-grotesque", "200 800", false),
  "JetBrains Mono": font("jetbrains-mono", "100 800", false),
  "Shantell Sans": font("shantell-sans", "300 800", true),
};
