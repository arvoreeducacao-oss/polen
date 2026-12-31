import { z } from "zod";
import {
  Design,
  DesignCreateInput,
  DesignEditError,
  DocumentContent,
  DriveTitle,
  HtmlDeck,
  HtmlDeckCreateInput,
  MeetingId,
  MeetingOwnerEmail,
  buildDesign,
  maxArtifactBytes,
  maxMeetingDocumentChars,
  mergeDesignChange,
  newDesignFrameId,
  newHtmlDeckSlideId,
  parseEditableContent,
  editableKindSpec,
  type DocumentBlock,
} from "@polen/shared";
import { markdownToBlocks } from "@polen/shared/document-edit";
import { SpreadsheetModelInput, workbookFromModelInput } from "@polen/shared/spreadsheet";
import { asRoomReadsIt, mergeAgentBlocks } from "./agent-room-save.ts";
import { DriveFailure } from "./items.ts";

const file = {
  ownerEmail: MeetingOwnerEmail,
  meeting: MeetingId,
  file: z.number().int().min(1).max(100),
  title: DriveTitle,
  baseVersion: z.number().int().min(1).nullable(),
};

export const MeetingSaveRequest = z.discriminatedUnion("kind", [
  z
    .object({
      ...file,
      kind: z.literal("document"),
      markdown: z.string().trim().min(1).max(maxMeetingDocumentChars),
    })
    .strict(),
  z.object({ ...file, ...SpreadsheetModelInput.shape, kind: z.literal("spreadsheet") }).strict(),
  z.object({ ...file, ...HtmlDeckCreateInput.shape, kind: z.literal("deck") }).strict(),
  z.object({ ...file, kind: z.literal("design"), design: DesignCreateInput }).strict(),
  z.object({ ...file, kind: z.literal("html"), html: z.string().trim().min(1).max(maxArtifactBytes) }).strict(),
]);
export type MeetingSaveRequest = z.infer<typeof MeetingSaveRequest>;

const maxComparedPairs = 4_000_000;

const withoutId = ({ id: _id, ...rest }: DocumentBlock) => JSON.stringify(rest);

export function carryBlockIds(before: readonly DocumentBlock[], wanted: readonly DocumentBlock[]): DocumentBlock[] {
  if (before.length * wanted.length > maxComparedPairs) return [...wanted];
  const old = before.map(withoutId);
  const next = wanted.map(withoutId);
  const common = Array.from({ length: old.length + 1 }, () => new Array<number>(next.length + 1).fill(0));
  const at = (left: number, right: number) => common[left]?.[right] ?? 0;
  for (let left = old.length - 1; left >= 0; left -= 1) {
    for (let right = next.length - 1; right >= 0; right -= 1) {
      const row = common[left];
      if (!row) continue;
      row[right] =
        old[left] === next[right] ? at(left + 1, right + 1) + 1 : Math.max(at(left + 1, right), at(left, right + 1));
    }
  }
  const carried = [...wanted];
  let left = 0;
  let right = 0;
  let pendingOld: DocumentBlock[] = [];
  let pendingNew: number[] = [];
  const settle = () => {
    for (const index of pendingNew) {
      const block = carried[index];
      const match = pendingOld.findIndex((candidate) => candidate.type === block?.type);
      const previous = pendingOld[match];
      if (!block || !previous) continue;
      carried[index] = { ...block, id: previous.id };
      pendingOld = pendingOld.slice(match + 1);
    }
    pendingOld = [];
    pendingNew = [];
  };
  while (left < before.length || right < wanted.length) {
    const previous = before[left];
    const block = wanted[right];
    if (previous && block && old[left] === next[right]) {
      settle();
      carried[right] = { ...block, id: previous.id };
      left += 1;
      right += 1;
    } else if (previous && (!block || at(left + 1, right) >= at(left, right + 1))) {
      pendingOld.push(previous);
      left += 1;
    } else {
      pendingNew.push(right);
      right += 1;
    }
  }
  settle();
  return carried;
}

