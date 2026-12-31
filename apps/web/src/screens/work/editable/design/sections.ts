import {
  designSectionBox,
  designSectionPadding,
  type Design,
  type DesignBounds,
  type DesignFrame,
} from "@polen/shared";

export const sectionPadding = designSectionPadding;

const frameNameHeight = 22;

export function sectionTitleReplacesNames(zoom: number): boolean {
  return sectionPadding.top * zoom < frameNameHeight;
}

export type SectionBox = { id: string; name: string; count: number; bounds: DesignBounds };

export function sectionBoxes(design: Pick<Design, "sections">, frames: readonly DesignFrame[]): SectionBox[] {
  const boxes: SectionBox[] = [];
  for (const section of design.sections ?? []) {
    const members = frames.filter((frame) => frame.section === section.id);
    if (members.length === 0) continue;
    boxes.push({ id: section.id, name: section.name, count: members.length, bounds: designSectionBox(members) });
  }
  return boxes;
}

export type FrameGroup = { section: { id: string; name: string } | null; frames: DesignFrame[] };

export function frameGroups(design: Pick<Design, "sections" | "frames">): FrameGroup[] {
  const sections = design.sections ?? [];
  const known = new Set(sections.map((section) => section.id));
  const loose = design.frames.filter((frame) => !frame.section || !known.has(frame.section));
  const groups: FrameGroup[] = loose.length > 0 ? [{ section: null, frames: loose }] : [];
  for (const section of sections) {
    const members = design.frames.filter((frame) => frame.section === section.id);
    if (members.length > 0) groups.push({ section: { id: section.id, name: section.name }, frames: members });
  }
  return groups;
}
