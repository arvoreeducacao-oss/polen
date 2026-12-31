import { z } from "zod";
import { HtmlDeck, HtmlDeckTransition, htmlDeckLimits, htmlDeckSlideSteps, type HtmlDeckSlide } from "./deck.ts";
import { newHtmlDeckSlideId } from "../editable/deck.ts";

export type HtmlDeckImageResolver = (text: string) => Promise<string>;

const slideHtml = z
  .string()
  .min(1)
  .max(htmlDeckLimits.slideHtml)
  .describe(
    'The slide\'s HTML for a 1920 x 1080 canvas: any elements, inline SVG, classes from the theme and style attributes. No scripts, no external URLs. Mark builds with data-step="1", "2"… Images: src="polen-image:art_…" with an image artifact of this conversation, or src="moss-file:file_…" with an image file id you were given.',
  );

const notes = z
  .string()
  .max(htmlDeckLimits.notes)
  .describe("Speaker notes: what to say. The audience never sees them.");

const css = z
  .string()
  .max(htmlDeckLimits.css)
  .describe(
    "The theme: one stylesheet for every slide. Each slide is a .polen-slide element of 1920 x 1080; style it for the background and type, and define the classes the slides use.",
  );

export const HtmlDeckSlideInput = z.object({
  html: slideHtml,
  notes: notes.optional(),
  transition: HtmlDeckTransition.optional(),
});

export const HtmlDeckCreateInput = z.object({
  css,
  slides: z.array(HtmlDeckSlideInput).min(1).max(htmlDeckLimits.slides),
});
export type HtmlDeckCreateInput = z.infer<typeof HtmlDeckCreateInput>;

export const deckOperationNames = [
  "set_css",
  "insert_slide",
  "update_slide",
  "replace_in_slide",
  "delete_slide",
  "move_slide",
  "set_transition_all",
] as const;

export const DeckOperation = z.object({
  op: z
    .enum(deckOperationNames)
    .describe(
      "set_css: replace the theme. insert_slide: add a slide. update_slide: replace a slide's html, notes or transition. replace_in_slide: replace one exact piece of a slide's html, for a small change. delete_slide, move_slide. set_transition_all: give every slide the same transition.",
    ),
  index: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe(
      "Position of the slide, starting at 1, as the outline lists it. For insert_slide, the position the new slide takes; leave it out to add at the end.",
    ),
  to: z.number().int().min(1).optional().describe("move_slide: the new position, starting at 1."),
  css: css.optional(),
  html: slideHtml.optional(),
  notes: notes.optional(),
  transition: HtmlDeckTransition.optional(),
  find: z
    .string()
    .min(1)
    .max(htmlDeckLimits.slideHtml)
    .optional()
    .describe("replace_in_slide: the exact html to replace. It must appear once in the slide."),
  replace: z
    .string()
    .max(htmlDeckLimits.slideHtml)
    .optional()
    .describe("replace_in_slide: the html that takes its place."),
});
export type DeckOperation = z.infer<typeof DeckOperation>;

export class DeckEditError extends Error {
  override name = "DeckEditError";
}

function slideAt(deck: HtmlDeck, index: number | undefined, op: string): number {
  if (index === undefined) throw new DeckEditError(`${op} needs index.`);
  if (index < 1 || index > deck.slides.length) {
    throw new DeckEditError(`There is no slide ${index}; the presentation has ${deck.slides.length}.`);
  }
  return index - 1;
}

function withSlide(deck: HtmlDeck, at: number, slide: HtmlDeckSlide): HtmlDeck {
  return { ...deck, slides: deck.slides.map((item, index) => (index === at ? slide : item)) };
}

