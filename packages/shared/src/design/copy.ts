import {
  Design,
  designBounds,
  designFrameByReference,
  designFrameLinks,
  designFrameNumber,
  designFrameGap,
  designLimits,
  designSchemaVersion,
  designSectionByReference,
  designSectionGap,
  nextDesignFrameNumber,
  resolveDesignLinks,
  separateDesignSections,
  type DesignComponent,
  type DesignFrame,
  type DesignSection,
} from "./design.ts";
import { designComponentByReference, designComponentCopies, fillDesignComponentCopies } from "./components.ts";
import { DesignEditError, withResolvedLinks } from "./edit.ts";
import { renameHtmlDeckFiles } from "../deck/deck.ts";
import { fileUrlInTextPattern } from "../file-links.ts";
import { scopeDesignHtml, withScopedDesignCss, wrapInDesignScope, type DesignScopeRenames } from "./scoped-css.ts";

export type DesignCopyRequest = {
  frames?: readonly string[] | undefined;
  section?: string | undefined;
  targetSection?: string | undefined;
  scope: string;
  renamedFiles?: ReadonlyMap<string, string>;
};

export type DesignCopyIds = { frame: () => string; section: () => string; component: () => string };

export type DesignCopiedFrame = {
  from: { id: string; number: number; name: string };
  to: { id: string; number: number };
};

export type DesignCopyResult = {
  design: Design;
  frames: DesignCopiedFrame[];
  components: { added: string[]; reused: string[]; keptTarget: string[] };
  unresolvedLinks: { frame: string; link: string }[];
  css: "shared" | "scoped";
  droppedCss: string[];
  fileIds: string[];
};

function sameCss(first: string, second: string): boolean {
  return first.replace(/\s+/g, " ").trim() === second.replace(/\s+/g, " ").trim();
}

function frameListOf(design: Design): string {
  return design.frames
    .slice(0, 40)
    .map((frame) => `#${designFrameNumber(design, frame)} ${frame.name} (${frame.id})`)
    .join(", ");
}

function selectedFrames(source: Design, request: DesignCopyRequest): DesignFrame[] {
  const wanted = new Set<string>();
  if (request.section !== undefined) {
    const section = designSectionByReference(source, request.section);
    if (!section) {
      const sections = (source.sections ?? []).map((item) => `${item.name} (${item.id})`).join(", ") || "none";
      throw new DesignEditError(
        `The source design has no section "${request.section}". Its sections are: ${sections}.`,
      );
    }
    for (const frame of source.frames) if (frame.section === section.id) wanted.add(frame.id);
  }
  for (const reference of request.frames ?? []) {
    const frame = designFrameByReference(source, reference);
    if (!frame) {
      throw new DesignEditError(
        `The source design has no single frame "${reference}". Use an id or #number. Some of its frames: ${frameListOf(source)}.`,
      );
    }
    wanted.add(frame.id);
  }
  if (request.section === undefined && request.frames === undefined) {
    for (const frame of source.frames) wanted.add(frame.id);
  }
  const frames = source.frames.filter((frame) => wanted.has(frame.id));
  if (frames.length === 0) throw new DesignEditError("No frame matched in the source design.");
  return frames;
}

function htmlOfFrames(frames: readonly { html: string }[]): string {
  return frames.map((frame) => frame.html).join("\n");
}

function fileIdsIn(texts: readonly string[]): string[] {
  const ids = new Set<string>();
  for (const text of texts) for (const match of text.matchAll(fileUrlInTextPattern)) ids.add(match[1] as string);
  return [...ids];
}

