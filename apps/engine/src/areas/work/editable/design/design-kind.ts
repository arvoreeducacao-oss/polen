import type { z } from "zod";
import {
  DeckEditError,
  Design,
  DesignCreateInput,
  DesignEditError,
  DesignFrameInput,
  DesignOperation,
  DesignComponentInput,
  DesignDevice,
  designFrameByReference,
  designMoves,
  designMovesAdvice,
  designLimits,
  applyDesignOperation,
  buildDesign,
  editDesign,
  designModelView,
  designSpec,
  htmlDeckFonts,
  newDesignComponentId,
  newDesignFrameId,
  newDesignSectionId,
  separateDesignSections,
  withResolvedLinks,
  type ArtifactActivity,
} from "@polen/shared";
import { brand } from "@polen/shared/brand";
import { screenDesignInstructions } from "../../design/design-guide.ts";
import { resolveDeckImages } from "../deck/deck-kind.ts";
import type { LiveFocus } from "../document/live-document.ts";
import { defineEditableKind, type EditableKindContext, type LiveDraft } from "../kind-module.ts";

async function withImages(text: string, context: EditableKindContext): Promise<string> {
  try {
    return await resolveDeckImages(text, context);
  } catch (error) {
    if (error instanceof DeckEditError) throw new DesignEditError(error.message);
    throw error;
  }
}
async function resolveOperation(operation: DesignOperation, context: EditableKindContext): Promise<DesignOperation> {
  return {
    ...operation,
    ...(operation.css === undefined ? {} : { css: await withImages(operation.css, context) }),
    ...(operation.html === undefined ? {} : { html: await withImages(operation.html, context) }),
    ...(operation.replace === undefined ? {} : { replace: await withImages(operation.replace, context) }),
  };
}

export async function applyDesignOperations(
  design: Design,
  operations: DesignOperation[],
  context: EditableKindContext,
  newId: () => string = newDesignFrameId,
  newSectionId: () => string = newDesignSectionId,
  newComponentId: () => string = newDesignComponentId,
): Promise<Design> {
  const resolved: DesignOperation[] = [];
  for (const [index, operation] of operations.entries()) {
    try {
      resolved.push(await resolveOperation(operation, context));
    } catch (error) {
      if (error instanceof DesignEditError) {
        throw new DesignEditError(`Op ${index + 1} (${operation.op}): ${error.message}`);
      }
      throw error;
    }
  }
  return editDesign(design, resolved, newId, newSectionId, newComponentId);
}

export async function designFromInput(
  input: DesignCreateInput,
  context: EditableKindContext,
  newId: () => string = newDesignFrameId,
): Promise<Design> {
  const frames: DesignFrameInput[] = [];
  for (const [index, frame] of input.frames.entries()) {
    try {
      frames.push({ ...frame, html: await withImages(frame.html, context) });
    } catch (error) {
      if (error instanceof DesignEditError) throw new DesignEditError(`Frame ${index + 1}: ${error.message}`);
      throw error;
    }
  }
  const components: z.infer<typeof DesignComponentInput>[] = [];
  for (const [index, component] of (input.components ?? []).entries()) {
    try {
      components.push({ ...component, html: await withImages(component.html, context) });
    } catch (error) {
      if (error instanceof DesignEditError) throw new DesignEditError(`Component ${index + 1}: ${error.message}`);
      throw error;
    }
  }
  return buildDesign(
    {
      ...input,
      css: await withImages(input.css, context),
      ...(input.components === undefined ? {} : { components }),
      frames,
    },
    newId,
  );
}

const pendingImagePattern = /(?:polen|moss)-image:art_[0-9a-z]{0,40}/g;
const openTagPattern = /<[^>]*$/;

function previewText(text: string): string {
  return text.replace(pendingImagePattern, "data:,").replace(openTagPattern, "");
}

