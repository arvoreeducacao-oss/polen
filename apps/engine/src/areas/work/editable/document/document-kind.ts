import { z } from "zod";
import {
  documentSpec,
  isDocumentTable,
  columnHeader,
  polenFileUrl,
  walkDocument,
  type ArtifactActivity,
  type DocumentBlock,
  type DocumentContent,
  type DocumentInline,
} from "@polen/shared";
import {
  DocumentOperation,
  applyDocumentOperations,
  artifactImagePrefix,
  documentOutline,
  joinTexts,
  locateBlock,
  markPersonCells,
  missingNote,
  parseBlocks,
  pendingMentionId,
  resolveColumn,
  resolveMentions,
  resolveWrittenMentions,
  unresolvedText,
} from "@polen/shared/document-edit";
import { brand } from "@polen/shared/brand";
import { defineEditableKind, type EditableKindContext, type EditOutcome, type LiveDraft } from "../kind-module.ts";
import type { LiveDocumentSession } from "./live-document.ts";

const Markdown = z.string().max(500_000);

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

type ImageResolution = { ok: true; blocks: DocumentBlock[] } | { ok: false; message: string };

export async function placeGeneratedImages(
  blocks: DocumentBlock[],
  imageFile: EditableKindContext["imageFile"],
): Promise<ImageResolution> {
  const placed: DocumentBlock[] = [];
  for (const block of blocks) {
    let next = block;
    const url = block.type === "image" ? block.props?.url : undefined;
    if (typeof url === "string" && url.startsWith(artifactImagePrefix)) {
      const artifactId = url.slice(artifactImagePrefix.length);
      const fileId = await imageFile(artifactId);
      if (!fileId) {
        return {
          ok: false,
          message: `There is no image ${artifactId} made in this conversation. Use the id of an image artifact from this chat.`,
        };
      }
      next = { ...block, props: { ...block.props, url: polenFileUrl(fileId) } };
    }
    if (next.children?.length) {
      const children = await placeGeneratedImages(next.children, imageFile);
      if (!children.ok) return children;
      next = { ...next, children: children.blocks };
    }
    placed.push(next);
  }
  return { ok: true, blocks: placed };
}

function pendingMentionsAsText(blocks: DocumentBlock[]): DocumentBlock[] {
  return blocks.map((block) => {
    const content = block.content;
    const plain = (inline: DocumentInline[]) =>
      joinTexts(
        inline.map((part) =>
          part.type === "mention" && part.props.personId === pendingMentionId ? unresolvedText(part.props.name) : part,
        ),
      );
    const next: DocumentBlock = Array.isArray(content)
      ? { ...block, content: plain(content) }
      : content?.type === "tableContent"
        ? {
            ...block,
            content: {
              ...content,
              rows: content.rows.map((row) => ({
                ...row,
                cells: row.cells.map((cell) =>
                  Array.isArray(cell) ? plain(cell) : { ...cell, content: plain(cell.content) },
                ),
              })),
            },
          }
        : block;
    return next.children?.length ? { ...next, children: pendingMentionsAsText(next.children) } : next;
  });
}

const livePrefix = "live-";

function withoutPendingImages(blocks: DocumentBlock[]): DocumentBlock[] {
  return blocks.flatMap((block) => {
    const url = block.type === "image" ? block.props?.url : undefined;
    if (typeof url === "string" && url.startsWith(artifactImagePrefix)) return [];
    return [{ ...block, ...(block.children ? { children: withoutPendingImages(block.children) } : {}) }];
  });
}

function stableIds(blocks: DocumentBlock[], known: ReadonlySet<string>): DocumentBlock[] {
  let next = 0;
  const relabel = (list: DocumentBlock[]): DocumentBlock[] =>
    list.map((block) => ({
      ...block,
      id: known.has(block.id) ? block.id : `${livePrefix}${next++}`,
      ...(block.children ? { children: relabel(block.children) } : {}),
    }));
  return relabel(blocks);
}

function blockSignatures(blocks: DocumentBlock[]): Map<string, string> {
  const signatures = new Map<string, string>();
  walkDocument(blocks, (block) =>
    signatures.set(block.id, JSON.stringify([block.type, block.props ?? null, block.content ?? null])),
  );
  return signatures;
}

function lastBlockId(blocks: DocumentBlock[]): string | null {
  let last: string | null = null;
  walkDocument(blocks, (block) => {
    last = block.id;
  });
  return last;
}

function lastChangedBlock(before: DocumentBlock[], after: DocumentBlock[]): string | null {
  const previous = blockSignatures(before);
  let last: string | null = null;
  walkDocument(after, (block) => {
    if (previous.get(block.id) !== JSON.stringify([block.type, block.props ?? null, block.content ?? null]))
      last = block.id;
  });
  return last;
}

