import { z } from "zod";
import {
  Design,
  DesignDevice,
  designFrameByReference,
  designFrameLinks,
  designFrameNumber,
  designFrameSize,
  designLimits,
  designSchemaVersion,
  designSectionByReference,
  nextDesignFrameNumber,
  nextSectionFramePlace,
  resolveDesignLinks,
  separateDesignSections,
  settleAddedFrames,
  type DesignComponent,
  type DesignFrame,
  type DesignPrototype,
  type DesignSection,
  type DesignSize,
} from "./design.ts";
import {
  designComponentByReference,
  designComponentProblem,
  designComponentUsage,
  fillDesignComponentCopies,
  unlinkDesignComponentCopies,
  type DesignComponentProblem,
} from "./components.ts";
import { newDesignComponentId, newDesignFrameId, newDesignSectionId } from "../editable/design.ts";

const frameHtml = z
  .string()
  .min(1)
  .max(designLimits.frameHtml)
  .describe(
    'The frame\'s HTML, drawn inside the .polen-frame element at the frame\'s size: any elements, inline SVG, classes from the design css and style attributes. No scripts, no external URLs. Prototype links: data-link="<frame name or id>". Images: src="polen-image:art_…" with an image artifact of this conversation, or src="moss-file:file_…" with an image file id you were given.',
  );

const css = z
  .string()
  .max(designLimits.css)
  .describe(
    "The design's stylesheet, shared by every frame: tokens as CSS variables, base type, and component classes. Each frame is a .polen-frame element of its own size.",
  );

const frameName = z
  .string()
  .trim()
  .min(1)
  .max(designLimits.name)
  .describe("A short name, such as 'Sign in' or 'Inbox · empty'.");
const side = z.number().int().min(designLimits.minSize).max(designLimits.maxSize);
const coordinate = z.number().int().min(-designLimits.coordinate).max(designLimits.coordinate);
const frameReference = z
  .string()
  .trim()
  .min(1)
  .max(designLimits.name)
  .describe("The frame's id (f_…), its number as #12, or its exact name.");
const sectionName = z
  .string()
  .trim()
  .max(designLimits.name)
  .describe(
    "The section the frame belongs to, by id (s_…) or exact name. A name that is not a section yet makes a new one. An empty string takes the frame out of its section.",
  );
const route = z
  .string()
  .trim()
  .max(designLimits.route)
  .describe("The screen's address in the product, such as /students/:id. An empty string removes it.");

const componentHtml = z
  .string()
  .min(1)
  .max(designLimits.componentHtml)
  .describe(
    'The component\'s HTML: one root element, styled with classes from the design css. Mark each part whose text changes from one use to another with data-slot="<name>", such as data-slot="label" on a button\'s text.',
  );
const componentName = z
  .string()
  .trim()
  .min(1)
  .max(designLimits.name)
  .describe("A short name, such as 'Primary button' or 'Teacher header'.");

export const DesignComponentInput = z.object({ name: componentName, html: componentHtml });

export const DesignFrameInput = z.object({
  name: frameName,
  device: DesignDevice.optional().describe(
    "phone (375 x 812, the default), tablet (834 x 1194), desktop (1440 x 900) or custom.",
  ),
  width: side.optional().describe("custom only: width in pixels."),
  height: side.optional().describe("custom only: height in pixels. A long page is one tall frame."),
  x: coordinate
    .optional()
    .describe("Left edge on the canvas. Leave x and y out to place the frame right of the others."),
  y: coordinate.optional().describe("Top edge on the canvas."),
  section: sectionName.optional(),
  route: route.optional(),
  html: frameHtml,
});
export type DesignFrameInput = z.infer<typeof DesignFrameInput>;

export const DesignCreateInput = z.object({
  css,
  components: z
    .array(DesignComponentInput)
    .max(designLimits.components)
    .optional()
    .describe("Pieces that repeat across frames, such as a header or a button. Frames use them by name."),
  frames: z.array(DesignFrameInput).min(1).max(designLimits.frames),
  start: frameReference
    .optional()
    .describe("The frame the prototype opens on, by name. The first frame when left out."),
});
export type DesignCreateInput = z.infer<typeof DesignCreateInput>;

