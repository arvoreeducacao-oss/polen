import {
  applyHtmlDeckOperations,
  DeckEditError,
  deckModelView,
  DeckOperation,
  deckSpec,
  HtmlDeck,
  HtmlDeckCreateInput,
  htmlDeckFonts,
  htmlDeckSchemaVersion,
  type HtmlDeckSlide,
  newHtmlDeckSlideId,
  pendingImageIdPattern,
  polenFileUrl,
} from "@polen/shared";
import { slideDefaultLook, slideDesignInstructions } from "../../design/design-guide.ts";
import type { LiveFocus } from "../document/live-document.ts";
import { defineEditableKind, type EditableKindContext } from "../kind-module.ts";
import { brand } from "@polen/shared/brand";

export async function resolveDeckImages(text: string, context: EditableKindContext): Promise<string> {
  const ids = [...new Set([...text.matchAll(pendingImageIdPattern)].map((match) => match[1] as string))];
  const files = new Map<string, string>();
  for (const id of ids) {
    const fileId = await context.imageFile(id);
    if (!fileId) throw new DeckEditError(`${id} is not an image from this conversation.`);
    files.set(id, fileId);
  }
  return text.replace(pendingImageIdPattern, (_, id: string) => polenFileUrl(files.get(id) ?? ""));
}

function focusedPosition(deck: HtmlDeck, operation: DeckOperation): number | null {
  if (operation.op === "set_css" || operation.op === "set_transition_all") return null;
  if (operation.op === "move_slide") return operation.to ? Math.min(operation.to, deck.slides.length) : null;
  if (operation.op === "insert_slide") return Math.min(operation.index ?? deck.slides.length, deck.slides.length);
  return operation.index ? Math.min(operation.index, deck.slides.length) : null;
}

export function deckLiveFocus(deck: HtmlDeck, operation: DeckOperation): LiveFocus | null {
  const position = focusedPosition(deck, operation);
  const slide = position === null ? undefined : deck.slides[position - 1];
  return slide ? { slide: { slideId: slide.id, selected: [] } } : null;
}

export function applyDeckOperations(
  deck: HtmlDeck,
  operations: DeckOperation[],
  context: EditableKindContext,
  newId: () => string = newHtmlDeckSlideId,
): Promise<HtmlDeck> {
  return applyHtmlDeckOperations(deck, operations, (text) => resolveDeckImages(text, context), newId);
}

export async function deckFromInput(
  input: HtmlDeckCreateInput,
  context: EditableKindContext,
  newId: () => string = newHtmlDeckSlideId,
): Promise<HtmlDeck> {
  const slides: HtmlDeckSlide[] = [];
  for (const [index, slide] of input.slides.entries()) {
    try {
      slides.push({
        id: newId(),
        html: await resolveDeckImages(slide.html, context),
        notes: slide.notes ?? "",
        transition: slide.transition ?? "none",
      });
    } catch (error) {
      if (error instanceof DeckEditError) throw new DeckEditError(`Slide ${index + 1}: ${error.message}`);
      throw error;
    }
  }
  return HtmlDeck.parse({
    schemaVersion: htmlDeckSchemaVersion,
    css: await resolveDeckImages(input.css, context),
    slides,
  });
}

export const deckInstructions = [
  `Presentations: when the person asks for slides, a deck or a presentation, call create_deck. You design every slide freely in HTML and CSS, with motion; the person presents it in ${brand.name} and exports it as a PDF or as a PowerPoint whose slides are pictures. Use create_presentation instead only when the person asks for a PowerPoint they will edit, or wants to work on a .pptx they attached. Read a deck with read_artifact and change it with edit_deck: replace_in_slide for a small change, update_slide to rewrite a slide, positions start at 1.`,
  'Each slide is a 1920 x 1080 canvas, the .polen-slide element. Put shared styles in the theme css and keep each slide\'s html short. Lay out with absolute positions or CSS grid, inside margins of at least 96px. Never write scripts or external URLs: scripts do not run and the network is closed. For pictures use an image artifact of this conversation as src="polen-image:art_…" (or url(polen-image:art_…) in CSS), or an image file id you were given, such as a skill\'s logo, as src="moss-file:file_…"; for charts and diagrams draw inline SVG.',
  `Fonts available by name: ${htmlDeckFonts.join(", ")}. Pair at most two.`,
  slideDefaultLook,
  "When the person selects part of a slide, a target names the slide id, the element as tag.class and its text. Find that element in the slide's html and change it with replace_in_slide, keeping the rest of the slide as it is.",
  'Motion has a purpose: reveal a sequence, focus on one number, show a change. Builds: give elements data-step="1", "2"… and each one appears on its own click, with a soft fade and rise; restyle it with [data-polen-step="future"] (before its click) and [data-polen-step="current"] (the click that shows it). Entrances on a slide\'s first view: CSS keyframes with animation-fill-mode both, a short delay between pieces, 0.4 to 1 second. Avoid endless loops except a slow, subtle background. Transitions between slides: transition none, fade, push, wipe or zoom, used sparingly.',
  slideDesignInstructions,
].join("\n");

export function deckEditSummary(count: number): string {
  return count === 1 ? "1 change applied." : `${count} changes applied.`;
}

export const deckKind = defineEditableKind({
  spec: deckSpec,
  noun: "HTML presentation",
  instructions: deckInstructions,
  design: true,
  createInput: HtmlDeckCreateInput,
  operation: DeckOperation,
  create: (input, context) => deckFromInput(input, context),
  apply: async (content, operations, context) => {
    try {
      return {
        ok: true,
        content: await applyDeckOperations(content, operations, context),
        summary: deckEditSummary(operations.length),
      };
    } catch (error) {
      if (error instanceof DeckEditError) return { ok: false, message: error.message };
      throw error;
    }
  },
  liveFocus: deckLiveFocus,
  modelView: deckModelView,
});
