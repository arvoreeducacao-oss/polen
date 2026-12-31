import { z } from "zod";
import {
  isDocumentTable,
  documentOptionColors,
  maxColumnOptions,
  walkDocument,
  type DocumentBlock,
  type DocumentContent,
  type DocumentInline,
  type DocumentTable,
} from "./document.ts";
import { blockMarkdownLines, numberedOrdinals } from "./document-markdown.ts";
import { columnTypeOf, documentColumnTypes, tableWidth } from "./document-table.ts";
import { blockMeta, moveBlock, setBlock, SetBlockFields } from "./document-block-edit.ts";
import { documentColors } from "./document-colors.ts";
import { mergeCells, splitCell } from "./document-table-grid.ts";
import {
  ColumnOptionInput,
  ColumnRef,
  deleteColumn,
  deleteRows,
  insertColumn,
  insertRows,
  moveColumn,
  moveRows,
  renameColumn,
  setColumnWidth,
  setTableHeaders,
  columnsLine,
  resolveColumn,
  setCell,
  setColumn,
  settleTables,
  unknownOptionsNote,
} from "./document-table-edit.ts";
import { markdownToBlocks, pendingMentionId } from "./markdown-to-blocks.ts";

export type DocumentEditOutcome =
  { ok: true; content: DocumentContent; summary: string } | { ok: false; message: string };

const minLabelLength = 8;

export function blockLabels(blocks: DocumentBlock[]): Map<string, string> {
  const ids: string[] = [];
  walkDocument(blocks, (block) => ids.push(block.id));
  const distinct = new Set(ids).size;
  let length = minLabelLength;
  while (length < 64 && new Set(ids.map((id) => id.slice(0, length))).size < distinct) length += 4;
  return new Map(ids.map((id) => [id, id.slice(0, length)]));
}

export function documentOutline(content: DocumentContent): string {
  if (content.blocks.length === 0) return "The document is empty.";
  const labels = blockLabels(content.blocks);
  const lines: string[] = [];
  const visit = (blocks: DocumentBlock[], depth: number) => {
    const ordinals = numberedOrdinals(blocks);
    blocks.forEach((block, index) => {
      const indent = "  ".repeat(depth);
      const label = `[${labels.get(block.id) ?? block.id}]`;
      const [first = "", ...rest] = blockMarkdownLines(block, ordinals[index] ?? 1, {
        mentions: "link",
        styleTags: true,
      });
      lines.push(`${indent}${label} ${blockMeta(block)}${first}`.trimEnd());
      const pad = `${indent}${" ".repeat(label.length + 1)}`;
      for (const line of rest) lines.push(line ? `${pad}${line}` : "");
      const columns = isDocumentTable(block.content) ? columnsLine(block.content) : null;
      if (columns) lines.push(`${pad}${columns}`);
      if (block.children?.length) visit(block.children, depth + 1);
    });
  };
  visit(content.blocks, 0);
  return [
    "Each block starts with its id in brackets. The id is not part of the text. Nested blocks are indented under their parent. A block's color, background, alignment or toggle shows in braces after the id; change them with set_block. Underlined and colored text shows as <u>, <span data-color> and <mark data-color>, and Markdown you write can use them too.",
    "",
    ...lines,
  ].join("\n");
}

const BlockRef = z
  .string()
  .trim()
  .min(1)
  .max(66)
  .describe("The id of a block, as read_artifact shows it in brackets, such as 3f9c2a1b.");
const Markdown = z.string().max(500_000);

export const maxInsertedCells = 10_000;
export const maxInsertedChars = 500_000;

