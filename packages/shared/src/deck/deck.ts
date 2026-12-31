import { z } from "zod";
import { fileUrlInTextPattern, polenFileUrl } from "../file-links.ts";

export const htmlDeckSchemaVersion = 1;
export const htmlDeckWidth = 1920;
export const htmlDeckHeight = 1080;

export const htmlDeckLimits = {
  slides: 100,
  slideHtml: 200_000,
  css: 200_000,
  notes: 10_000,
  steps: 30,
} as const;

export const htmlDeckTransitions = ["none", "fade", "push", "wipe", "zoom"] as const;
export const HtmlDeckTransition = z
  .enum(htmlDeckTransitions)
  .describe(
    "How the slide comes in when presenting: none, fade, push (pushes the previous slide to the left), wipe (revealed from left to right) or zoom (grows in from the center).",
  );
export type HtmlDeckTransition = z.infer<typeof HtmlDeckTransition>;

export const htmlDeckSlideIdPattern = /^s_[0-9a-z]{4,32}$/;

export const HtmlDeckSlide = z.object({
  id: z.string().regex(htmlDeckSlideIdPattern),
  html: z.string().max(htmlDeckLimits.slideHtml),
  notes: z.string().max(htmlDeckLimits.notes).default(""),
  transition: HtmlDeckTransition.default("none"),
});
export type HtmlDeckSlide = z.infer<typeof HtmlDeckSlide>;

function htmlText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

export function htmlDeckSlideTitle(slide: HtmlDeckSlide): string {
  const heading = /<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(slide.html);
  return htmlText(heading?.[1] ?? slide.html).slice(0, 120);
}

export const HtmlDeck = z
  .object({
    schemaVersion: z.literal(htmlDeckSchemaVersion),
    css: z.string().max(htmlDeckLimits.css).default(""),
    slides: z.array(HtmlDeckSlide).min(1).max(htmlDeckLimits.slides),
  })
  .superRefine((deck, context) => {
    const seen = new Set<string>();
    deck.slides.forEach((slide, index) => {
      if (seen.has(slide.id)) {
        context.addIssue({ code: "custom", path: ["slides", index, "id"], message: "is used by another slide" });
      }
      seen.add(slide.id);
    });
  });
export type HtmlDeck = z.infer<typeof HtmlDeck>;

export const htmlDeckBlockedElements = "script,iframe,frame,frameset,object,embed,base,meta,link,form,portal";

export const htmlDeckSlideCss = `.polen-slide{position:absolute!important;inset:0!important;width:auto!important;height:auto!important;margin:0!important;overflow:hidden;isolation:isolate}
:where(.polen-slide){-webkit-font-smoothing:antialiased;background:#fefefc;color:#1f1d18;font-family:Figtree,system-ui,-apple-system,"Segoe UI",sans-serif}`;

export const htmlDeckStillCss = `transition:none!important;animation-delay:0s!important;animation-duration:0s!important;animation-iteration-count:1!important`;

const stepPattern = /\sdata-step\s*=\s*["']?\s*(\d{1,3})/gi;

export function htmlDeckSlideSteps(html: string): number {
  let steps = 0;
  for (const match of html.matchAll(stepPattern)) {
    const value = Number(match[1]);
    if (value >= 1 && value <= htmlDeckLimits.steps) steps = Math.max(steps, value);
  }
  return steps;
}

export function htmlDeckFileIds(deck: Pick<HtmlDeck, "css" | "slides">): string[] {
  const ids = new Set<string>();
  for (const text of [deck.css, ...deck.slides.map((slide) => slide.html)]) {
    for (const match of text.matchAll(fileUrlInTextPattern)) ids.add(match[1] as string);
  }
  return [...ids];
}

export function renameHtmlDeckFiles(text: string, renamed: ReadonlyMap<string, string>): string {
  return text.replace(fileUrlInTextPattern, (whole, id: string) => {
    const next = renamed.get(id);
    return next ? polenFileUrl(next) : whole;
  });
}

export function placeHtmlDeckFiles(text: string, addresses: ReadonlyMap<string, string>): string {
  return text.replace(fileUrlInTextPattern, (whole, id: string) => addresses.get(id) ?? whole);
}

export const htmlDeckFonts = [
  "Figtree",
  "Geist",
  "Geist Mono",
  "Inter",
  "Fraunces",
  "Space Grotesk",
  "Playfair Display",
  "Bricolage Grotesque",
  "JetBrains Mono",
  "Shantell Sans",
] as const;
export type HtmlDeckFont = (typeof htmlDeckFonts)[number];

export function htmlDeckText(deck: Pick<HtmlDeck, "css" | "slides">): string {
  return [deck.css, ...deck.slides.map((slide) => slide.html)].join("\n").toLowerCase();
}

export function mentionsFontFamily(lowerText: string, family: string): boolean {
  const name = family.toLowerCase();
  let at = lowerText.indexOf(name);
  while (at >= 0) {
    const after = lowerText[at + name.length] ?? "";
    if (!/[a-z0-9-]/.test(after)) return true;
    at = lowerText.indexOf(name, at + 1);
  }
  return false;
}

export function htmlDeckFontsUsed(deck: Pick<HtmlDeck, "css" | "slides">): HtmlDeckFont[] {
  const text = htmlDeckText(deck);
  return htmlDeckFonts.filter((family) => mentionsFontFamily(text, family));
}

function plainText(html: string): string {
  return html
    .replace(/<(style|script)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|h[1-6]|li|section|article|header|footer|figcaption|td|th|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

export function htmlDeckSlideText(html: string): string {
  return plainText(html);
}

export function htmlDeckSearchText(deck: HtmlDeck): string {
  return deck.slides
    .flatMap((slide) => [htmlDeckSlideText(slide.html), slide.notes.trim()])
    .filter(Boolean)
    .join("\n");
}

export function blankHtmlDeck(id: string): HtmlDeck {
  return {
    schemaVersion: htmlDeckSchemaVersion,
    css: ".polen-slide{display:grid;place-items:center;background:#fbfaf7;color:#16191a;font-family:Geist,sans-serif}h1{font-size:120px;letter-spacing:-0.03em;margin:0}",
    slides: [{ id, html: "<h1>Untitled</h1>", notes: "", transition: "none" }],
  };
}