export function carrySlideIds(before: HtmlDeck, wanted: HtmlDeck): HtmlDeck {
  const free = new Set(before.slides.map((slide) => slide.id));
  const ids = wanted.slides.map((slide) => {
    const same = before.slides.find((old) => free.has(old.id) && old.html === slide.html);
    if (same) free.delete(same.id);
    return same?.id ?? null;
  });
  return {
    ...wanted,
    slides: wanted.slides.map((slide, index) => {
      const there = before.slides[index]?.id;
      const id = ids[index] ?? (there && free.delete(there) ? there : slide.id);
      return { ...slide, id };
    }),
  };
}

export function carryDesignIds(before: Design, wanted: Design): Design {
  let text = JSON.stringify(wanted);
  const carry = (
    old: readonly { id: string; name: string }[] = [],
    next: readonly { id: string; name: string }[] = [],
  ) => {
    const free = new Map(old.map((entry) => [entry.name.toLowerCase(), entry.id]));
    for (const { id, name } of next) {
      const known = free.get(name.toLowerCase());
      if (!known) continue;
      free.delete(name.toLowerCase());
      text = text.replaceAll(id, known);
    }
  };
  carry(before.frames, wanted.frames);
  carry(before.sections, wanted.sections);
  carry(before.components, wanted.components);
  return Design.parse(JSON.parse(text));
}

const refused = () => new DriveFailure("invalid", 400);
const conflict = () => new DriveFailure("version_conflict", 409);

const blocksOf = (markdown: string) => asRoomReadsIt(markdownToBlocks(markdown));

function designOf(input: DesignCreateInput): Design {
  try {
    return buildDesign(input, newDesignFrameId);
  } catch (error) {
    if (error instanceof DesignEditError) throw refused();
    throw error;
  }
}

const deckOf = (input: HtmlDeckCreateInput): HtmlDeck =>
  HtmlDeck.parse({
    schemaVersion: 1,
    css: input.css,
    slides: input.slides.map((slide) => ({ ...slide, id: newHtmlDeckSlideId() })),
  });

export function documentJsonFromMarkdown(markdown: string): string {
  return JSON.stringify(DocumentContent.parse({ schemaVersion: 1, blocks: blocksOf(markdown) }));
}

export function newContent(input: MeetingSaveRequest): string {
  switch (input.kind) {
    case "document":
      return documentJsonFromMarkdown(input.markdown);
    case "spreadsheet": {
      const built = workbookFromModelInput({ sheets: input.sheets });
      if (!built.ok) throw refused();
      return JSON.stringify(built.workbook);
    }
    case "deck":
      return JSON.stringify(deckOf(input));
    case "design":
      return JSON.stringify(designOf(input.design));
    case "html":
      return input.html;
  }
}

function saved(kind: "document" | "deck" | "design", text: string): unknown {
  const spec = editableKindSpec(kind);
  const parsed = spec ? parseEditableContent(spec, text) : null;
  if (!parsed?.ok) throw refused();
  return parsed.content;
}

export function changedContent(input: MeetingSaveRequest, base: string, now: string): string {
  if (input.kind === "document") {
    const before = asRoomReadsIt(DocumentContent.parse(saved("document", base)).blocks);
    const current = DocumentContent.parse(saved("document", now));
    const wanted = carryBlockIds(before, blocksOf(input.markdown));
    const blocks = mergeAgentBlocks(asRoomReadsIt(current.blocks), before, wanted);
    if (!blocks) throw conflict();
    return JSON.stringify(DocumentContent.parse({ ...current, blocks }));
  }
  if (input.kind === "design") {
    const before = Design.parse(saved("design", base));
    const merged = mergeDesignChange(
      before,
      carryDesignIds(before, designOf(input.design)),
      Design.parse(saved("design", now)),
    );
    if (!merged) throw conflict();
    return JSON.stringify(merged);
  }
  if (base !== now) throw conflict();
  if (input.kind === "deck") {
    return JSON.stringify(carrySlideIds(HtmlDeck.parse(saved("deck", base)), deckOf(input)));
  }
  return newContent(input);
}