export const DocumentOperation = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("replace"),
      block: BlockRef,
      markdown: Markdown.min(1).describe("The new Markdown for this block. Blocks nested under it stay."),
    })
    .describe("Change the text of one block."),
  z
    .object({ type: z.literal("insert_after"), block: BlockRef, markdown: Markdown.min(1) })
    .describe("Add blocks right after a block, at the same level."),
  z
    .object({ type: z.literal("insert_before"), block: BlockRef, markdown: Markdown.min(1) })
    .describe("Add blocks right before a block, at the same level."),
  z.object({ type: z.literal("append"), markdown: Markdown.min(1) }).describe("Add blocks at the end of the document."),
  z.object({ type: z.literal("delete"), block: BlockRef }).describe("Remove a block and every block nested under it."),
  z
    .object({
      type: z.literal("set_column"),
      block: BlockRef.describe("The id of the table."),
      column: ColumnRef,
      columnType: z.enum(documentColumnTypes).optional(),
      options: z
        .array(ColumnOptionInput)
        .max(maxColumnOptions)
        .optional()
        .describe(
          `For an option column: every option, in order, as a name or as {name, color, renamedFrom}. Colors: ${documentOptionColors.join(", ")}. renamedFrom renames an option and keeps its cells. Cells holding an option left out become empty.`,
        ),
      name: z.string().trim().min(1).max(200).optional().describe("A new name for the column's header."),
      width: z
        .number()
        .int()
        .min(40)
        .max(2000)
        .nullable()
        .optional()
        .describe("The column's width in pixels; null lets it size itself."),
    })
    .describe(
      "Change a table column: its type (text, option, a fixed list shown as colored tags, person, one or more people per cell, date, checkbox, number, link, image, one image per cell such as a screenshot, or id, a number the table gives each row by itself, which never changes), its options, its name or its width.",
    ),
  z
    .object({
      type: z.literal("insert_column"),
      block: BlockRef.describe("The id of the table."),
      after: ColumnRef.or(z.literal(0))
        .optional()
        .describe("The column the new one goes after; 0 puts it first. Leave it out to add it at the end."),
      name: z.string().trim().max(200).describe("The new column's header."),
      columnType: z.enum(documentColumnTypes).optional(),
      options: z.array(ColumnOptionInput).max(maxColumnOptions).optional(),
    })
    .describe("Add a column to a table."),
  z
    .object({ type: z.literal("delete_column"), block: BlockRef.describe("The id of the table."), column: ColumnRef })
    .describe("Remove a column from a table, with its cells."),
  z
    .object({
      type: z.literal("move_column"),
      block: BlockRef.describe("The id of the table."),
      column: ColumnRef,
      after: ColumnRef.or(z.literal(0)).describe("The column it goes after; 0 puts it first."),
    })
    .describe("Move a table column, with its cells, type and width."),
  z
    .object({
      type: z.literal("move_rows"),
      block: BlockRef.describe("The id of the table."),
      rows: z
        .array(z.number().int().min(1).max(10_000))
        .min(1)
        .max(500)
        .describe("The rows to move, counting from 1 under the header row. They keep their order."),
      after: z
        .number()
        .int()
        .min(0)
        .max(10_000)
        .describe("The row they go after, counting from 1 under the header row; 0 puts them first."),
    })
    .describe("Move table rows. Their comments go with them."),
  z
    .object({
      type: z.literal("set_table"),
      block: BlockRef.describe("The id of the table."),
      headerRow: z.boolean().optional(),
      headerColumn: z.boolean().optional(),
    })
    .describe("Turn a table's header row or header column on or off."),
  z
    .object({
      type: z.literal("merge_cells"),
      block: BlockRef.describe("The id of the table."),
      row: z
        .number()
        .int()
        .min(0)
        .max(10_000)
        .describe("The top row, counting from 1 under the header row; 0 is the header row."),
      column: ColumnRef.describe("The left column: its header text, or its number counting from 1 on the left."),
      rows: z
        .number()
        .int()
        .min(1)
        .max(2000)
        .optional()
        .describe("How many rows the merged cell covers; 1 if left out."),
      columns: z
        .number()
        .int()
        .min(1)
        .max(100)
        .optional()
        .describe("How many columns the merged cell covers; 1 if left out."),
    })
    .describe("Merge a range of table cells into one. Their text joins in the first cell."),
  z
    .object({
      type: z.literal("split_cells"),
      block: BlockRef.describe("The id of the table."),
      row: z
        .number()
        .int()
        .min(0)
        .max(10_000)
        .describe("A row the merged cell covers, counting from 1 under the header row; 0 is the header row."),
      column: ColumnRef.describe("A column the merged cell covers."),
    })
    .describe("Split a merged table cell back into single cells. Its text stays in the first one."),
  z
    .object({ type: z.literal("set_block"), block: BlockRef, ...SetBlockFields })
    .describe(
      `Change a block without rewriting its text: its kind (a toggle list item folds the blocks under it), a heading's level or toggle, a checklist box, its colors (${documentColors.join(", ")}) or its alignment.`,
    ),
  z
    .object({
      type: z.literal("move"),
      block: BlockRef,
      after: BlockRef.optional(),
      before: BlockRef.optional(),
      into: BlockRef.optional().describe("Nest the block, as the last one under this block."),
    })
    .describe("Move a block, with the blocks under it, after or before another block, or under it."),
  z
    .object({
      type: z.literal("set_cell"),
      block: BlockRef.describe("The id of the table."),
      row: z.number().int().min(1).max(10_000).describe("The row, counting from 1 under the header row."),
      column: ColumnRef,
      value: z
        .string()
        .max(10_000)
        .describe(
          "Option column: the option's name. Person column: @[full name], one for each person, such as @[Ana Lima] @[Caio Lemos]. Date column: YYYY-MM-DD. Checkbox column: yes or no. Number column: a number. Link column: [title](https://...). Image column: ![caption](moss-file:file_...) with a file id the document already shows or you were given. Text column: Markdown. An empty string clears the cell.",
        ),
    })
    .describe("Change one cell of a table."),
  z
    .object({
      type: z.literal("insert_rows"),
      block: BlockRef.describe("The id of the table."),
      after: z
        .number()
        .int()
        .min(0)
        .max(10_000)
        .optional()
        .describe(
          "The row the new rows go after, counting from 1 under the header row; 0 puts them first. Leave it out to add them at the end.",
        ),
      rows: z
        .array(z.array(z.string().max(10_000)).max(100))
        .min(1)
        .max(500)
        .refine((rows) => rows.reduce((total, row) => total + row.length, 0) <= maxInsertedCells, {
          message: `At most ${maxInsertedCells} cells per insert_rows.`,
        })
        .refine(
          (rows) =>
            rows.reduce((total, row) => total + row.reduce((sum, cell) => sum + cell.length, 0), 0) <= maxInsertedChars,
          { message: `At most ${maxInsertedChars} characters per insert_rows.` },
        )
        .describe(
          "The new rows. Each lists its cells from the left, written the way set_cell takes them. Leave an ID column empty.",
        ),
    })
    .describe("Add rows to a table, keeping its column types."),
  z
    .object({
      type: z.literal("delete_rows"),
      block: BlockRef.describe("The id of the table."),
      rows: z
        .array(z.number().int().min(1).max(10_000))
        .min(1)
        .max(500)
        .describe("The rows to remove, counting from 1 under the header row."),
    })
    .describe("Remove rows from a table."),
  z
    .object({ type: z.literal("replace_all"), markdown: Markdown })
    .describe("Rewrite the whole document. Only when the person asks for a full rewrite."),
]);
export type DocumentOperation = z.infer<typeof DocumentOperation>;

