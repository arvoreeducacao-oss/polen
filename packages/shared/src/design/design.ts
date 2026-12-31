import { z } from "zod";
import {
  htmlDeckFileIds,
  htmlDeckFontsUsed,
  htmlDeckSlideText,
  renameHtmlDeckFiles,
  type HtmlDeckFont,
} from "../deck/deck.ts";
import { designComponentIdPattern } from "./components.ts";

export const designSchemaVersion = 2;

export const designLimits = {
  frames: 600,
  sections: 40,
  frameNumber: 100_000,
  frameHtml: 200_000,
  css: 600_000,
  name: 80,
  route: 300,
  coordinate: 200_000,
  minSize: 120,
  maxSize: 8000,
  components: 100,
  componentHtml: 20_000,
  prototypes: 20,
} as const;

export const designDevices = ["phone", "tablet", "desktop", "custom"] as const;
export const DesignDevice = z
  .enum(designDevices)
  .describe("phone is 375 x 812, tablet 834 x 1194, desktop 1440 x 900; custom takes width and height.");
export type DesignDevice = z.infer<typeof DesignDevice>;

export type DesignSize = { width: number; height: number };

export const designDeviceSizes: Record<Exclude<DesignDevice, "custom">, DesignSize> = {
  phone: { width: 375, height: 812 },
  tablet: { width: 834, height: 1194 },
  desktop: { width: 1440, height: 900 },
};

export const designFrameGap = 80;

export const designSectionGap = 600;

export const designFrameIdPattern = /^f_[0-9a-z]{4,32}$/;

export const designSectionIdPattern = /^s_[0-9a-z]{4,32}$/;

const coordinate = z.number().int().min(-designLimits.coordinate).max(designLimits.coordinate);
const side = z.number().int().min(designLimits.minSize).max(designLimits.maxSize);

export const DesignFrame = z.object({
  id: z.string().regex(designFrameIdPattern),
  name: z.string().trim().min(1).max(designLimits.name),
  device: DesignDevice,
  x: coordinate,
  y: coordinate,
  width: side,
  height: side,
  html: z.string().max(designLimits.frameHtml),
  number: z.number().int().min(1).max(designLimits.frameNumber).optional(),
  section: z.string().regex(designSectionIdPattern).nullable().optional(),
  route: z.string().trim().max(designLimits.route).optional(),
});
export type DesignFrame = z.infer<typeof DesignFrame>;

export const DesignComponent = z.object({
  id: z.string().regex(designComponentIdPattern),
  name: z.string().trim().min(1).max(designLimits.name),
  html: z.string().min(1).max(designLimits.componentHtml),
});
export type DesignComponent = z.infer<typeof DesignComponent>;

export const DesignSection = z.object({
  id: z.string().regex(designSectionIdPattern),
  name: z.string().trim().min(1).max(designLimits.name),
});
export type DesignSection = z.infer<typeof DesignSection>;

export const DesignPrototype = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
  name: z.string().trim().min(1).max(designLimits.name),
});
export type DesignPrototype = z.infer<typeof DesignPrototype>;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasNumber(frame: unknown): frame is Record<string, unknown> & { number: number } {
  return isPlainRecord(frame) && Number.isInteger(frame.number) && (frame.number as number) >= 1;
}

function numbered(frames: unknown[]): unknown[] {
  const kept = new Set<number>();
  const keeps = frames.map((frame) => {
    if (!hasNumber(frame) || kept.has(frame.number)) return false;
    kept.add(frame.number);
    return true;
  });
  let next = 1;
  return frames.map((frame, index) => {
    if (!isPlainRecord(frame) || keeps[index]) return frame;
    while (kept.has(next)) next += 1;
    kept.add(next);
    return { ...frame, number: next };
  });
}

function withoutMissingSections(frames: unknown[], sections: unknown): unknown[] {
  const known = new Set<string>();
  if (Array.isArray(sections)) {
    for (const section of sections) {
      if (isPlainRecord(section) && typeof section.id === "string") known.add(section.id);
    }
  }
  return frames.map((frame) =>
    isPlainRecord(frame) && typeof frame.section === "string" && !known.has(frame.section)
      ? { ...frame, section: null }
      : frame,
  );
}

export function upgradeDesignContent(value: unknown): unknown {
  if (!isPlainRecord(value) || (value.schemaVersion !== 1 && value.schemaVersion !== designSchemaVersion)) return value;
  if (!Array.isArray(value.frames)) return value;
  const sections = value.sections ?? [];
  return {
    ...value,
    schemaVersion: designSchemaVersion,
    sections,
    frames: withoutMissingSections(numbered(value.frames), sections),
  };
}