export const designOperationNames = [
  "set_css",
  "add_frame",
  "update_frame",
  "replace_in_frame",
  "delete_frame",
  "move_frame",
  "resize_frame",
  "duplicate_frame",
  "set_start",
  "rename_section",
  "delete_section",
  "set_component",
  "delete_component",
  "add_prototype",
  "remove_prototype",
] as const;

export const DesignOperation = z.object({
  op: z
    .enum(designOperationNames)
    .describe(
      "set_css: replace the design css. add_frame: a new frame. update_frame: replace a frame's html or name. replace_in_frame: replace one exact piece of a frame's html, for a small change. delete_frame. move_frame: new x and y. resize_frame: a device or a custom width and height. duplicate_frame: a copy with a new name. set_start: the frame the prototype opens on. rename_section: a new name for a section. delete_section: removes a section; its frames stay, out of any section. set_component: makes a component, or changes one and every copy of it in every frame; name renames it. delete_component: removes a component; its copies stay as plain html. add_prototype: links a working page saved in the Drive, an html or react artifact, so people open it from the prototype list of the canvas; adding the same page again renames it. remove_prototype: takes it off the list; the page stays in the Drive. add_frame, update_frame and duplicate_frame also take section and route.",
    ),
  frame: frameReference.optional(),
  name: frameName.optional(),
  section: sectionName.optional(),
  route: route.optional(),
  device: DesignDevice.optional(),
  width: side.optional(),
  height: side.optional(),
  x: coordinate
    .optional()
    .describe(
      "Left edge on the canvas, where every frame's position is listed. For a new frame, leave x and y out to place it at the end of its section's row. Sections move when another one grows, so take x and y from a fresh read.",
    ),
  y: coordinate.optional(),
  css: css.optional(),
  component: z
    .string()
    .trim()
    .min(1)
    .max(designLimits.name)
    .optional()
    .describe(
      "set_component and delete_component: the component's id (c_…) or name. A new name makes a new component.",
    ),
  prototype: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .optional()
    .describe(
      "add_prototype and remove_prototype: the Drive item id of the page, or its Drive link. add_prototype also takes name, the short name people see in the list.",
    ),
  html: frameHtml.optional().describe("The frame's html, or for set_component the component's html."),
  find: z
    .string()
    .min(1)
    .max(designLimits.frameHtml)
    .optional()
    .describe("replace_in_frame: the exact html to replace. It must appear once in the frame."),
  replace: z
    .string()
    .max(designLimits.frameHtml)
    .optional()
    .describe("replace_in_frame: the html that takes its place."),
});
export type DesignOperation = z.infer<typeof DesignOperation>;

const designFullMessage = `The design is full: it holds at most ${designLimits.frames} frames, so this frame was not added and nothing changed. Tell the person, and offer to move one section into a new design.`;

export class DesignEditError extends Error {
  override name = "DesignEditError";
}

function sizeOf(input: { device?: DesignDevice; width?: number; height?: number }, fallback?: DesignSize) {
  const device = input.device ?? (input.width !== undefined || input.height !== undefined ? "custom" : "phone");
  const size = designFrameSize(device, {
    width: input.width ?? fallback?.width,
    height: input.height ?? fallback?.height,
  });
  return { device, ...size };
}

export function withResolvedLinks(design: Design): Design {
  return {
    ...design,
    frames: design.frames.map((frame) => ({
      ...frame,
      html: resolveDesignLinks(frame.html, (value) => {
        const target = designFrameByReference(design, value);
        return target && target.id !== value ? target.id : null;
      }),
    })),
  };
}

function frameOf(design: Design, reference: string | undefined, op: string): DesignFrame {
  if (reference === undefined) throw new DesignEditError(`${op} needs frame.`);
  const found = designFrameByReference(design, reference);
  if (found) return found;
  const named = design.frames.filter((frame) => frame.name.trim().toLowerCase() === reference.trim().toLowerCase());
  if (named.length > 1) throw new DesignEditError(`More than one frame is named "${reference}". Use its id.`);
  throw new DesignEditError(`There is no frame "${reference}". The frames are: ${frameList(design)}.`);
}

function frameList(design: Design): string {
  return design.frames.map((frame) => `#${designFrameNumber(design, frame)} ${frame.name} (${frame.id})`).join(", ");
}

function sectionList(design: Design): string {
  const sections = design.sections ?? [];
  return sections.length === 0 ? "none" : sections.map((section) => `${section.name} (${section.id})`).join(", ");
}