function liveIds(prefix = "f"): () => string {
  let count = 0;
  return () => `${prefix}_live${++count}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optional<T>(schema: z.ZodType<T>, value: unknown): T | undefined {
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

function previewFrame(value: unknown): DesignFrameInput | null {
  if (!isRecord(value) || typeof value.name !== "string" || !value.name.trim()) return null;
  return {
    name: value.name.trim().slice(0, designLimits.name),
    device: optional(DesignDevice, value.device),
    width: optional(DesignFrameInput.shape.width, value.width),
    height: optional(DesignFrameInput.shape.height, value.height),
    x: optional(DesignFrameInput.shape.x, value.x),
    y: optional(DesignFrameInput.shape.y, value.y),
    section: optional(DesignFrameInput.shape.section, value.section),
    route: optional(DesignFrameInput.shape.route, value.route),
    html: typeof value.html === "string" ? previewText(value.html) : "",
  };
}

function drawing(design: Design, focus: string | null): ArtifactActivity {
  const at = design.frames.findIndex((frame) => frame.id === focus);
  return { code: "drawing_frame", current: at >= 0 ? at + 1 : null, total: design.frames.length };
}

export function previewDesignCreate(content: unknown): LiveDraft<Design> | null {
  if (!isRecord(content) || !Array.isArray(content.frames)) return null;
  const frames: DesignFrameInput[] = [];
  for (const value of content.frames.slice(0, designLimits.frames)) {
    const frame = previewFrame(value);
    if (!frame) break;
    frames.push(frame);
  }
  if (frames.length === 0) return null;
  try {
    const css = typeof content.css === "string" ? previewText(content.css) : "";
    const components = Array.isArray(content.components)
      ? content.components
          .map((value) => DesignComponentInput.safeParse(value))
          .flatMap((parsed) => (parsed.success ? [{ ...parsed.data, html: previewText(parsed.data.html) }] : []))
      : [];
    const design = buildDesign({ css, components, frames }, liveIds(), liveIds("s"), liveIds("c"));
    const focus = design.frames.at(-1)?.id ?? null;
    return { content: design, focus, activity: { code: "drawing_frame", current: frames.length, total: null } };
  } catch {
    return null;
  }
}

export function designLiveFocus(design: Design, operation: DesignOperation): LiveFocus | null {
  if (operation.op === "set_css") return null;
  const added = operation.op === "add_frame" || operation.op === "duplicate_frame";
  const reference = operation.frame;
  const frame = added
    ? design.frames.at(-1)
    : reference === undefined
      ? undefined
      : (designFrameByReference(design, reference) ?? undefined);
  return frame ? { slide: { slideId: frame.id, selected: [] } } : null;
}

function touchedFrame(before: Design, after: Design, operation: DesignOperation): string | null {
  if (after.frames.length > before.frames.length) return after.frames.at(-1)?.id ?? null;
  if (operation.frame === undefined) return null;
  return designFrameByReference(after, operation.frame)?.id ?? null;
}

export function previewDesignEdit(current: Design, operations: unknown[]): LiveDraft<Design> | null {
  const ids = liveIds();
  const sectionIds = liveIds("s");
  const componentIds = liveIds("c");
  let design = current;
  let focus: string | null = null;
  let applied = 0;
  for (const value of operations) {
    const parsed = DesignOperation.safeParse(value);
    if (!parsed.success) break;
    const operation = parsed.data;
    const visible: DesignOperation = {
      ...operation,
      ...(operation.css === undefined ? {} : { css: previewText(operation.css) }),
      ...(operation.html === undefined ? {} : { html: previewText(operation.html) }),
      ...(operation.replace === undefined ? {} : { replace: previewText(operation.replace) }),
    };
    try {
      const next = applyDesignOperation(design, visible, ids, sectionIds, componentIds);
      focus = touchedFrame(design, next, visible) ?? focus;
      design = next;
      applied += 1;
    } catch {
      break;
    }
  }
  if (applied === 0) return null;
  const checked = Design.safeParse(withResolvedLinks(separateDesignSections(design)));
  if (!checked.success) return null;
  return { content: checked.data, focus, activity: drawing(checked.data, focus) };
}

export const designInstructions = [
  `Designs: create_design makes a design, for a mockup, a UI, an app or website design, a landing page design, a wireframe, a prototype or "design mode". A design is a canvas of frames, each a screen at phone (375 x 812), tablet (834 x 1194), desktop (1440 x 900) or a custom size, that you draw freely in HTML and CSS; in ${brand.name} the person moves around the canvas, edits text, links frames into a click-through prototype, plays it and exports PNG, PDF or a frame's HTML. Use create_document for writing, create_deck for slides, and create_artifact with html or react only for a working page or app the person will run. Read a design with read_artifact and change it with edit_design, naming a frame by its id, its number (#12) or its exact name.`,
  "Each frame keeps a fixed number. Group the frames of one part of the product in a section, such as Sign in or Checkout, by giving each frame a section name; frames of a section sit on one row, in the order of the flow, and each new section starts on a row below. Give a frame the route of the screen it shows, such as /students/:id, when there is one.",
  'Each frame is the .polen-frame element at the frame\'s size and does not scroll on the canvas, so a long page is one tall custom frame (for example 375 x 1600 or 1440 x 3200). While the prototype plays, a frame taller than its phone, tablet or desktop screen scrolls inside that screen; put data-fixed on an absolutely positioned bar, such as a bottom tab bar, to keep it in place while the rest scrolls. Put shared tokens and component classes in the design css and keep each frame\'s html to its content. Never write scripts or external URLs: scripts do not run and the network is closed. Fields and buttons are drawn, not live. For pictures use an image artifact of this conversation as src="polen-image:art_…", or an image file id you were given, such as a skill\'s logo, as src="moss-file:file_…"; draw icons and illustrations as inline SVG.',
  `Fonts available by name: ${htmlDeckFonts.join(", ")}, plus the fonts a company skill brings in its fonts.css, used by the family name written there. Use at most two, unless the company's skill asks for more.`,
  'Prototype: put data-link="<frame name or id>" on the element that leads to another frame, such as a button, a row or a tab, and set start to the first frame of the flow. Each group of linked frames in a section is one prototype in the list beside the play button, named after the section and, when the section has more than one, after its device. For a sheet, a drawer or a dialog, draw a frame of the same width with an empty, see-through layer that covers the whole frame, right before the panel: when a link opens that frame, the panel slides over the screen the person came from, and a click on the layer closes it. When a working page saved in the company Drive is the prototype of this design, link it with add_prototype and it joins that list. Lay frames out in reading order: one flow left to right, 80px apart, and frames of another size on a row below. Leave x and y out to place a frame to the right of the others.',
  'Components: a piece that repeats across frames, such as a header, a tab bar, a card or a button, is a component, made with components in create_design or set_component in edit_design. To use one, write an element with data-component="<component name or id>" in the frame and put the text of each data-slot it changes inside it, such as <div data-component="Primary button"><span data-slot="label">Send</span></div>; the design fills in the rest. A data-link on that element stays with the copy. Changing a component with set_component rewrites every copy in every frame and keeps each copy\'s slot text, so change the component, never its copies one by one. Everything outside the slots comes from the component. Components belong to this design; change a component in another design only when the person asks.',
  "When the person selects part of a frame, a target names the frame id, the element as tag.class and its text. Find that element in the frame's html and change it with replace_in_frame, keeping the rest of the frame as it is.",
  screenDesignInstructions,
].join("\n");

export function designEditSummary(count: number): string {
  return count === 1 ? "1 change applied." : `${count} changes applied.`;
}

export const designKind = defineEditableKind({
  spec: designSpec,
  noun: "design",
  instructions: designInstructions,
  design: true,
  createInput: DesignCreateInput,
  operation: DesignOperation,
  create: (input, context) => designFromInput(input, context),
  apply: async (content, operations, context) => {
    try {
      const edited = await applyDesignOperations(content, operations, context);
      const moves = designMoves(content, edited, operations);
      const summary = designEditSummary(operations.length);
      return {
        ok: true,
        content: edited,
        summary: moves ? `${summary} ${designMovesAdvice} ${JSON.stringify(moves)}` : summary,
      };
    } catch (error) {
      if (error instanceof DesignEditError) return { ok: false, message: error.message };
      throw error;
    }
  },
  liveFocus: designLiveFocus,
  modelView: designModelView,
  previewCreate: previewDesignCreate,
  previewEdit: previewDesignEdit,
});