function escapedAttribute(value: string): boolean {
  return !/["'&<>]/.test(value);
}

export function copyDesignFrames(
  target: Design,
  source: Design,
  request: DesignCopyRequest,
  ids: DesignCopyIds,
): DesignCopyResult {
  const frames = selectedFrames(source, request);
  if (target.frames.length + frames.length > designLimits.frames) {
    throw new DesignEditError(
      `The design would hold ${target.frames.length + frames.length} frames, and a design holds at most ${designLimits.frames}. It has room for ${Math.max(0, designLimits.frames - target.frames.length)} more. Copy fewer frames, or copy them into a new design.`,
    );
  }
  const renamed = request.renamedFiles ?? new Map<string, string>();
  const shared = sameCss(target.css, source.css);
  const scope = request.scope;
  let css = target.css;
  let renames: DesignScopeRenames = { keyframes: new Map(), fonts: new Map() };
  let droppedCss: string[] = [];
  if (!shared) {
    const merged = withScopedDesignCss(target.css, renameHtmlDeckFiles(source.css, renamed), scope);
    css = merged.css;
    droppedCss = merged.dropped;
    renames = merged.renames;
    if (css.length > designLimits.css) {
      throw new DesignEditError(
        `The source design's css, scoped to the copied frames, would make the design css ${css.length} characters long, and it holds at most ${designLimits.css}. Nothing changed. Shorten the source css or the design css (set_css) and copy again.`,
      );
    }
  }

  const copiedIds = new Map<string, string>();
  for (const frame of frames) copiedIds.set(frame.id, ids.frame());

  const sourceComponents = source.components ?? [];
  let components: DesignComponent[] = [...(target.components ?? [])];
  const componentIds = new Map<string, string>();
  const added: string[] = [];
  const reused: string[] = [];
  const keptTarget: string[] = [];
  const carriedHtml: string[] = [];
  for (const frame of frames) {
    for (const copy of designComponentCopies(frame.html)) {
      const component = designComponentByReference(sourceComponents, copy.reference);
      if (!component || componentIds.has(component.id)) continue;
      const existing = designComponentByReference(components, component.name);
      if (existing) {
        componentIds.set(component.id, existing.id);
        if (existing.html.trim() === component.html.trim()) reused.push(existing.name);
        else keptTarget.push(existing.name);
        continue;
      }
      if (components.length >= designLimits.components) {
        throw new DesignEditError(
          `The copied frames use component "${component.name}", and the design already holds ${designLimits.components} components, the most it can. Nothing changed.`,
        );
      }
      const html = renameHtmlDeckFiles(
        shared ? component.html : scopeDesignHtml(component.html, scope, renames),
        renamed,
      );
      const carried: DesignComponent = { id: ids.component(), name: component.name, html };
      components = [...components, carried];
      componentIds.set(component.id, carried.id);
      added.push(component.name);
      carriedHtml.push(component.html);
    }
  }

  let sections: DesignSection[] = [...(target.sections ?? [])];
  const sectionFor = (name: string): string => {
    const wanted = name.trim();
    const found = designSectionByReference({ sections }, wanted);
    if (found) return found.id;
    if (sections.length >= designLimits.sections) {
      throw new DesignEditError(
        `The copied frames need section "${wanted}", and the design already holds ${designLimits.sections} sections. Nothing changed. Pass targetSection to put them in one section.`,
      );
    }
    const created: DesignSection = { id: ids.section(), name: wanted.slice(0, designLimits.name) };
    sections = [...sections, created];
    return created.id;
  };
  const sourceSectionNames = new Map((source.sections ?? []).map((section) => [section.id, section.name]));
  const fixedSection =
    request.targetSection === undefined
      ? undefined
      : request.targetSection.trim()
        ? sectionFor(request.targetSection)
        : null;

  const remapLinks = (html: string) =>
    resolveDesignLinks(html, (value) => {
      const linked = designFrameByReference(source, value);
      if (!linked) return null;
      const copied = copiedIds.get(linked.id);
      if (copied) return copied;
      return escapedAttribute(linked.name) && linked.name !== value ? linked.name : null;
    });

  const remapComponents = (html: string) => {
    let next = html;
    for (const copy of designComponentCopies(html).reverse()) {
      const component = designComponentByReference(sourceComponents, copy.reference);
      const mapped = component ? componentIds.get(component.id) : undefined;
      if (!mapped) continue;
      const openTag = next.slice(copy.start, copy.openEnd);
      const retagged = openTag.replace(/(\sdata-component\s*=\s*)(["'])[^"']*\2/i, `$1"${mapped}"`);
      next = next.slice(0, copy.start) + retagged + next.slice(copy.openEnd);
    }
    return next;
  };

  const built: DesignFrame[] = [];
  let numbered: Design = { ...target, frames: [...target.frames] };
  for (const frame of frames) {
    const linked = remapLinks(frame.html);
    const classed = shared ? linked : scopeDesignHtml(linked, scope, renames);
    const filled = fillDesignComponentCopies(remapComponents(classed), components);
    const html = renameHtmlDeckFiles(shared ? filled.html : wrapInDesignScope(filled.html, scope), renamed);
    if (html.length > designLimits.frameHtml) {
      throw new DesignEditError(
        `Frame "${frame.name}" would be ${html.length} characters once copied, and a frame holds at most ${designLimits.frameHtml}. Nothing changed. Leave it out of this copy.`,
      );
    }
    const section =
      fixedSection !== undefined
        ? fixedSection
        : frame.section && sourceSectionNames.has(frame.section)
          ? sectionFor(sourceSectionNames.get(frame.section) as string)
          : null;
    const copy: DesignFrame = {
      id: copiedIds.get(frame.id) as string,
      name: frame.name,
      device: frame.device,
      x: frame.x,
      y: frame.y,
      width: frame.width,
      height: frame.height,
      html,
      number: nextDesignFrameNumber(numbered),
      section,
      ...(frame.route ? { route: frame.route } : {}),
    };
    built.push(copy);
    numbered = { ...numbered, frames: [...numbered.frames, copy] };
  }

  const placed: DesignFrame[] = [...target.frames];
  const groups = new Map<string | null, DesignFrame[]>();
  for (const frame of built) {
    const key = frame.section ?? null;
    groups.set(key, [...(groups.get(key) ?? []), frame]);
  }
  const moved = new Map<string, DesignFrame>();
  for (const [section, members] of groups) {
    const original = designBounds(members);
    const neighbours = placed.filter((frame) => (frame.section ?? null) === section);
    let anchor = { x: 0, y: 0 };
    if (neighbours.length > 0) {
      const around = designBounds(neighbours);
      anchor = { x: around.x + around.width + designFrameGap, y: around.y };
    } else if (placed.length > 0) {
      const all = designBounds(placed);
      anchor = { x: all.x, y: all.y + all.height + designSectionGap };
    }
    for (const frame of members) {
      const x = frame.x - original.x + anchor.x;
      const y = frame.y - original.y + anchor.y;
      if (Math.abs(x) > designLimits.coordinate || Math.abs(y) > designLimits.coordinate) {
        throw new DesignEditError(
          `The canvas has no room left for the copied frames: they would sit past ${designLimits.coordinate} pixels. Nothing changed. Copy them into a new design.`,
        );
      }
      const at = { ...frame, x, y };
      moved.set(frame.id, at);
      placed.push(at);
    }
  }

  const draft: Design = {
    ...target,
    schemaVersion: designSchemaVersion,
    css,
    sections,
    ...(components.length > 0 ? { components } : {}),
    frames: [...target.frames, ...built.map((frame) => moved.get(frame.id) as DesignFrame)],
  };
  const checked = Design.safeParse(withResolvedLinks(separateDesignSections(draft)));
  if (!checked.success) throw new DesignEditError("The design came out in the wrong shape. Nothing changed.");
  const design = checked.data;

  const unresolvedLinks: { frame: string; link: string }[] = [];
  for (const frame of built) {
    const saved = design.frames.find((item) => item.id === frame.id);
    if (!saved) continue;
    for (const link of designFrameLinks(saved.html)) {
      if (!design.frames.some((item) => item.id === link)) unresolvedLinks.push({ frame: saved.id, link });
    }
  }

  return {
    design,
    frames: frames.map((frame) => {
      const to = design.frames.find((item) => item.id === copiedIds.get(frame.id)) as DesignFrame;
      return {
        from: { id: frame.id, number: designFrameNumber(source, frame), name: frame.name },
        to: { id: to.id, number: designFrameNumber(design, to) },
      };
    }),
    components: { added, reused, keptTarget },
    unresolvedLinks,
    css: shared ? "shared" : "scoped",
    droppedCss,
    fileIds: fileIdsIn([shared ? "" : source.css, htmlOfFrames(frames), ...carriedHtml]),
  };
}
