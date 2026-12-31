import figtree from "@fontsource-variable/figtree/files/figtree-latin-wght-normal.woff2?url";
import figtreeItalic from "@fontsource-variable/figtree/files/figtree-latin-wght-italic.woff2?url";
import bricolageGrotesque from "@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-wght-normal.woff2?url";
import fraunces from "@fontsource-variable/fraunces/files/fraunces-latin-wght-normal.woff2?url";
import frauncesItalic from "@fontsource-variable/fraunces/files/fraunces-latin-wght-italic.woff2?url";
import geist from "@fontsource-variable/geist/files/geist-latin-wght-normal.woff2?url";
import geistItalic from "@fontsource-variable/geist/files/geist-latin-wght-italic.woff2?url";
import geistMono from "@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2?url";
import inter from "@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url";
import interItalic from "@fontsource-variable/inter/files/inter-latin-wght-italic.woff2?url";
import jetbrainsMono from "@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2?url";
import playfairDisplay from "@fontsource-variable/playfair-display/files/playfair-display-latin-wght-normal.woff2?url";
import playfairDisplayItalic from "@fontsource-variable/playfair-display/files/playfair-display-latin-wght-italic.woff2?url";
import shantellSans from "@fontsource-variable/shantell-sans/files/shantell-sans-latin-wght-normal.woff2?url";
import shantellSansItalic from "@fontsource-variable/shantell-sans/files/shantell-sans-latin-wght-italic.woff2?url";
import spaceGrotesk from "@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2?url";
import { mentionsFontFamily, type CompanyFont, type HtmlDeckFont, type HtmlDeckFrameFont } from "@polen/shared";
import { companyApi, companyPath } from "../company/api.ts";

export type DeckFontFile = { url: string; weight: string; style: "normal" | "italic" };

export const deckFontFiles: Record<HtmlDeckFont, DeckFontFile[]> = {
  Figtree: [
    { url: figtree, weight: "300 900", style: "normal" },
    { url: figtreeItalic, weight: "300 900", style: "italic" },
  ],
  Geist: [
    { url: geist, weight: "100 900", style: "normal" },
    { url: geistItalic, weight: "100 900", style: "italic" },
  ],
  "Geist Mono": [{ url: geistMono, weight: "100 900", style: "normal" }],
  Inter: [
    { url: inter, weight: "100 900", style: "normal" },
    { url: interItalic, weight: "100 900", style: "italic" },
  ],
  Fraunces: [
    { url: fraunces, weight: "100 900", style: "normal" },
    { url: frauncesItalic, weight: "100 900", style: "italic" },
  ],
  "Space Grotesk": [{ url: spaceGrotesk, weight: "300 700", style: "normal" }],
  "Playfair Display": [
    { url: playfairDisplay, weight: "400 900", style: "normal" },
    { url: playfairDisplayItalic, weight: "400 900", style: "italic" },
  ],
  "Bricolage Grotesque": [{ url: bricolageGrotesque, weight: "200 800", style: "normal" }],
  "JetBrains Mono": [{ url: jetbrainsMono, weight: "100 800", style: "normal" }],
  "Shantell Sans": [
    { url: shantellSans, weight: "300 800", style: "normal" },
    { url: shantellSansItalic, weight: "300 800", style: "italic" },
  ],
};

const companyFontsTtlMs = 5 * 60_000;
let companyFontList: { at: number; fonts: Promise<CompanyFont[]> } | null = null;

export function companyFonts(now = Date.now()): Promise<CompanyFont[]> {
  if (!companyFontList || now - companyFontList.at > companyFontsTtlMs) {
    companyFontList = { at: now, fonts: companyApi.fonts().catch(() => []) };
  }
  return companyFontList.fonts;
}

export function companyFontsUsed(lowerText: string, fonts: readonly CompanyFont[]): CompanyFont[] {
  return fonts.filter((font) => mentionsFontFamily(lowerText, font.family));
}

export function companyFontUrl(font: Pick<CompanyFont, "skillId" | "sha256">): string {
  return `${companyPath}/me/skills/${encodeURIComponent(font.skillId)}/files/${font.sha256}`;
}

export function companyFontFiles(fonts: readonly CompanyFont[]): (DeckFontFile & { family: string })[] {
  return fonts.map((font) => ({
    family: font.family,
    url: companyFontUrl(font),
    weight: font.weight,
    style: font.style,
  }));
}

const fileCache = new Map<string, Promise<ArrayBuffer | null>>();
const maxCompanyFontFiles = 32;
const companyFileUrls: string[] = [];

function rememberCompanyFile(url: string): void {
  companyFileUrls.push(url);
  while (companyFileUrls.length > maxCompanyFontFiles) fileCache.delete(companyFileUrls.shift() as string);
}

async function loadFile(url: string): Promise<ArrayBuffer | null> {
  try {
    const response = await fetch(url);
    return response.ok ? await response.arrayBuffer() : null;
  } catch {
    return null;
  }
}

function cachedFile(url: string): Promise<ArrayBuffer | null> {
  let pending = fileCache.get(url);
  if (!pending) {
    pending = loadFile(url);
    fileCache.set(url, pending);
    void pending.then((data) => {
      if (!data) fileCache.delete(url);
    });
  }
  return pending;
}

export async function loadDeckFonts(
  families: readonly HtmlDeckFont[],
  company: readonly CompanyFont[] = [],
): Promise<HtmlDeckFrameFont[]> {
  const files = [
    ...families.flatMap((family) => deckFontFiles[family].map((file) => ({ family, ...file }))),
    ...companyFontFiles(company),
  ];
  const companyUrls = new Set(companyFontFiles(company).map((file) => file.url));
  const loaded = await Promise.all(
    files.map((file) => {
      const fresh = !fileCache.has(file.url);
      const pending = cachedFile(file.url);
      if (fresh && companyUrls.has(file.url)) rememberCompanyFile(file.url);
      return pending;
    }),
  );
  return files.flatMap((file, at) => {
    const data = loaded[at];
    return data ? [{ family: file.family, weight: file.weight, style: file.style, data }] : [];
  });
}