function writingActivity(blocks: DocumentBlock[]): ArtifactActivity {
  const sections = blocks.filter((block) => block.type === "heading").length;
  return sections > 0
    ? { code: "writing_section", current: sections, total: null }
    : { code: "writing_document", current: null, total: null };
}

export function previewDocumentCreate(markdown: unknown): LiveDraft<DocumentContent> | null {
  if (typeof markdown !== "string" || !markdown.trim()) return null;
  const blocks = stableIds(pendingMentionsAsText(withoutPendingImages(parseBlocks(markdown))), new Set());
  if (blocks.length === 0) return null;
  return { content: { schemaVersion: 1, blocks }, focus: lastBlockId(blocks), activity: writingActivity(blocks) };
}

export function previewDocumentEdit(
  current: DocumentContent,
  operations: unknown[],
): LiveDraft<DocumentContent> | null {
  const valid: DocumentOperation[] = [];
  for (const operation of operations) {
    const parsed = DocumentOperation.safeParse(operation);
    if (!parsed.success) break;
    valid.push(parsed.data);
  }
  if (valid.length === 0) return null;
  const known = new Set<string>();
  walkDocument(current.blocks, (block) => known.add(block.id));
  const settle = (list: DocumentOperation[]): DocumentBlock[] | null => {
    if (list.length === 0) return current.blocks;
    const applied = applyDocumentOperations(current, list);
    return applied.ok ? stableIds(pendingMentionsAsText(withoutPendingImages(applied.content.blocks)), known) : null;
  };
  const before = settle(valid.slice(0, -1));
  const after = settle(valid);
  if (!before || !after) return null;
  const last = valid[valid.length - 1];
  const writes = valid.filter((operation) => operation.type !== "delete").length;
  const activity: ArtifactActivity =
    last?.type === "replace_all"
      ? writingActivity(after)
      : writes > 1
        ? { code: "writing_section", current: writes, total: null }
        : { code: "writing_document", current: null, total: null };
  return { content: { ...current, blocks: after }, focus: lastChangedBlock(before, after), activity };
}

export async function applyDocumentEdit(
  content: DocumentContent,
  operations: DocumentOperation[],
  context: EditableKindContext,
): Promise<EditOutcome<DocumentContent>> {
  const outcome = applyDocumentOperations(content, operations);
  if (!outcome.ok) return outcome;
  const placed = await placeGeneratedImages(outcome.content.blocks, context.imageFile);
  if (!placed.ok) return placed;
  const mentioned = await resolveWrittenMentions(placed.blocks, context.findPerson, operations);
  return {
    ...outcome,
    summary: `${outcome.summary}${missingNote(mentioned.missing)}`.trim(),
    content: { ...outcome.content, blocks: markPersonCells(mentioned.blocks) },
  };
}

const liveStepMs = 120;

