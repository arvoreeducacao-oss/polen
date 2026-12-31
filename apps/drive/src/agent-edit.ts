import { z } from "zod";
import {
  applyDeckOps,
  applyHtmlDeckOperations,
  Deck,
  DeckEditError,
  DeckError,
  deckModelView,
  DeckOp,
  DeckOperation,
  deckToModelView,
  describeDeckEdit,
  type DocumentBlock,
  type DocumentContent,
  documentSpec,
  fileUrlInTextPattern,
  HtmlDeck,
  textHasPendingImage,
} from "@polen/shared";
import { BoardOp, applyBoardOps, boardEditSummary, boardKindSpec, boardToModelView } from "@polen/shared/board";
import {
  DocumentOperation,
  applyDocumentOperations,
  artifactImagePrefix,
  documentOutline,
  markPersonCells,
  missingNote,
  resolveWrittenMentions,
  type PersonFinder,
} from "@polen/shared/document-edit";
import { SpreadsheetOp, Workbook, applySpreadsheetOps, workbookModelView } from "@polen/shared/spreadsheet";

export const maxAgentEditOperations = 100;

export const agentEditKinds = ["document", "spreadsheet", "presentation", "deck", "board"] as const;
export type AgentEditKind = (typeof agentEditKinds)[number];

export function isAgentEditKind(kind: string): kind is AgentEditKind {
  return (agentEditKinds as readonly string[]).includes(kind);
}

export const AgentEdit = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("document"), operations: z.array(DocumentOperation).min(1).max(maxAgentEditOperations) }),
  z.object({ kind: z.literal("spreadsheet"), operations: z.array(SpreadsheetOp).min(1).max(maxAgentEditOperations) }),
  z.object({ kind: z.literal("presentation"), operations: z.array(DeckOp).min(1).max(maxAgentEditOperations) }),
  z.object({ kind: z.literal("deck"), operations: z.array(DeckOperation).min(1).max(maxAgentEditOperations) }),
  z.object({
    kind: z.literal("board"),
    operations: z.array(BoardOp).min(1).max(maxAgentEditOperations),
    images: z.record(z.string().max(64), z.string().max(100)).optional(),
  }),
]);
export type AgentEdit = z.infer<typeof AgentEdit>;

export type AgentEditResult = { ok: true; content: object; summary: string } | { ok: false; message: string };

const chatImageAdvice =
  "Images made in a chat cannot be placed from here. Store the image in the file with drive_add_image and use the fileId it gives.";

