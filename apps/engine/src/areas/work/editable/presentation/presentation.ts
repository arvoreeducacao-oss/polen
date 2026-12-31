import {
  DeckError,
  DeckInput,
  DeckOp,
  applyDeckOps,
  type Deck,
  deckFromModelInput,
  describeDeckEdit,
  deckToModelView,
  presentationSpec,
} from "@polen/shared";
import type { LiveFocus } from "../document/live-document.ts";
import { defineEditableKind } from "../kind-module.ts";
import { deckFileIds, resolveImage, resolveSlideImages } from "./images.ts";
import { openPresentationTool } from "./open-pptx.ts";
import { brand } from "@polen/shared/brand";

export const presentationInstructions = [
  `Editable PowerPoint presentations: call create_presentation only when the person asks for a presentation they will edit in PowerPoint, Keynote or Google Slides, for an editable .pptx, or to keep editing a presentation made this way. Its slides export as real PowerPoint text, shapes, tables and charts. Pick one layout per slide and fill its fields; ${brand.name} draws the slide, so never write HTML.`,
  "Keep slides short: a title of about eight words at most, up to five one-line bullets, and what to say in the notes of each slide. Use big_numbers for up to four key figures, chart with the real numbers for data, table to compare, timeline for dates, and a closing slide at the end.",
  "Images: for image_text slides, set image.artifactId to the id of an image artifact from this conversation, such as one you generated; never invent file ids.",
  "To change a presentation, read it with read_artifact first: the outline shows every slide and the paths edit_presentation takes. Then send baseVersion and operations: set_text for one text, update_slide for several fields, a new layout or slide.background, insert_slide, duplicate_slide, delete_slide, move_slide, and set_deck for the theme or the footer. Positions start at 1.",
  "Layouts are a starting point, not a cage. A slide is 1280 x 720 pixels; layouts put the heading at x 96, y 48, 1088 x 204, the content at x 96, y 276, 1088 x 340, and the footer at y 650. place moves or resizes a layout piece or an element to a frame; add_element puts a text box, a shape (rect, rounded, ellipse, triangle, arrow, line), an image, a table or a chart anywhere, and duplicate_element copies one; arrange brings it to the front or sends it back; reset_layout puts the pieces back. The free layout is a slide made only of elements.",
  "To line things up, send align with targets and edge, distribute with three or more targets and axis, or same_size with the first target as the model, instead of computing frames. To change a table, insert_row, delete_row, insert_column and delete_column take the slide, the position at and, for an element, its id as target; never resend the whole table for one row.",
  "Prefer layouts. Position things when the person asks for it or no layout fits, keep them inside the slide with about 48 px of margin, and align them with the layout grid.",
  "Transitions: leave them out unless the person asks. Set slide.transition (fade, push or wipe) with update_slide for one slide, or set_deck with transition for every slide.",
  "When the person attaches a PowerPoint (.pptx) and wants to edit it, present it or work on its slides, call open_presentation with its file id. It becomes a presentation with free layout slides; tell the person which parts were kept as pictures, if any.",
].join("\n");

function slidePosition(deck: Deck, operation: DeckOp): number | null {
  if (operation.op === "set_deck") return null;
  if (operation.op === "move_slide") return operation.to ? Math.min(operation.to, deck.slides.length) : null;
  if (operation.op === "insert_slide") return Math.min(operation.index ?? deck.slides.length, deck.slides.length);
  if (operation.op === "duplicate_slide")
    return operation.index ? Math.min(operation.index + 1, deck.slides.length) : null;
  if (operation.op === "delete_slide") return operation.index ? Math.min(operation.index, deck.slides.length) : null;
  return operation.index ?? null;
}

export function presentationLiveFocus(deck: Deck, operation: DeckOp): LiveFocus | null {
  const position = slidePosition(deck, operation);
  const slide = position === null ? undefined : deck.slides[position - 1];
  if (!slide) return null;
  const added =
    operation.op === "add_element" || operation.op === "duplicate_element" ? slide.elements.at(-1)?.id : undefined;
  if (added) return { slide: { slideId: slide.id, selected: [added] } };
  if (operation.targets) return { slide: { slideId: slide.id, selected: operation.targets } };
  const target = operation.op === "delete_element" ? undefined : operation.target;
  return { slide: { slideId: slide.id, selected: target ? [target] : [] } };
}

export const presentationKind = defineEditableKind({
  spec: presentationSpec,
  noun: "presentation",
  instructions: presentationInstructions,
  createInput: DeckInput,
  operation: DeckOp,
  create: async (input, context) => {
    const slides = await resolveSlideImages(
      input.slides,
      context.imageFile,
      new Set(),
      (index) => `Slide ${index + 1}`,
    );
    if (!slides.ok) throw new DeckError(slides.message);
    const withElements = [];
    for (const [index, slide] of slides.value.entries()) {
      if (!slide.elements?.length) {
        withElements.push(slide);
        continue;
      }
      const elements = await resolveSlideImages(
        slide.elements,
        context.imageFile,
        new Set(),
        (at) => `Slide ${index + 1}, element ${at + 1}`,
      );
      if (!elements.ok) throw new DeckError(elements.message);
      withElements.push({ ...slide, elements: elements.value });
    }
    return deckFromModelInput({ ...input, slides: withElements });
  },
  apply: async (content, operations, context) => {
    const kept = deckFileIds(content);
    const resolved: unknown[] = [];
    for (const [index, operation] of operations.entries()) {
      let next = operation;
      if (next.slide?.image) {
        const image = await resolveImage(next.slide.image, context.imageFile, kept);
        if (!image.ok) return { ok: false, message: `Op ${index + 1} (${operation.op}): ${image.message}` };
        next = { ...next, slide: { ...next.slide, image: image.value } };
      }
      if (next.element?.image) {
        const image = await resolveImage(next.element.image, context.imageFile, kept);
        if (!image.ok) return { ok: false, message: `Op ${index + 1} (${operation.op}): ${image.message}` };
        next = { ...next, element: { ...next.element, image: image.value } };
      }
      resolved.push(next);
    }
    try {
      const next = applyDeckOps(content, resolved);
      return { ok: true, content: next, summary: describeDeckEdit(content, next, operations.length) };
    } catch (error) {
      if (error instanceof DeckError) return { ok: false, message: error.message };
      throw error;
    }
  },
  liveFocus: presentationLiveFocus,
  modelView: deckToModelView,
  extraTools: (deps) => [openPresentationTool(deps)],
});