function sectionOf(design: Design, reference: string | undefined, op: string): DesignSection {
  if (reference === undefined) throw new DesignEditError(`${op} needs section.`);
  const found = designSectionByReference(design, reference);
  if (found) return found;
  throw new DesignEditError(`There is no section "${reference}". The sections are: ${sectionList(design)}.`);
}

function withSection(
  design: Design,
  reference: string | undefined,
  newSectionId: () => string,
): { design: Design; section: string | null | undefined } {
  if (reference === undefined) return { design, section: undefined };
  const wanted = reference.trim();
  if (!wanted) return { design, section: null };
  const found = designSectionByReference(design, wanted);
  if (found) return { design, section: found.id };
  const sections = design.sections ?? [];
  if (sections.length >= designLimits.sections) {
    throw new DesignEditError(`A design holds at most ${designLimits.sections} sections.`);
  }
  const created: DesignSection = { id: newSectionId(), name: wanted.slice(0, designLimits.name) };
  return { design: { ...design, sections: [...sections, created] }, section: created.id };
}

function routeOf(value: string | undefined): { route?: string } {
  if (value === undefined) return {};
  return { route: value.trim() };
}

const componentProblemMessages: Record<DesignComponentProblem, string> = {
  no_root: "The component html needs one root element.",
  many_roots: "The component html must be one root element, with nothing around it.",
  has_copies: "A component cannot hold copies of other components.",
  bad_slot: "A data-slot name is lowercase letters, digits and dashes, starting with a letter.",
};

function componentList(design: Design): string {
  const components = design.components ?? [];
  return components.length === 0
    ? "none"
    : components.map((component) => `${component.name} (${component.id})`).join(", ");
}

function withFilledCopies(design: Design, frame: DesignFrame): DesignFrame {
  const filled = fillDesignComponentCopies(frame.html, design.components ?? []);
  if (filled.missing.length > 0) {
    throw new DesignEditError(
      `There is no component ${filled.missing.map((name) => `"${name}"`).join(", ")}. The components are: ${componentList(design)}.`,
    );
  }
  return filled.html === frame.html ? frame : { ...frame, html: filled.html };
}

function componentOf(design: Design, reference: string | undefined, op: string): DesignComponent {
  if (reference === undefined) throw new DesignEditError(`${op} needs component.`);
  const found = designComponentByReference(design.components ?? [], reference);
  if (found) return found;
  throw new DesignEditError(`There is no component "${reference}". The components are: ${componentList(design)}.`);
}

function setComponent(design: Design, operation: DesignOperation, newComponentId: () => string): Design {
  if (operation.component === undefined) throw new DesignEditError("set_component needs component.");
  const components = design.components ?? [];
  const current = designComponentByReference(components, operation.component);
  if (!current && operation.html === undefined)
    throw new DesignEditError("set_component needs html for a new component.");
  if (current && operation.html === undefined && operation.name === undefined) {
    throw new DesignEditError("set_component needs html or name.");
  }
  if (!current && components.length >= designLimits.components) {
    throw new DesignEditError(`A design holds at most ${designLimits.components} components.`);
  }
  const html = (operation.html ?? current?.html ?? "").trim();
  if (html.length > designLimits.componentHtml) {
    throw new DesignEditError(`A component's html holds at most ${designLimits.componentHtml} characters.`);
  }
  const problem = designComponentProblem(html);
  if (problem) throw new DesignEditError(componentProblemMessages[problem]);
  const name = (operation.name ?? current?.name ?? operation.component).trim().slice(0, designLimits.name);
  const taken = components.find(
    (component) => component.id !== current?.id && component.name.trim().toLowerCase() === name.toLowerCase(),
  );
  if (taken) throw new DesignEditError(`Another component is named "${name}".`);
  const component: DesignComponent = { id: current?.id ?? newComponentId(), name, html };
  const nextComponents = current
    ? components.map((item) => (item.id === component.id ? component : item))
    : [...components, component];
  return {
    ...design,
    components: nextComponents,
    frames: design.frames.map((frame) => {
      const filled = fillDesignComponentCopies(frame.html, nextComponents, component.id).html;
      return filled === frame.html ? frame : { ...frame, html: filled };
    }),
  };
}