type Located = { list: DocumentBlock[]; index: number; block: DocumentBlock };

export function locateBlock(
  blocks: DocumentBlock[],
  ref: string,
): { ok: true; found: Located } | { ok: false; message: string } {
  const wanted = ref.replace(/^\[/, "").replace(/\]$/, "");
  const prefixed: Located[] = [];
  const pending: DocumentBlock[][] = [blocks];
  for (let list = pending.pop(); list; list = pending.pop()) {
    for (const [index, block] of list.entries()) {
      if (block.id === wanted) return { ok: true, found: { list, index, block } };
      if (block.id.startsWith(wanted)) prefixed.push({ list, index, block });
      if (block.children?.length) pending.push(block.children);
    }
  }
  const [only, ...others] = prefixed;
  if (only && others.length === 0) return { ok: true, found: only };
  if (only) return { ok: false, message: `more than one block starts with ${wanted}; use more of its id.` };
  return { ok: false, message: `there is no block ${wanted}. Read the document again for the current ids.` };
}

export function parseBlocks(markdown: string): DocumentBlock[] {
  return markdownToBlocks(markdown);
}

function inlineOf(markdown: string): DocumentInline[] {
  const [first] = parseBlocks(markdown);
  return first && Array.isArray(first.content) ? first.content : [];
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function changeColumn(
  table: DocumentTable,
  index: number,
  change: {
    columnType?: (typeof documentColumnTypes)[number] | undefined;
    options?: ColumnOptionInput[] | undefined;
    name?: string | undefined;
    width?: number | null | undefined;
  },
): ReturnType<typeof setCell> {
  if (change.columnType === undefined && !change.options && change.name === undefined && change.width === undefined) {
    return { ok: false, message: "say what changes: columnType, options, name or width." };
  }
  let next = table;
  if (change.columnType !== undefined || change.options) {
    const type = change.columnType ?? columnTypeOf(table, index);
    const typed = setColumn(next, index, type, change.options);
    if (!typed.ok) return typed;
    next = typed.table;
  }
  if (change.name !== undefined) {
    const renamed = renameColumn(next, index, change.name, inlineOf);
    if (!renamed.ok) return renamed;
    next = renamed.table;
  }
  if (change.width !== undefined) {
    const sized = setColumnWidth(next, index, change.width);
    if (!sized.ok) return sized;
    next = sized.table;
  }
  return { ok: true, table: next };
}

export function applyDocumentOperations(
  content: DocumentContent,
  operations: DocumentOperation[],
): DocumentEditOutcome {
  let blocks = structuredClone(content.blocks);
  const counts = { changed: 0, added: 0, removed: 0, moved: 0, rowsAdded: 0, rowsRemoved: 0, rewritten: false };
  for (const [index, operation] of operations.entries()) {
    const step = `Operation ${index + 1}`;
    if (operation.type === "replace_all") {
      blocks = parseBlocks(operation.markdown);
      counts.rewritten = true;
      continue;
    }
    if (operation.type === "append") {
      const added = parseBlocks(operation.markdown);
      if (added.length === 0) return { ok: false, message: `${step}: the Markdown has no blocks.` };
      blocks.push(...added);
      counts.added += added.length;
      continue;
    }
    const located = locateBlock(blocks, operation.block);
    if (!located.ok) return { ok: false, message: `${step}: ${located.message}` };
    const { list, index: position, block } = located.found;
    if (operation.type === "set_block") {
      const { type: _type, block: _ref, ...input } = operation;
      const changed = setBlock(block, input);
      if (!changed.ok) return { ok: false, message: `${step}: ${changed.message}` };
      list.splice(position, 1, changed.block);
      counts.changed += 1;
      continue;
    }
    if (operation.type === "move") {
      const refs = [operation.after, operation.before, operation.into].filter((ref) => ref !== undefined);
      if (refs.length !== 1) return { ok: false, message: `${step}: give exactly one of after, before or into.` };
      const target = locateBlock(blocks, refs[0] ?? "");
      if (!target.ok) return { ok: false, message: `${step}: ${target.message}` };
      const id = target.found.block.id;
      const failed = moveBlock(blocks, block, {
        ...(operation.after ? { after: id } : {}),
        ...(operation.before ? { before: id } : {}),
        ...(operation.into ? { into: id } : {}),
      });
      if (failed) return { ok: false, message: `${step}: ${failed}` };
      counts.moved += 1;
      continue;
    }
    if (
      operation.type === "set_column" ||
      operation.type === "set_cell" ||
      operation.type === "insert_rows" ||
      operation.type === "delete_rows" ||
      operation.type === "insert_column" ||
      operation.type === "delete_column" ||
      operation.type === "move_column" ||
      operation.type === "move_rows" ||
      operation.type === "set_table" ||
      operation.type === "merge_cells" ||
      operation.type === "split_cells"
    ) {
      const table = isDocumentTable(block.content) ? block.content : null;
      if (!table) return { ok: false, message: `${step}: block ${operation.block} is not a table.` };
      let changed: ReturnType<typeof setCell>;
      if (operation.type === "merge_cells" || operation.type === "split_cells") {
        const column = resolveColumn(table, operation.column);
        if (!column.ok) return { ok: false, message: `${step}: ${column.message}` };
        const row = (table.headerRows ?? 0) + operation.row - 1;
        if (row < 0) return { ok: false, message: `${step}: the table has no header row; count rows from 1.` };
        changed =
          operation.type === "merge_cells"
            ? mergeCells(table, row, column.index, operation.rows ?? 1, operation.columns ?? 1)
            : splitCell(table, row, column.index);
      } else if (operation.type === "set_table") {
        changed = setTableHeaders(table, operation);
      } else if (operation.type === "move_rows") {
        changed = moveRows(table, operation.rows, operation.after);
      } else if (operation.type === "insert_column") {
        const after =
          operation.after === undefined || operation.after === 0 ? null : resolveColumn(table, operation.after);
        if (after && !after.ok) return { ok: false, message: `${step}: ${after.message}` };
        const at = operation.after === 0 ? 0 : after ? after.index + 1 : tableWidth(table);
        changed = insertColumn(table, at, operation.name, inlineOf);
        const columnType = operation.columnType ?? (operation.options ? "option" : undefined);
        if (changed.ok && columnType) changed = setColumn(changed.table, at, columnType, operation.options);
      } else if (operation.type === "move_column") {
        const column = resolveColumn(table, operation.column);
        if (!column.ok) return { ok: false, message: `${step}: ${column.message}` };
        const after = operation.after === 0 ? null : resolveColumn(table, operation.after);
        if (after && !after.ok) return { ok: false, message: `${step}: ${after.message}` };
        changed = moveColumn(table, column.index, after ? after.index + 1 : 0);
      } else if (operation.type === "delete_column") {
        const column = resolveColumn(table, operation.column);
        if (!column.ok) return { ok: false, message: `${step}: ${column.message}` };
        changed = deleteColumn(table, column.index);
      } else if (operation.type === "insert_rows") {
        changed = insertRows(table, operation.after, operation.rows, inlineOf);
        if (changed.ok) counts.rowsAdded += operation.rows.length;
      } else if (operation.type === "delete_rows") {
        changed = deleteRows(table, operation.rows);
        if (changed.ok) counts.rowsRemoved += new Set(operation.rows).size;
      } else {
        const column = resolveColumn(table, operation.column);
        if (!column.ok) return { ok: false, message: `${step}: ${column.message}` };
        changed =
          operation.type === "set_column"
            ? changeColumn(table, column.index, operation)
            : setCell(table, operation.row, column.index, operation.value, inlineOf);
      }
      if (!changed.ok) return { ok: false, message: `${step}: ${changed.message}` };
      list.splice(position, 1, { ...block, content: changed.table });
      counts.changed += 1;
      continue;
    }
    if (operation.type === "delete") {
      list.splice(position, 1);
      counts.removed += 1;
      continue;
    }
    const added = parseBlocks(operation.markdown);
    const [first] = added;
    if (!first) {
      return { ok: false, message: `${step}: the Markdown has no blocks. Use delete to remove a block.` };
    }
    if (operation.type === "insert_after" || operation.type === "insert_before") {
      list.splice(operation.type === "insert_after" ? position + 1 : position, 0, ...added);
      counts.added += added.length;
      continue;
    }
    if (added.length === 1 && block.type === "toggleListItem" && first.type === "bulletListItem") {
      first.type = "toggleListItem";
    }
    if (added.length === 1 && first.type === block.type) {
      first.id = block.id;
      first.props = { ...block.props, ...first.props };
    }
    first.children = [...(first.children ?? []), ...(block.children ?? [])];
    list.splice(position, 1, ...added);
    counts.changed += 1;
    counts.added += added.length - 1;
  }
  const settled = settleTables(content.blocks, blocks);
  blocks = settled.blocks;
  const summary = counts.rewritten
    ? "Rewrote the document."
    : [
        counts.changed ? `changed ${plural(counts.changed, "block")}` : "",
        counts.added ? `added ${plural(counts.added, "block")}` : "",
        counts.removed ? `removed ${plural(counts.removed, "block")}` : "",
        counts.moved ? `moved ${plural(counts.moved, "block")}` : "",
        counts.rowsAdded ? `added ${plural(counts.rowsAdded, "table row")}` : "",
        counts.rowsRemoved ? `removed ${plural(counts.rowsRemoved, "table row")}` : "",
      ]
        .filter(Boolean)
        .join(", ");
  return {
    ok: true,
    content: { ...content, blocks },
    summary:
      `${summary ? `${summary.charAt(0).toUpperCase()}${summary.slice(1)}.` : ""}${unknownOptionsNote(settled.unknown)}`.trim(),
  };
}

export type PersonFinder = (name: string) => Promise<{ personId: string; name: string } | null>;

type InlineMap = (content: DocumentInline[]) => Promise<DocumentInline[]>;

async function mapBlockInline(blocks: DocumentBlock[], map: InlineMap): Promise<DocumentBlock[]> {
  const mapped: DocumentBlock[] = [];
  for (const block of blocks) {
    const content = block.content;
    let next: DocumentBlock = block;
    if (Array.isArray(content)) next = { ...block, content: await map(content) };
    else if (content?.type === "tableContent") {
      const rows = [];
      for (const row of content.rows) {
        const cells = [];
        for (const cell of row.cells) {
          cells.push(Array.isArray(cell) ? await map(cell) : { ...cell, content: await map(cell.content) });
        }
        rows.push({ ...row, cells });
      }
      next = { ...block, content: { ...content, rows } };
    }
    if (next.children?.length) next = { ...next, children: await mapBlockInline(next.children, map) };
    mapped.push(next);
  }
  return mapped;
}

export function unresolvedText(name: string): DocumentInline {
  return { type: "text", text: `@[${name}]`, styles: {} };
}

export function joinTexts(content: DocumentInline[]): DocumentInline[] {
  const joined: DocumentInline[] = [];
  for (const inline of content) {
    const last = joined.at(-1);
    if (
      inline.type === "text" &&
      last?.type === "text" &&
      JSON.stringify(last.styles ?? {}) === JSON.stringify(inline.styles ?? {})
    ) {
      joined[joined.length - 1] = { ...last, text: last.text + inline.text };
      continue;
    }
    joined.push(inline);
  }
  return joined;
}

export async function resolveMentions(
  blocks: DocumentBlock[],
  findPerson: PersonFinder | undefined,
): Promise<{ blocks: DocumentBlock[]; missing: string[] }> {
  const missing = new Set<string>();
  const found = new Map<string, { personId: string; name: string } | null>();
  const resolved = await mapBlockInline(blocks, async (content) => {
    const out: DocumentInline[] = [];
    for (const inline of content) {
      if (inline.type !== "mention" || inline.props.personId !== pendingMentionId) {
        out.push(inline);
        continue;
      }
      const name = inline.props.name;
      const key = name.toLowerCase();
      if (!found.has(key)) found.set(key, findPerson ? await findPerson(name) : null);
      const person = found.get(key);
      if (person) out.push({ type: "mention", props: { personId: person.personId, name: person.name } });
      else {
        missing.add(name);
        out.push(unresolvedText(name));
      }
    }
    return joinTexts(out);
  });
  return { blocks: resolved, missing: [...missing] };
}

const writtenMention = /@\[([^\]\n]{1,200})\]/g;