function namesOf(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

function liveLabel(blocks: DocumentBlock[], operations: DocumentOperation[]): string {
  const [first] = operations;
  if (first?.type !== "set_cell") return "";
  if (!operations.every((operation) => operation.type === "set_cell" && operation.block === first.block)) return "";
  if (!operations.every((operation) => operation.type === "set_cell" && operation.column === first.column)) return "";
  const located = locateBlock(blocks, first.block);
  const table = located.ok && isDocumentTable(located.found.block.content) ? located.found.block.content : null;
  const column = table ? resolveColumn(table, first.column) : null;
  if (!table || !column?.ok) return "";
  return columnHeader(table, column.index).slice(0, 80);
}

export async function applyDocumentEditLive(
  live: LiveDocumentSession,
  content: DocumentContent,
  operations: DocumentOperation[],
  context: EditableKindContext,
  model: string | null,
): Promise<EditOutcome<DocumentContent>> {
  const others = live.others();
  if (others.length > 0 && operations.some((operation) => operation.type === "replace_all")) {
    return {
      ok: false,
      message: `${namesOf(others)} ${others.length === 1 ? "is" : "are"} in the document now, and rewriting all of it would erase what they are writing. Change it block by block instead.`,
    };
  }
  live.begin(liveLabel(live.blocks(), operations), operations.length);
  let applied = 0;
  let failure: string | null = null;
  try {
    for (const operation of operations) {
      if (live.stopped() || context.signal.aborted) break;
      const outcome = await applyDocumentEdit({ ...content, blocks: live.blocks() }, [operation], context);
      if (!outcome.ok) {
        failure = outcome.message.replace(/^Operation 1: /, "");
        break;
      }
      live.write(outcome.content.blocks);
      applied += 1;
      live.step(applied);
      if (applied < operations.length) await new Promise((resolve) => setTimeout(resolve, liveStepMs));
    }
  } finally {
    await live.end(model);
  }
  if (applied === 0 && failure) return { ok: false, message: `Operation 1: ${failure}` };
  const present = live.others();
  const notes = [
    `Wrote ${applied} of ${plural(operations.length, "change")} into the shared document while it was open${present.length > 0 ? ` with ${namesOf(present)}` : ""}.`,
    failure
      ? `Operation ${applied + 1} failed: ${failure} The ${plural(applied, "change")} before it ${applied === 1 ? "is" : "are"} already in the document; send only the rest, against the document as it is now.`
      : "",
    live.stopped() && applied < operations.length
      ? `Someone in the document pressed Stop. Do not change the document again in this turn; tell the person what changed.`
      : "",
  ];
  return {
    ok: true,
    content: { ...content, blocks: live.blocks() },
    summary: notes.filter(Boolean).join(" "),
  };
}

export const documentInstructions = [
  "Documents: create_document makes a document the person edits like a page in a word processor, in the panel next to the chat and in Files. Use it instead of a markdown artifact for anything the person will keep working on: reports, plans, proposals, meeting notes, letters and wiki pages.",
  `Write a document in Markdown: headings, paragraphs, bold, italic, strikethrough, inline code, links (http, https and mailto only), bullet, numbered and task lists, quotes, code blocks, tables and horizontal rules. For underlined or colored text write <u>text</u>, <span data-color="red">text</span> or <mark data-color="yellow">text</mark>, with the colors gray, brown, red, orange, yellow, green, blue, purple or pink; other HTML is not supported.`,
  "A block's own color, background, alignment and kind show in braces after its id, such as {toggle color=red align=center}. Change them with set_block, which keeps the text: it turns a block into a toggle list item that folds the blocks under it, sets a heading's level or toggle, checks a checklist box, and sets textColor, backgroundColor and textAlignment. Move a block, with the blocks under it, with move after, before or into another block; into nests it under that block.",
  `To put an image ${brand.name} made in this conversation into a document, write ![caption](art_…) on its own line with the id of the image artifact. For an image file id you were given, such as a skill's logo, write ![caption](moss-file:file_…). Images already in a document read as ![caption](moss-file:file_…): keep that line as it is to keep the image, and move or delete it like any block. Images from the web cannot be placed; link to them instead.`,
  "To mention a person, write @[their full name], such as @[Caio Lemos]: it becomes a mention, and the person gets an e-mail when the document is in the Drive and they can open it. Mentions already in a document read as [@Name](person:id); keep that text as it is to keep the mention. Mention people only when the person asks you to, or when the document is about work someone has to do.",
  "Tables can have typed columns. read_artifact lists them under the table as Columns: text, option (a fixed list shown as colored tags, with its options), person (one or more people per cell), date (shown as day and month, in red once it has passed), checkbox (read as \u2611 or \u2610), number (summed under the column), link, image (one image per cell, read as ![caption](moss-file:file_…); the images of the document come with read_artifact so you can see them) or id (a number the table gives each new row by itself, kept when the column is made from one that already had numbers; people use it to name a row, so never change it, and leave it empty in rows you add). To track work in a table, such as status or who owns each row, make the column typed with set_column, then fill cells with set_cell. Add rows with insert_rows, remove them with delete_rows and reorder them with move_rows: the column types, the ids and the comments of the rows stay. Add, remove and reorder columns with insert_column, delete_column and move_column. set_column also renames a column (name), sets its width in pixels, and takes options as {name, color, renamedFrom} to color an option or rename it while keeping its cells. set_table turns the header row or the header column on or off. merge_cells merges a range of cells into one, from a top row and left column, with rows and columns for its size; split_cells splits a merged cell back. The outline marks a merged cell with {merged rows=N columns=N}. A date column and a checkbox column in the same row track a deadline: a row whose date has passed and whose box is empty is late. When you replace a table, the column types stay with the headers; write an option's exact name and one @[full name] for each person in person cells.",
  "To change a document, read it with read_artifact: every block starts with its id in brackets. Then call edit_document with the version you read as baseVersion and a list of operations. A small change is one replace of one block; use replace_all only when the person asks for a full rewrite. When the person selected part of a document, the message names the selected block ids; change only those unless the request says otherwise.",
].join("\n");

export const documentKind = defineEditableKind({
  spec: documentSpec,
  noun: "document",
  instructions: documentInstructions,
  createInput: Markdown.min(1).describe("The whole document in Markdown."),
  operation: DocumentOperation,
  create: async (markdown, context) => {
    const placed = await placeGeneratedImages(parseBlocks(markdown), context.imageFile);
    if (!placed.ok) throw new Error(placed.message);
    const mentioned = await resolveMentions(placed.blocks, context.findPerson);
    return { schemaVersion: 1 as const, blocks: mentioned.blocks };
  },
  apply: applyDocumentEdit,
  applyLive: applyDocumentEditLive,
  modelView: documentOutline,
  previewCreate: previewDocumentCreate,
  previewEdit: previewDocumentEdit,
});