const drivePrototypePattern = /^(?:.*\/drive\/i\/)?([A-Za-z0-9_-]{8,64})(?:[/?#].*)?$/;

function prototypeIdOf(operation: DesignOperation): string {
  if (operation.prototype === undefined) throw new DesignEditError(`${operation.op} needs prototype.`);
  const id = drivePrototypePattern.exec(operation.prototype)?.[1];
  if (!id) throw new DesignEditError(`"${operation.prototype}" is not a Drive item id or a Drive link.`);
  return id;
}

function addPrototype(design: Design, operation: DesignOperation): Design {
  const id = prototypeIdOf(operation);
  if (operation.name === undefined) throw new DesignEditError("add_prototype needs name.");
  const prototypes = design.prototypes ?? [];
  const added: DesignPrototype = { id, name: operation.name };
  if (prototypes.some((prototype) => prototype.id === id)) {
    return { ...design, prototypes: prototypes.map((prototype) => (prototype.id === id ? added : prototype)) };
  }
  if (prototypes.length >= designLimits.prototypes) {
    throw new DesignEditError(`A design links at most ${designLimits.prototypes} prototypes.`);
  }
  return { ...design, prototypes: [...prototypes, added] };
}

function removePrototype(design: Design, operation: DesignOperation): Design {
  const id = prototypeIdOf(operation);
  const prototypes = design.prototypes ?? [];
  if (!prototypes.some((prototype) => prototype.id === id)) {
    throw new DesignEditError(`No prototype ${id} is linked. ${designPrototypeList(design)}`);
  }
  return { ...design, prototypes: prototypes.filter((prototype) => prototype.id !== id) };
}

export function designPrototypeList(design: Pick<Design, "prototypes">): string {
  const names = (design.prototypes ?? []).map((prototype) => `${prototype.name} (${prototype.id})`);
  return `Linked prototypes: ${names.length === 0 ? "none" : names.join(", ")}.`;
}

function replaceFrame(design: Design, frame: DesignFrame): Design {
  return { ...design, frames: design.frames.map((item) => (item.id === frame.id ? frame : item)) };
}

function placeOf(design: Pick<Design, "frames">, input: { x?: number; y?: number }, section: string | null) {
  const next = nextSectionFramePlace(design.frames, section);
  return { x: input.x ?? next.x, y: input.y ?? next.y };
}

export function applyDesignOperation(
  design: Design,
  operation: DesignOperation,
  newId: () => string,
  newSectionId: () => string = newDesignSectionId,
  newComponentId: () => string = newDesignComponentId,
): Design {
  switch (operation.op) {
    case "set_css": {
      if (operation.css === undefined) throw new DesignEditError("set_css needs css.");
      return { ...design, css: operation.css };
    }
    case "add_frame": {
      if (operation.html === undefined) throw new DesignEditError("add_frame needs html.");
      if (operation.name === undefined) throw new DesignEditError("add_frame needs name.");
      if (design.frames.length >= designLimits.frames) {
        throw new DesignEditError(designFullMessage);
      }
      const placed = withSection(design, operation.section, newSectionId);
      const section = placed.section ?? null;
      const frame: DesignFrame = {
        id: newId(),
        name: operation.name,
        ...sizeOf(operation),
        ...placeOf(design, operation, section),
        html: operation.html,
        number: nextDesignFrameNumber(design),
        section,
        ...routeOf(operation.route),
      };
      return { ...placed.design, frames: [...design.frames, withFilledCopies(design, frame)] };
    }
    case "update_frame": {
      const current = frameOf(design, operation.frame, "update_frame");
      if (
        operation.html === undefined &&
        operation.name === undefined &&
        operation.section === undefined &&
        operation.route === undefined
      ) {
        throw new DesignEditError("update_frame needs html, name, section or route.");
      }
      const placed = withSection(design, operation.section, newSectionId);
      const updated: DesignFrame = {
        ...current,
        name: operation.name ?? current.name,
        html: operation.html ?? current.html,
        ...(placed.section === undefined ? {} : { section: placed.section }),
        ...routeOf(operation.route),
      };
      return replaceFrame(placed.design, operation.html === undefined ? updated : withFilledCopies(design, updated));
    }
    case "replace_in_frame": {
      const current = frameOf(design, operation.frame, "replace_in_frame");
      if (operation.find === undefined || operation.replace === undefined) {
        throw new DesignEditError("replace_in_frame needs find and replace.");
      }
      const first = current.html.indexOf(operation.find);
      if (first < 0) throw new DesignEditError(`Frame "${current.name}" has no html matching find. Read it again.`);
      if (current.html.indexOf(operation.find, first + 1) >= 0) {
        throw new DesignEditError(`find appears more than once in frame "${current.name}". Send a longer piece.`);
      }
      const html = current.html.slice(0, first) + operation.replace + current.html.slice(first + operation.find.length);
      return replaceFrame(design, withFilledCopies(design, { ...current, html }));
    }
    case "delete_frame": {
      const current = frameOf(design, operation.frame, "delete_frame");
      if (design.frames.length === 1) throw new DesignEditError("A design keeps at least one frame.");
      const frames = design.frames.filter((frame) => frame.id !== current.id);
      return { ...design, frames, start: design.start === current.id ? (frames[0]?.id ?? null) : design.start };
    }
    case "move_frame": {
      const current = frameOf(design, operation.frame, "move_frame");
      if (operation.x === undefined && operation.y === undefined) throw new DesignEditError("move_frame needs x or y.");
      return replaceFrame(design, { ...current, x: operation.x ?? current.x, y: operation.y ?? current.y });
    }
    case "resize_frame": {
      const current = frameOf(design, operation.frame, "resize_frame");
      if (operation.device === undefined && operation.width === undefined && operation.height === undefined) {
        throw new DesignEditError("resize_frame needs device, or width and height.");
      }
      return replaceFrame(design, { ...current, ...sizeOf(operation, current) });
    }
    case "duplicate_frame": {
      const current = frameOf(design, operation.frame, "duplicate_frame");
      if (design.frames.length >= designLimits.frames) {
        throw new DesignEditError(designFullMessage);
      }
      const placed = withSection(design, operation.section, newSectionId);
      const section = placed.section === undefined ? (current.section ?? null) : placed.section;
      const copy: DesignFrame = {
        ...current,
        id: newId(),
        name: operation.name ?? `${current.name} copy`.slice(0, designLimits.name),
        ...placeOf(design, operation, section),
        number: nextDesignFrameNumber(design),
        section,
        ...routeOf(operation.route),
      };
      return { ...placed.design, frames: [...design.frames, copy] };
    }
    case "set_start": {
      const current = frameOf(design, operation.frame, "set_start");
      return { ...design, start: current.id };
    }
    case "rename_section": {
      const current = sectionOf(design, operation.section, "rename_section");
      if (operation.name === undefined) throw new DesignEditError("rename_section needs name.");
      const name = operation.name;
      return {
        ...design,
        sections: (design.sections ?? []).map((section) =>
          section.id === current.id ? { ...section, name } : section,
        ),
      };
    }
    case "delete_section": {
      const current = sectionOf(design, operation.section, "delete_section");
      return {
        ...design,
        sections: (design.sections ?? []).filter((section) => section.id !== current.id),
        frames: design.frames.map((frame) => (frame.section === current.id ? { ...frame, section: null } : frame)),
      };
    }
    case "set_component":
      return setComponent(design, operation, newComponentId);
    case "add_prototype":
      return addPrototype(design, operation);
    case "remove_prototype":
      return removePrototype(design, operation);
    case "delete_component": {
      const current = componentOf(design, operation.component, "delete_component");
      return {
        ...design,
        components: (design.components ?? []).filter((component) => component.id !== current.id),
        frames: design.frames.map((frame) => {
          const html = unlinkDesignComponentCopies(frame.html, current.id);
          return html === frame.html ? frame : { ...frame, html };
        }),
      };
    }
  }
}

export function buildDesign(
  input: DesignCreateInput,
  newId: () => string,
  newSectionId: () => string = newDesignSectionId,
  newComponentId: () => string = newDesignComponentId,
): Design {
  const frames: DesignFrame[] = [];
  let withComponents: Design = { schemaVersion: designSchemaVersion, css: "", start: null, frames: [] };
  for (const [index, component] of (input.components ?? []).entries()) {
    try {
      withComponents = setComponent(
        withComponents,
        { op: "set_component", component: component.name, html: component.html },
        newComponentId,
      );
    } catch (error) {
      if (error instanceof DesignEditError) throw new DesignEditError(`Component ${index + 1}: ${error.message}`);
      throw error;
    }
  }
  let sections: Design = { schemaVersion: designSchemaVersion, css: "", start: null, sections: [], frames: [] };
  for (const frame of input.frames) {
    const placed = withSection(sections, frame.section, newSectionId);
    sections = placed.design;
    const section = placed.section ?? null;
    const built: DesignFrame = {
      id: newId(),
      name: frame.name,
      ...sizeOf(frame),
      ...placeOf({ frames }, frame, section),
      html: frame.html,
      number: frames.length + 1,
      section,
      ...routeOf(frame.route),
    };
    try {
      frames.push(withFilledCopies(withComponents, built));
    } catch (error) {
      if (error instanceof DesignEditError) throw new DesignEditError(`Frame ${frames.length + 1}: ${error.message}`);
      throw error;
    }
  }
  const components = withComponents.components ?? [];
  const draft: Design = {
    schemaVersion: designSchemaVersion,
    css: input.css,
    start: frames[0]?.id ?? null,
    sections: sections.sections ?? [],
    ...(components.length > 0 ? { components } : {}),
    frames,
  };
  const start = input.start ? designFrameByReference(draft, input.start) : null;
  if (input.start && !start) throw new DesignEditError(`start names no frame. The frames are: ${frameList(draft)}.`);
  return Design.parse(withResolvedLinks(separateDesignSections({ ...draft, start: start?.id ?? draft.start })));
}

function linkSummary(design: Design, frame: DesignFrame): string {
  const links = designFrameLinks(frame.html);
  if (links.length === 0) return "";
  const names = links.map((link) => {
    const target = design.frames.find((candidate) => candidate.id === link);
    return target ? `${target.name} (${target.id})` : `${link} (missing)`;
  });
  return `links to ${names.join(", ")}`;
}

export function designModelView(design: Design): string {
  const start = design.frames.find((frame) => frame.id === design.start);
  const sections = design.sections ?? [];
  const sectionNames = new Map(sections.map((section) => [section.id, section.name]));
  const lines = [
    `${design.frames.length} ${design.frames.length === 1 ? "frame" : "frames"}.${start ? ` The prototype starts on ${start.name} (${start.id}).` : ""}`,
    `Sections: ${sections.length === 0 ? "none" : sections.map((section) => `${section.name} (${section.id})`).join(", ")}.`,
    designPrototypeList(design),
    "Design CSS:",
    "```css",
    design.css,
    "```",
  ];
  const usage = designComponentUsage(design.frames);
  for (const component of design.components ?? []) {
    const used = usage.get(component.id)?.frames.length ?? 0;
    lines.push(
      "",
      `Component ${component.id} · "${component.name}" · used in ${used} ${used === 1 ? "frame" : "frames"}`,
      "```html",
      component.html,
      "```",
    );
  }
  design.frames.forEach((frame) => {
    const section = frame.section ? sectionNames.get(frame.section) : undefined;
    const details = [
      `id ${frame.id}`,
      `"${frame.name}"`,
      section ? `section ${section}` : "",
      frame.route ? `route ${frame.route}` : "",
      `${frame.device} ${frame.width} x ${frame.height}`,
      `at ${frame.x}, ${frame.y}`,
      linkSummary(design, frame),
    ].filter(Boolean);
    lines.push("", `Frame #${designFrameNumber(design, frame)} · ${details.join(" · ")}`, "```html", frame.html, "```");
  });
  return lines.join("\n");
}

export function editDesign(
  design: Design,
  operations: readonly DesignOperation[],
  newId: () => string = newDesignFrameId,
  newSectionId: () => string = newDesignSectionId,
  newComponentId: () => string = newDesignComponentId,
): Design {
  let next: Design = { ...design, schemaVersion: designSchemaVersion };
  const placedIds = new Set<string>();
  for (const [index, operation] of operations.entries()) {
    try {
      next = applyDesignOperation(next, operation, newId, newSectionId, newComponentId);
      const adds = operation.op === "add_frame" || operation.op === "duplicate_frame";
      const added = adds && (operation.x !== undefined || operation.y !== undefined) ? next.frames.at(-1) : undefined;
      if (added) placedIds.add(added.id);
    } catch (error) {
      if (error instanceof DesignEditError) {
        throw new DesignEditError(`Op ${index + 1} (${operation.op}): ${error.message}`);
      }
      throw error;
    }
  }
  const checked = Design.safeParse(withResolvedLinks(separateDesignSections(settleAddedFrames(next, placedIds))));
  if (!checked.success) throw new DesignEditError("The design came out in the wrong shape.");
  return checked.data;
}
