import { z } from "zod";
import type { HtmlDeckFont } from "./deck/deck.ts";
import { CompanySkillFileDigest, OrgId } from "./org.ts";

export const skillFontCssPath = "fonts.css";
export const maxSkillFontFaces = 24;
export const maxCompanyFonts = 96;

const familyPattern = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,63}$/;
const weightPattern = /^[1-9]00(?: [1-9]00)?$/;
const fontExtensions = new Set(["woff2", "woff", "ttf", "otf"]);

export const CompanyFont = z.object({
  family: z.string().regex(familyPattern),
  weight: z.string().regex(weightPattern),
  style: z.enum(["normal", "italic"]),
  skillId: OrgId,
  sha256: CompanySkillFileDigest,
});
export type CompanyFont = z.infer<typeof CompanyFont>;

export const MyCompanyFonts = z.object({ fonts: z.array(CompanyFont).max(maxCompanyFonts) });
export type MyCompanyFonts = z.infer<typeof MyCompanyFonts>;

export type SkillFontFace = Omit<CompanyFont, "skillId">;

function declarations(block: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const part of block.split(";")) {
    const colon = part.indexOf(":");
    if (colon < 0) continue;
    const name = part.slice(0, colon).trim().toLowerCase();
    if (name && !found.has(name)) found.set(name, part.slice(colon + 1).trim());
  }
  return found;
}

function unquoted(value: string): string {
  return value
    .trim()
    .replace(/^(["'])(.*)\1$/, "$2")
    .trim();
}

function filePath(src: string): string | null {
  const match = /url\(\s*(["']?)([^"')]+)\1\s*\)/i.exec(src);
  const raw = match?.[2]?.trim();
  if (!raw || /^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith("/")) return null;
  const parts = raw.replace(/^\.\//, "").split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) return null;
  const path = parts.join("/");
  const extension = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  return fontExtensions.has(extension) ? path : null;
}

function weightOf(value: string | undefined): string | null {
  if (value === undefined) return "400";
  const named: Record<string, string> = { normal: "400", bold: "700" };
  const weight = (named[value.trim().toLowerCase()] ?? value.trim()).replace(/\s+/g, " ");
  return weightPattern.test(weight) ? weight : null;
}

function styleOf(value: string | undefined): SkillFontFace["style"] | null {
  const style = (value ?? "normal").trim().toLowerCase();
  if (style === "normal") return "normal";
  if (style === "italic" || style === "oblique") return "italic";
  return null;
}

export function readSkillFontCss(css: string, files: ReadonlyMap<string, string>): SkillFontFace[] {
  const faces: SkillFontFace[] = [];
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const match of withoutComments.matchAll(/@font-face\s*\{([^}]*)\}/gi)) {
    if (faces.length >= maxSkillFontFaces) break;
    const found = declarations(match[1] ?? "");
    const family = unquoted(found.get("font-family") ?? "");
    if (!familyPattern.test(family)) continue;
    const path = filePath(found.get("src") ?? "");
    const sha256 = path ? files.get(path) : undefined;
    const weight = weightOf(found.get("font-weight"));
    const style = styleOf(found.get("font-style"));
    if (!sha256 || !weight || !style) continue;
    faces.push({ family, weight, style, sha256 });
  }
  return faces;
}

export function builtInFontsBesides(
  families: readonly HtmlDeckFont[],
  company: readonly Pick<CompanyFont, "family">[],
): HtmlDeckFont[] {
  const replaced = new Set(company.map((font) => font.family.toLowerCase()));
  return families.filter((family) => !replaced.has(family.toLowerCase()));
}