function namesWritten(operations: readonly DocumentOperation[]): Set<string> {
  const names = new Set<string>();
  const visit = (value: unknown): void => {
    if (typeof value === "string") {
      for (const match of value.matchAll(writtenMention)) names.add((match[1] ?? "").trim().toLowerCase());
      for (const part of [value, ...value.split(/[|\n]/)]) {
        const whole = part.trim().replace(/^@/, "").trim().toLowerCase();
        if (whole) names.add(whole);
      }
    } else if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === "object") Object.values(value).forEach(visit);
  };
  for (const operation of operations) {
    if ("markdown" in operation) visit(operation.markdown);
    if ("value" in operation) visit(operation.value);
    if ("rows" in operation && operation.type === "insert_rows") visit(operation.rows);
  }
  return names;
}

export async function resolveWrittenMentions(
  blocks: DocumentBlock[],
  findPerson: PersonFinder | undefined,
  operations: readonly DocumentOperation[],
): Promise<{ blocks: DocumentBlock[]; missing: string[] }> {
  const names = namesWritten(operations);
  const written = (name: string) => names.has(name.trim().toLowerCase());
  const resolved = await resolveMentions(
    blocks,
    findPerson && (async (name) => (written(name) ? findPerson(name) : null)),
  );
  return { blocks: resolved.blocks, missing: resolved.missing.filter(written) };
}

export function missingNote(missing: string[]): string {
  if (missing.length === 0) return "";
  return ` Nobody in the company matches ${missing.map((name) => `"${name}"`).join(", ")}, so the text stayed as written. Mention a person with @[their full name] or keep a mention you read as [@Name](person:id).`;
}