function countOf(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function hasChatImages(blocks: readonly DocumentBlock[]): boolean {
  return blocks.some((block) => {
    const url = block.type === "image" ? block.props?.url : undefined;
    if (typeof url === "string" && url.startsWith(artifactImagePrefix)) return true;
    return block.children ? hasChatImages(block.children) : false;
  });
}

async function editDocument(
  content: unknown,
  operations: DocumentOperation[],
  findPerson: PersonFinder | undefined,
): Promise<AgentEditResult> {
  const current = documentSpec.content.safeParse(content);
  if (!current.success) return { ok: false, message: "The document could not be read." };
  const applied = applyDocumentOperations(current.data, operations);
  if (!applied.ok) return applied;
  if (hasChatImages(applied.content.blocks)) return { ok: false, message: chatImageAdvice };
  const mentioned = await resolveWrittenMentions(applied.content.blocks, findPerson, operations);
  const blocks: DocumentContent = { ...applied.content, blocks: markPersonCells(mentioned.blocks) };
  return {
    ok: true,
    content: blocks,
    summary: `${applied.summary}${missingNote(mentioned.missing)}`.trim(),
  };
}

function editSpreadsheet(content: unknown, operations: SpreadsheetOp[]): AgentEditResult {
  const current = Workbook.safeParse(content);
  if (!current.success) return { ok: false, message: "The spreadsheet could not be read." };
  const applied = applySpreadsheetOps(current.data, operations);
  if (!applied.ok) return { ok: false, message: applied.message };
  return {
    ok: true,
    content: applied.workbook,
    summary: [
      `${countOf(operations.length, "change")} applied.`,
      ...applied.notes,
      "The Drive does not calculate formulas: a formula you wrote shows its result once the spreadsheet opens.",
    ].join(" "),
  };
}

function editPresentation(content: unknown, operations: DeckOp[]): AgentEditResult {
  const current = Deck.safeParse(content);
  if (!current.success) return { ok: false, message: "The presentation could not be read." };
  for (const [index, operation] of operations.entries()) {
    for (const image of [operation.slide?.image, operation.element?.image]) {
      if (!image) continue;
      if (image.artifactId !== undefined || image.fileId === undefined) {
        return { ok: false, message: `Op ${index + 1} (${operation.op}): ${chatImageAdvice}` };
      }
    }
  }
  try {
    const next = applyDeckOps(current.data, operations);
    return { ok: true, content: next, summary: describeDeckEdit(current.data, next, operations.length) };
  } catch (error) {
    if (error instanceof DeckError) return { ok: false, message: error.message };
    throw error;
  }
}

const noChatImages = (text: string): Promise<string> =>
  textHasPendingImage(text) ? Promise.reject(new DeckEditError(chatImageAdvice)) : Promise.resolve(text);

async function editDeck(content: unknown, operations: DeckOperation[]): Promise<AgentEditResult> {
  const current = HtmlDeck.safeParse(content);
  if (!current.success) return { ok: false, message: "The presentation could not be read." };
  try {
    return {
      ok: true,
      content: await applyHtmlDeckOperations(current.data, operations, noChatImages),
      summary: `${countOf(operations.length, "change")} applied.`,
    };
  } catch (error) {
    if (error instanceof DeckEditError) return { ok: false, message: error.message };
    throw error;
  }
}

function editBoard(
  content: unknown,
  operations: BoardOp[],
  images: Readonly<Record<string, string>> = {},
): AgentEditResult {
  const current = boardKindSpec.content.safeParse(content);
  if (!current.success) return { ok: false, message: "The board could not be read." };
  const applied = applyBoardOps(current.data, operations, undefined, { images });
  if (!applied.ok) return { ok: false, message: applied.error };
  return { ok: true, content: applied.scene, summary: boardEditSummary(applied) };
}

export function imageFilesOf(edit: AgentEdit): string[] {
  const ids = new Set<string>();
  const visit = (value: unknown, key: string | null): void => {
    if (typeof value === "string") {
      if (key === "fileId") ids.add(value);
      for (const match of value.matchAll(fileUrlInTextPattern)) if (match[1]) ids.add(match[1]);
    } else if (Array.isArray(value)) value.forEach((item) => visit(item, null));
    else if (value && typeof value === "object") {
      for (const [name, inner] of Object.entries(value)) visit(inner, name);
    }
  };
  visit(edit.operations, null);
  return [...ids];
}

export async function applyAgentEdit(
  edit: AgentEdit,
  content: unknown,
  findPerson?: PersonFinder,
): Promise<AgentEditResult> {
  switch (edit.kind) {
    case "document":
      return editDocument(content, edit.operations, findPerson);
    case "spreadsheet":
      return editSpreadsheet(content, edit.operations);
    case "presentation":
      return editPresentation(content, edit.operations);
    case "deck":
      return editDeck(content, edit.operations);
    case "board":
      return editBoard(content, edit.operations, edit.images);
  }
}

export type AgentOutlineOptions = { sheet?: string; range?: string };

export function agentEditOutline(
  kind: AgentEditKind,
  content: unknown,
  options: AgentOutlineOptions = {},
): { ok: true; text: string } | { ok: false; message: string } {
  const unreadable = { ok: false as const, message: "The file could not be read." };
  switch (kind) {
    case "document": {
      const parsed = documentSpec.content.safeParse(content);
      return parsed.success ? { ok: true, text: documentOutline(parsed.data) } : unreadable;
    }
    case "spreadsheet": {
      const parsed = Workbook.safeParse(content);
      if (!parsed.success) return unreadable;
      const view = workbookModelView(parsed.data, options);
      return view.ok ? { ok: true, text: view.text } : { ok: false, message: view.message };
    }
    case "presentation": {
      const parsed = Deck.safeParse(content);
      return parsed.success ? { ok: true, text: deckToModelView(parsed.data) } : unreadable;
    }
    case "deck": {
      const parsed = HtmlDeck.safeParse(content);
      return parsed.success ? { ok: true, text: deckModelView(parsed.data) } : unreadable;
    }
    case "board": {
      const parsed = boardKindSpec.content.safeParse(content);
      return parsed.success ? { ok: true, text: boardToModelView(parsed.data) } : unreadable;
    }
  }
}