async function applyOne(
  deck: HtmlDeck,
  operation: DeckOperation,
  resolveImages: HtmlDeckImageResolver,
  newId: () => string,
): Promise<HtmlDeck> {
  switch (operation.op) {
    case "set_css": {
      if (operation.css === undefined) throw new DeckEditError("set_css needs css.");
      return { ...deck, css: await resolveImages(operation.css) };
    }
    case "insert_slide": {
      if (operation.html === undefined) throw new DeckEditError("insert_slide needs html.");
      if (deck.slides.length >= htmlDeckLimits.slides) {
        throw new DeckEditError(`A presentation holds at most ${htmlDeckLimits.slides} slides.`);
      }
      const at = operation.index === undefined ? deck.slides.length : Math.min(operation.index - 1, deck.slides.length);
      const slide: HtmlDeckSlide = {
        id: newId(),
        html: await resolveImages(operation.html),
        notes: operation.notes ?? "",
        transition: operation.transition ?? "none",
      };
      return { ...deck, slides: [...deck.slides.slice(0, at), slide, ...deck.slides.slice(at)] };
    }
    case "update_slide": {
      const at = slideAt(deck, operation.index, "update_slide");
      if (operation.html === undefined && operation.notes === undefined && operation.transition === undefined) {
        throw new DeckEditError("update_slide needs html, notes or transition.");
      }
      const current = deck.slides[at] as HtmlDeckSlide;
      return withSlide(deck, at, {
        ...current,
        html: operation.html === undefined ? current.html : await resolveImages(operation.html),
        notes: operation.notes ?? current.notes,
        transition: operation.transition ?? current.transition,
      });
    }
    case "replace_in_slide": {
      const at = slideAt(deck, operation.index, "replace_in_slide");
      if (operation.find === undefined || operation.replace === undefined) {
        throw new DeckEditError("replace_in_slide needs find and replace.");
      }
      const current = deck.slides[at] as HtmlDeckSlide;
      const first = current.html.indexOf(operation.find);
      if (first < 0) throw new DeckEditError(`Slide ${at + 1} has no html matching find. Read the outline again.`);
      if (current.html.indexOf(operation.find, first + 1) >= 0) {
        throw new DeckEditError(`find appears more than once in slide ${at + 1}. Send a longer piece.`);
      }
      const replacement = await resolveImages(operation.replace);
      const html = current.html.slice(0, first) + replacement + current.html.slice(first + operation.find.length);
      return withSlide(deck, at, { ...current, html });
    }
    case "delete_slide": {
      const at = slideAt(deck, operation.index, "delete_slide");
      if (deck.slides.length === 1) throw new DeckEditError("A presentation keeps at least one slide.");
      return { ...deck, slides: deck.slides.filter((_, index) => index !== at) };
    }
    case "move_slide": {
      const from = slideAt(deck, operation.index, "move_slide");
      if (operation.to === undefined) throw new DeckEditError("move_slide needs to.");
      const to = Math.min(operation.to, deck.slides.length) - 1;
      const slides = [...deck.slides];
      const [moved] = slides.splice(from, 1);
      if (moved) slides.splice(to, 0, moved);
      return { ...deck, slides };
    }
    case "set_transition_all": {
      const transition = operation.transition;
      if (!transition) throw new DeckEditError("set_transition_all needs transition.");
      return { ...deck, slides: deck.slides.map((slide) => ({ ...slide, transition })) };
    }
  }
}

export async function applyHtmlDeckOperations(
  deck: HtmlDeck,
  operations: DeckOperation[],
  resolveImages: HtmlDeckImageResolver,
  newId: () => string = newHtmlDeckSlideId,
): Promise<HtmlDeck> {
  let next = deck;
  for (const [index, operation] of operations.entries()) {
    try {
      next = await applyOne(next, operation, resolveImages, newId);
    } catch (error) {
      if (error instanceof DeckEditError)
        throw new DeckEditError(`Op ${index + 1} (${operation.op}): ${error.message}`);
      throw error;
    }
  }
  const checked = HtmlDeck.safeParse(next);
  if (!checked.success) throw new DeckEditError("The presentation came out in the wrong shape.");
  return checked.data;
}

export function deckModelView(deck: HtmlDeck): string {
  const lines = [
    `${deck.slides.length} ${deck.slides.length === 1 ? "slide" : "slides"}, each 1920 x 1080.`,
    "Theme CSS:",
    "```css",
    deck.css,
    "```",
  ];
  deck.slides.forEach((slide, index) => {
    const steps = htmlDeckSlideSteps(slide.html);
    const details = [
      `id ${slide.id}`,
      steps > 0 ? `${steps} ${steps === 1 ? "build" : "builds"}` : "",
      slide.transition !== "none" ? `transition ${slide.transition}` : "",
    ].filter(Boolean);
    lines.push("", `Slide ${index + 1} · ${details.join(" · ")}`);
    if (slide.notes.trim()) lines.push(`Notes: ${slide.notes.trim()}`);
    lines.push("```html", slide.html, "```");
  });
  return lines.join("\n");
}