export const Design = z.preprocess(
  upgradeDesignContent,
  z
    .object({
      schemaVersion: z.union([z.literal(1), z.literal(designSchemaVersion)]),
      css: z.string().max(designLimits.css).default(""),
      start: z.string().regex(designFrameIdPattern).nullable().default(null),
      sections: z.array(DesignSection).max(designLimits.sections).optional(),
      components: z.array(DesignComponent).max(designLimits.components).optional(),
      prototypes: z.array(DesignPrototype).max(designLimits.prototypes).optional(),
      frames: z.array(DesignFrame).min(1).max(designLimits.frames),
    })
    .superRefine((design, context) => {
      const seen = new Set<string>();
      design.frames.forEach((frame, index) => {
        if (seen.has(frame.id)) {
          context.addIssue({ code: "custom", path: ["frames", index, "id"], message: "is used by another frame" });
        }
        seen.add(frame.id);
      });
      if (design.start !== null && !seen.has(design.start)) {
        context.addIssue({ code: "custom", path: ["start"], message: "is not a frame of this design" });
      }
      const sections = new Set<string>();
      (design.sections ?? []).forEach((section, index) => {
        if (sections.has(section.id)) {
          context.addIssue({ code: "custom", path: ["sections", index, "id"], message: "is used by another section" });
        }
        sections.add(section.id);
      });
      const prototypes = new Set<string>();
      (design.prototypes ?? []).forEach((prototype, index) => {
        if (prototypes.has(prototype.id)) {
          context.addIssue({
            code: "custom",
            path: ["prototypes", index, "id"],
            message: "is used by another prototype",
          });
        }
        prototypes.add(prototype.id);
      });
      const components = new Set<string>();
      const componentNames = new Set<string>();
      (design.components ?? []).forEach((component, index) => {
        const name = component.name.trim().toLowerCase();
        if (components.has(component.id)) {
          context.addIssue({
            code: "custom",
            path: ["components", index, "id"],
            message: "is used by another component",
          });
        }
        if (componentNames.has(name)) {
          context.addIssue({
            code: "custom",
            path: ["components", index, "name"],
            message: "is used by another component",
          });
        }
        components.add(component.id);
        componentNames.add(name);
      });
    }),
);
export type Design = z.infer<typeof Design>;

export function designFrameNumber(design: Pick<Design, "frames">, frame: Pick<DesignFrame, "id" | "number">): number {
  if (frame.number !== undefined) return frame.number;
  return design.frames.findIndex((item) => item.id === frame.id) + 1;
}

export function nextDesignFrameNumber(design: Pick<Design, "frames">): number {
  const used = new Set(design.frames.map((frame) => designFrameNumber(design, frame)));
  const highest = Math.max(0, ...used);
  if (highest < designLimits.frameNumber) return highest + 1;
  let free = 1;
  while (used.has(free)) free += 1;
  return free;
}

export function designSectionByReference(design: Pick<Design, "sections">, reference: string): DesignSection | null {
  const wanted = reference.trim();
  const sections = design.sections ?? [];
  const byId = sections.find((section) => section.id === wanted);
  if (byId) return byId;
  const lower = wanted.toLowerCase();
  const named = sections.filter((section) => section.name.trim().toLowerCase() === lower);
  return named.length === 1 ? (named[0] as DesignSection) : null;
}

export function designSectionFrames(design: Pick<Design, "frames">, sectionId: string | null): DesignFrame[] {
  return design.frames.filter((frame) => (frame.section ?? null) === sectionId);
}

export function designFrameSize(device: DesignDevice, size: Partial<DesignSize> = {}): DesignSize {
  if (device !== "custom") return designDeviceSizes[device];
  return {
    width: size.width ?? designDeviceSizes.desktop.width,
    height: size.height ?? designDeviceSizes.desktop.height,
  };
}

export function designDeviceFor(size: DesignSize): DesignDevice {
  for (const device of ["phone", "tablet", "desktop"] as const) {
    const known = designDeviceSizes[device];
    if (known.width === size.width && known.height === size.height) return device;
  }
  return "custom";
}

export type DesignBounds = { x: number; y: number; width: number; height: number };

export function designBounds(frames: readonly Pick<DesignFrame, "x" | "y" | "width" | "height">[]): DesignBounds {
  if (frames.length === 0) return { x: 0, y: 0, width: 0, height: 0 };
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const frame of frames) {
    left = Math.min(left, frame.x);
    top = Math.min(top, frame.y);
    right = Math.max(right, frame.x + frame.width);
    bottom = Math.max(bottom, frame.y + frame.height);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export function nextFramePlace(frames: readonly Pick<DesignFrame, "x" | "y" | "width" | "height">[]): {
  x: number;
  y: number;
} {
  if (frames.length === 0) return { x: 0, y: 0 };
  const bounds = designBounds(frames);
  return { x: Math.min(designLimits.coordinate, bounds.x + bounds.width + designFrameGap), y: bounds.y };
}

export function nextSectionFramePlace(
  frames: readonly Pick<DesignFrame, "x" | "y" | "width" | "height" | "section">[],
  sectionId: string | null,
): { x: number; y: number } {
  const members = frames.filter((frame) => (frame.section ?? null) === sectionId);
  if (members.length > 0) return nextFramePlace(members);
  if (frames.length === 0) return { x: 0, y: 0 };
  const bounds = designBounds(frames);
  return { x: bounds.x, y: Math.min(designLimits.coordinate, bounds.y + bounds.height + designSectionGap) };
}

export const designSectionPadding = { top: 100, side: 60, bottom: 60 } as const;

export function designSectionBox(members: readonly Pick<DesignFrame, "x" | "y" | "width" | "height">[]): DesignBounds {
  const inner = designBounds(members);
  return {
    x: inner.x - designSectionPadding.side,
    y: inner.y - designSectionPadding.top,
    width: inner.width + designSectionPadding.side * 2,
    height: inner.height + designSectionPadding.top + designSectionPadding.bottom,
  };
}

function boxesOverlap(first: DesignBounds, second: DesignBounds): boolean {
  return (
    first.x < second.x + second.width &&
    second.x < first.x + first.width &&
    first.y < second.y + second.height &&
    second.y < first.y + first.height
  );
}

function settledStart(asked: number, size: number, sectionStart: number, sectionSize: number): number {
  if (asked < 0 || asked >= sectionStart) return asked;
  const countedFromTheSection = asked <= sectionSize + designSectionGap;
  return countedFromTheSection ? sectionStart + asked : sectionStart - designFrameGap - size;
}

export function settleAddedFrames(design: Design, placedIds: ReadonlySet<string>): Design {
  const boxOf = (id: string) => designSectionBox(design.frames.filter((frame) => frame.section === id));
  const sections = [...new Set(design.frames.flatMap((frame) => (frame.section ? [frame.section] : [])))];
  const shifts = new Map<string, { x: number; y: number }>();
  for (const section of sections) {
    const members = design.frames.filter((frame) => frame.section === section);
    const added = members.filter((frame) => placedIds.has(frame.id));
    const settled = members.filter((frame) => !placedIds.has(frame.id));
    if (added.length === 0 || settled.length === 0) continue;
    const landsOnAnother = sections.some(
      (other) =>
        other !== section &&
        boxesOverlap(designSectionBox(members), boxOf(other)) &&
        !boxesOverlap(designSectionBox(settled), boxOf(other)),
    );
    if (!landsOnAnother) continue;
    const corner = designBounds(settled);
    const block = designBounds(added);
    const shift = {
      x: settledStart(block.x, block.width, corner.x, corner.width) - block.x,
      y: settledStart(block.y, block.height, corner.y, corner.height) - block.y,
    };
    const fits = added.every(
      (frame) => frame.x + shift.x <= designLimits.coordinate && frame.y + shift.y <= designLimits.coordinate,
    );
    if (fits) for (const frame of added) shifts.set(frame.id, shift);
  }
  if (shifts.size === 0) return design;
  return {
    ...design,
    frames: design.frames.map((frame) => {
      const shift = shifts.get(frame.id);
      return shift ? { ...frame, x: frame.x + shift.x, y: frame.y + shift.y } : frame;
    }),
  };
}

type SectionGroup = { id: string; members: DesignFrame[]; original: DesignBounds; box: DesignBounds };

function onOneRow(first: DesignBounds, second: DesignBounds): boolean {
  return Math.abs(first.y - second.y) * 2 < Math.min(first.height, second.height);
}

function moveOutOf(group: SectionGroup, others: readonly SectionGroup[], blocks: (other: SectionGroup) => boolean) {
  let blocker = others.find((other) => blocks(other) && boxesOverlap(group.box, other.box));
  while (blocker) {
    const clear = blocker.box;
    group.box = onOneRow(group.original, blocker.original)
      ? { ...group.box, x: clear.x + clear.width + designFrameGap }
      : { ...group.box, y: clear.y + clear.height + designSectionGap };
    blocker = others.find((other) => blocks(other) && boxesOverlap(group.box, other.box));
  }
}

export function separateDesignSections(design: Design): Design {
  const groups: SectionGroup[] = [];
  for (const section of design.sections ?? []) {
    const members = design.frames.filter((frame) => frame.section === section.id);
    if (members.length === 0) continue;
    const original = designSectionBox(members);
    groups.push({ id: section.id, members, original, box: original });
  }
  const sideways: SectionGroup[] = [];
  for (const group of [...groups].sort((first, second) => first.original.x - second.original.x)) {
    moveOutOf(group, sideways, (other) => onOneRow(group.original, other.original));
    sideways.push(group);
  }
  const downward: SectionGroup[] = [];
  for (const group of [...groups].sort((first, second) => first.box.y - second.box.y || first.box.x - second.box.x)) {
    moveOutOf(group, downward, (other) => !onOneRow(group.original, other.original));
    downward.push(group);
  }
  const shifts = new Map<string, { x: number; y: number }>();
  for (const group of groups) {
    const shift = { x: group.box.x - group.original.x, y: group.box.y - group.original.y };
    const fits = group.members.every(
      (frame) => frame.x + shift.x <= designLimits.coordinate && frame.y + shift.y <= designLimits.coordinate,
    );
    if ((shift.x !== 0 || shift.y !== 0) && fits) shifts.set(group.id, shift);
  }
  if (shifts.size === 0) return design;
  return {
    ...design,
    frames: design.frames.map((frame) => {
      const shift = frame.section ? shifts.get(frame.section) : undefined;
      return shift ? { ...frame, x: frame.x + shift.x, y: frame.y + shift.y } : frame;
    }),
  };
}

const linkAttributePattern = /(\sdata-link\s*=\s*)(["'])(.*?)\2/gi;

export function designFrameLinks(html: string): string[] {
  const links = new Set<string>();
  for (const match of html.matchAll(linkAttributePattern)) {
    const value = (match[3] as string).trim();
    if (value) links.add(value);
  }
  return [...links];
}

export function resolveDesignLinks(html: string, resolve: (value: string) => string | null): string {
  return html.replace(linkAttributePattern, (whole, before: string, quote: string, value: string) => {
    const target = resolve(value.trim());
    return target ? `${before}${quote}${target}${quote}` : whole;
  });
}

const frameNumberReferencePattern = /^#(\d{1,6})$/;

export function designFrameByReference(design: Pick<Design, "frames">, reference: string): DesignFrame | null {
  const wanted = reference.trim();
  const byId = design.frames.find((frame) => frame.id === wanted);
  if (byId) return byId;
  const numberMatch = frameNumberReferencePattern.exec(wanted);
  if (numberMatch) {
    const wantedNumber = Number(numberMatch[1]);
    const byNumber = design.frames.find((frame) => designFrameNumber(design, frame) === wantedNumber);
    if (byNumber) return byNumber;
  }
  const lower = wanted.toLowerCase();
  const named = design.frames.filter((frame) => frame.name.trim().toLowerCase() === lower);
  return named.length === 1 ? (named[0] as DesignFrame) : null;
}

function asDeck(design: Pick<Design, "css" | "frames" | "components">) {
  return {
    css: design.css,
    slides: [
      ...design.frames.map((frame) => ({ id: frame.id, html: frame.html, notes: "", transition: "none" as const })),
      ...(design.components ?? []).map((component) => ({
        id: component.id,
        html: component.html,
        notes: "",
        transition: "none" as const,
      })),
    ],
  };
}

export function designFileIds(design: Pick<Design, "css" | "frames" | "components">): string[] {
  return htmlDeckFileIds(asDeck(design));
}

export function renameDesignFiles(design: Design, renamed: ReadonlyMap<string, string>): Design {
  return {
    ...design,
    css: renameHtmlDeckFiles(design.css, renamed),
    frames: design.frames.map((frame) => ({ ...frame, html: renameHtmlDeckFiles(frame.html, renamed) })),
    ...(design.components
      ? {
          components: design.components.map((component) => ({
            ...component,
            html: renameHtmlDeckFiles(component.html, renamed),
          })),
        }
      : {}),
  };
}

export function designFontsUsed(design: Pick<Design, "css" | "frames" | "components">): HtmlDeckFont[] {
  return htmlDeckFontsUsed(asDeck(design));
}

export function designFrameText(frame: Pick<DesignFrame, "html">): string {
  return htmlDeckSlideText(frame.html);
}

export function designSearchText(design: Design): string {
  return [
    ...(design.sections ?? []).map((section) => section.name),
    ...(design.components ?? []).map((component) => component.name),
    ...design.frames.flatMap((frame) => [frame.name, frame.route ?? "", designFrameText(frame)]),
  ]
    .filter(Boolean)
    .join("\n");
}

export function blankDesign(id: string): Design {
  const size = designDeviceSizes.phone;
  return {
    schemaVersion: designSchemaVersion,
    css: ".polen-frame{background:#fbfaf7;color:#16191a;font-family:Geist,sans-serif}",
    start: id,
    sections: [],
    frames: [{ id, name: "Screen 1", device: "phone", x: 0, y: 0, ...size, html: "", number: 1 }],
  };
}
