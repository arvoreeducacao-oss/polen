import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import * as Y from "yjs";
import { z } from "zod";
import {
  maxDriveCellShifts,
  DeckOp,
  DeckOperation,
  editableImageMimes,
  maxDriveArtifactFiles,
  maxEditableImageBytes,
  DocumentContent,
  DriveId,
  documentMentionIds,
  DriveManifest,
  editableKindSpec,
  parseEditableContent,
  serializeEditableContent,
  type DriveItem,
} from "@polen/shared";
import { BoardOp, boardKindSpec, isStoredBoardFile } from "@polen/shared/board";
import { DocumentOperation } from "@polen/shared/document-edit";
import { documentContentOfRoom } from "@polen/shared/document-room";
import { readLiveRoom } from "@polen/shared/live-room";
import { SpreadsheetOp, Workbook, workbookCellShifts } from "@polen/shared/spreadsheet";
import { createHash, randomBytes } from "node:crypto";
import type { Sql } from "@polen/service";
import { readPolicy } from "./admin.ts";
import {
  AgentEdit,
  agentEditOutline,
  applyAgentEdit,
  imageFilesOf,
  isAgentEditKind,
  maxAgentEditOperations,
  type AgentEditKind,
} from "./agent-edit.ts";
import { AgentEditFailure } from "./agent-room-save.ts";
import type { DriveCaller } from "./auth.ts";
import type { BlobStore } from "./blob-store.ts";
import type { DesignWriteHelpers } from "./design-mcp.ts";
import { uploadBlob } from "./blobs.ts";
import { addRoomFiles, roomFilesOf } from "./document-room-files.ts";
import { DriveFailure, addVersion, getItem } from "./items.ts";
import { shiftCellComments } from "./comments.ts";
import { notifyDocumentMentions } from "./document-mentions.ts";
import { silentNotifier, type DriveNotifier } from "./notify.ts";
import { directoryPersonFinder } from "./person-finder.ts";
import { audienceOf } from "./readers.ts";
import { approvalField } from "./screens-mcp.ts";

export type EditMcpDeps = { sql: Sql; blobs: BlobStore; notifier?: DriveNotifier };

type ArtifactManifest = Extract<DriveManifest, { kind: "artifact" }>;

type EditableNow = { item: DriveItem; kind: AgentEditKind; content: unknown; manifest: ArtifactManifest };

const ManifestRow = z.object({ manifest: z.unknown() });
const RoomRow = z.object({ state: z.instanceof(Uint8Array) });

const readOnly = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const writeTool = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };

const editKindNouns: Record<AgentEditKind, string> = {
  document: "document",
  spreadsheet: "spreadsheet",
  presentation: "editable presentation",
  deck: "HTML presentation",
  board: "board",
};

function roomContent(kind: AgentEditKind, state: Uint8Array): unknown {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, state);
    if (kind === "document") return documentContentOfRoom(doc);
    const live = readLiveRoom(doc);
    return live?.kind === kind ? live.content : null;
  } finally {
    doc.destroy();
  }
}

async function readArtifact(
  deps: EditMcpDeps,
  caller: DriveCaller,
  itemId: string,
): Promise<{ item: DriveItem; manifest: ArtifactManifest }> {
  if (!(await readPolicy(deps.sql)).aiReadsDrive) throw new DriveFailure("ai_reading_off", 403);
  const item = await getItem(deps.sql, caller, itemId);
  if (item.kind !== "artifact" || item.currentVersion < 1) throw new DriveFailure("invalid", 400);
  const stored = await deps.sql.query("SELECT manifest FROM versions WHERE item_id = $1 AND number = $2", [
    item.id,
    item.currentVersion,
  ]);
  const manifest = DriveManifest.safeParse(stored.rows[0] ? ManifestRow.parse(stored.rows[0]).manifest : null);
  if (!manifest.success || manifest.data.kind !== "artifact") throw new DriveFailure("invalid", 400);
  return { item, manifest: manifest.data };
}

const notEditable =
  "This item is not a document, spreadsheet, presentation or board. Save a new version with drive_save_version instead.";

export async function readEditable(deps: EditMcpDeps, caller: DriveCaller, itemId: string): Promise<EditableNow> {
  const { item, manifest } = await readArtifact(deps, caller, itemId);
  const kind = manifest.artifactKind;
  if (!isAgentEditKind(kind)) {
    throw new AgentEditFailure(
      kind === "design"
        ? "This is a design: read it with drive_design_read and change it with drive_design_edit."
        : notEditable,
    );
  }
  const room = await deps.sql.query("SELECT state FROM document_rooms WHERE item_id = $1 AND base_version = $2", [
    item.id,
    item.currentVersion,
  ]);
  const live = room.rows[0] ? roomContent(kind, RoomRow.parse(room.rows[0]).state) : null;
  if (live) return { item, kind, content: live, manifest };
  const spec = editableKindSpec(kind);
  const blob = await deps.blobs.get(manifest.content.sha256);
  if (!spec || !blob) throw new DriveFailure("invalid", 400);
  const parsed = parseEditableContent(spec, await new Response(blob.body).text());
  if (!parsed.ok) throw new DriveFailure("invalid", 400);
  return { item, kind, content: parsed.content, manifest };
}

function mentionIdsOf(content: unknown): string[] {
  const parsed = DocumentContent.safeParse(content);
  return parsed.success ? documentMentionIds(parsed.data) : [];
}

function newMentions(before: unknown, after: unknown): string[] {
  const known = new Set(mentionIdsOf(before));
  return mentionIdsOf(after).filter((personId) => !known.has(personId));
}

function storedBoardImageTypes(content: unknown): [string, string][] {
  const parsed = boardKindSpec.content.safeParse(content);
  if (!parsed.success) return [];
  return Object.values(parsed.data.files).flatMap((file) =>
    isStoredBoardFile(file) ? [[file.fileId, file.mimeType] as [string, string]] : [],
  );
}

async function requireKnownImages(sql: Sql, now: EditableNow, edit: AgentEdit): Promise<AgentEdit> {
  const wanted = imageFilesOf(edit);
  if (wanted.length === 0) return edit;
  const spec = editableKindSpec(now.kind);
  const types = new Map<string, string>([
    ...(now.kind === "board" ? storedBoardImageTypes(now.content) : []),
    ...(now.manifest.files ?? []).map((file): [string, string] => [file.id, file.blob.mediaType]),
    ...(await roomFilesOf(sql, now.item.id, wanted)).map((file): [string, string] => [file.id, file.blob.mediaType]),
  ]);
  const known = new Set([...types.keys(), ...(spec?.files?.ids(now.content as never) ?? [])]);
  const unknown = wanted.filter((id) => !known.has(id));
  if (unknown.length > 0) {
    throw new AgentEditFailure(
      `This file has no image ${unknown.join(", ")}. Store the image in it with drive_add_image and use the fileId it gives.`,
    );
  }
  if (edit.kind !== "board") return edit;
  const images: Record<string, string> = {};
  for (const id of wanted) {
    const mediaType = types.get(id);
    if (mediaType) images[id] = mediaType;
  }
  return { ...edit, images };
}

function operationsPreview(operations: readonly Record<string, unknown>[]): string {
  return operations
    .map((operation) => String(operation.type ?? operation.op ?? ""))
    .join("; ")
    .slice(0, 400);
}

export function registerEditReadTools(
  server: McpServer,
  deps: EditMcpDeps,
  caller: DriveCaller,
  helpers: { run: (work: () => Promise<unknown>) => Promise<CallToolResult>; itemLine: (item: DriveItem) => unknown },
): void {
  server.registerTool(
    "drive_outline",
    {
      title: "Read a file to edit it",
      description:
        "Reads a document, spreadsheet, presentation or board as the edit tools see it: every block, slide, element or cell with the id or address the edit tools take. It reads the file as it is now, with what people are typing in it. For a spreadsheet, pass sheet or range to read part of a large one.",
      inputSchema: {
        itemId: DriveId,
        sheet: z.string().trim().min(1).max(200).optional().describe("Spreadsheet only: one sheet by name."),
        range: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .optional()
          .describe("Spreadsheet only: an A1 range such as B3:E8, optionally with its sheet, such as 'Q3'!A1:D20."),
      },
      annotations: readOnly,
    },
    async ({ itemId, sheet, range }) =>
      helpers.run(async () => {
        const now = await readEditable(deps, caller, itemId);
        const outline = agentEditOutline(now.kind, now.content, {
          ...(sheet ? { sheet } : {}),
          ...(range ? { range } : {}),
        });
        if (!outline.ok) throw new AgentEditFailure(outline.message);
        return {
          item: helpers.itemLine(now.item),
          kind: now.kind,
          outline: outline.text,
        };
      }),
  );
}

const editTools = {
  document: {
    name: "drive_document_edit",
    title: "Edit a document",
    operation: DocumentOperation,
    advice:
      "Name blocks by the id drive_outline shows in brackets. replace changes one block, insert_after and insert_before add blocks next to one, append adds at the end, delete removes one. Write blocks in Markdown; a table is a Markdown table. set_block changes a block's kind (such as a toggle), heading level, checkbox, colors or alignment without rewriting it, and move puts a block after, before or into another one. Underlined and colored text is written as <u>, <span data-color> and <mark data-color>. set_cell changes one cell of a table; insert_rows, delete_rows and move_rows add, remove and reorder rows; insert_column, delete_column and move_column do the same for columns; set_column sets a column's type, options and their colors, name and width; set_table turns the header row or column on or off; merge_cells merges a range of cells into one and split_cells splits it back. Mention a person with @[full name], in text or in a person column; the Drive finds them in the company and lets them know. Keep a mention you read as [@Name](person:id) as it is.",
  },
  spreadsheet: {
    name: "drive_spreadsheet_edit",
    title: "Edit a spreadsheet",
    operation: SpreadsheetOp,
    advice:
      "Name cells and ranges in A1 notation, with the sheet when the spreadsheet has more than one. Write formulas the way English Excel does, starting with =. Do what a person does in the editor with the operation for it: insert_rows, delete_rows, insert_columns and delete_columns move formulas, merged cells, frozen panes and sizes along like the editor; copy_range pastes with relative references moved, or only values or formats; move_range moves cells and repoints the formulas that use them; set_borders draws lines around or inside a range; resize_rows, hide_rows, show_rows, hide_columns and show_columns size and hide lines; duplicate_sheet and move_sheet copy and reorder sheets. The result says where rows and columns went and which formulas lost a reference. The Drive does not calculate formulas: their results show once the spreadsheet opens.",
  },
  presentation: {
    name: "drive_presentation_edit",
    title: "Edit a presentation",
    operation: DeckOp,
    advice:
      "Name slides by their position as drive_outline lists them, starting at 1, and pieces and elements by the names and ids it shows. Everything a person does in the editor has an operation: duplicate_slide and duplicate_element copy, align, distribute and same_size line things up, insert_row, delete_row, insert_column and delete_column change a table without resending it, and update_slide with slide.background colors a slide. The summary lists the ids of new elements. Images can only be kept or moved, not added from here.",
  },
  deck: {
    name: "drive_deck_edit",
    title: "Edit an HTML presentation",
    operation: DeckOperation,
    advice:
      "Name slides by their position as drive_outline lists them, starting at 1. Use replace_in_slide for a small change. Images made in a chat cannot be added from here.",
  },
  board: {
    name: "drive_board_edit",
    title: "Edit a board",
    operation: BoardOp,
    advice:
      "Name elements by the id drive_outline shows; it lists them from back to front. add draws elements, pen strokes (drawing), images stored with drive_add_image (image with fileId, width and height) or Mermaid. update sets text, colors, fill, outline, line width and style, sloppiness, edges, opacity, rotation, font, alignment, arrowheads, link, lock, frame, size and place. order, duplicate, align, distribute and flip work like the editor's commands on the elements you name, and canvas sets the background color and the grid.",
  },
} as const;

export function registerEditWriteTools(
  server: McpServer,
  deps: EditMcpDeps,
  caller: DriveCaller,
  helpers: Pick<DesignWriteHelpers, "gated" | "gate" | "storeText" | "saveIntoRoom" | "madeBy" | "itemLine">,
): void {
  const { gated, gate, storeText, saveIntoRoom, madeBy, itemLine } = helpers;
  registerAddImage(server, deps, caller, { gated, gate, madeBy, itemLine });
  for (const kind of Object.keys(editTools) as AgentEditKind[]) {
    const tool = editTools[kind];
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: `Changes a ${editKindNouns[kind]} with up to ${maxAgentEditOperations} operations, applied in order, on the file as it is now. Read it first with drive_outline. ${tool.advice} While people have the file open, the change reaches them live and keeps what they are typing elsewhere in it. The company may ask the person to approve it first.`,
        inputSchema: {
          itemId: DriveId,
          operations: z.array(tool.operation).min(1).max(maxAgentEditOperations),
          approvalId: approvalField,
        },
        annotations: writeTool,
      },
      async (args) =>
        gated(async () => {
          const parsed = AgentEdit.safeParse({ kind, operations: args.operations });
          if (!parsed.success) throw new AgentEditFailure("Send at least one operation.");
          const now = await readEditable(deps, caller, args.itemId);
          if (!now.item.access.owner && now.item.access.role !== "editor") throw new DriveFailure("forbidden", 403);
          if (now.kind !== kind) {
            throw new AgentEditFailure(
              `This item is a ${editKindNouns[now.kind]}: use ${editTools[now.kind].name} instead.`,
            );
          }
          const edit = await requireKnownImages(deps.sql, now, parsed.data);
          const applied = await applyAgentEdit(edit, now.content, directoryPersonFinder(deps.sql));
          if (!applied.ok) throw new AgentEditFailure(applied.message);
          const room = {
            baseVersion: now.item.currentVersion,
            edit,
            ...(madeBy ? { model: madeBy.model } : {}),
          };
          await saveIntoRoom(now.item.id, { ...room, dryRun: true });
          await gate("save_version", args, async () => ({
            title: now.item.title,
            folder: null,
            audience: await audienceOf(deps.sql, now.item.id),
            bytes: null,
            preview: operationsPreview(args.operations as Record<string, unknown>[]),
          }));
          const moveCellComments = async () => {
            if (kind !== "spreadsheet") return;
            const workbook = Workbook.safeParse(now.content);
            const shifts = workbook.success ? workbookCellShifts(workbook.data, args.operations) : [];
            for (let start = 0; start < shifts.length; start += maxDriveCellShifts) {
              await shiftCellComments(deps.sql, caller, now.item.id, shifts.slice(start, start + maxDriveCellShifts));
            }
          };
          if (await saveIntoRoom(now.item.id, room)) {
            await moveCellComments();
            return { item: itemLine(await getItem(deps.sql, caller, now.item.id)), summary: applied.summary };
          }
          const spec = editableKindSpec(kind);
          const checked = spec?.content.safeParse(applied.content);
          if (!checked?.success) throw new DriveFailure("invalid", 400);
          const blob = await storeText(
            serializeEditableContent(checked.data),
            now.manifest.content.name,
            now.manifest.content.mediaType,
          );
          const manifest = { ...now.manifest, content: blob };
          const saved = await addVersion(deps.sql, caller, now.item.id, {
            baseVersion: now.item.currentVersion,
            manifest,
            ...(madeBy ? { madeBy } : {}),
          });
          await moveCellComments();
          await notifyDocumentMentions(deps.sql, deps.notifier ?? silentNotifier, caller, {
            itemId: saved.id,
            version: saved.currentVersion,
            manifest,
            mentions: newMentions(now.content, checked.data),
          });
          return { item: itemLine(saved), summary: applied.summary };
        }),
    );
  }
}

const imagePlacement: Record<AgentEditKind | "design", string> = {
  document:
    "In drive_document_edit, write ![caption](moss-file:FILE) as its own block, or as the value of an image column cell.",
  spreadsheet: "A spreadsheet does not show images.",
  presentation: "In drive_presentation_edit, give add_element or update_slide an image with fileId FILE.",
  deck: 'In drive_deck_edit, use <img src="moss-file:FILE" alt="…"> in a slide\'s HTML.',
  design:
    'In drive_design_edit, use <img src="moss-file:FILE" alt="…"> in a frame\'s html or url(moss-file:FILE) in the design css. Every frame can use the same image.',
  board:
    'In drive_board_edit, use add with an element { "type": "image", "fileId": "FILE", "width": ..., "height": ... }.',
};

const fileIdAlphabet = "0123456789abcdefghijklmnopqrstuvwxyz";

export function newFileId(): string {
  return `file_${Array.from(randomBytes(16), (byte) => fileIdAlphabet[byte % 36]).join("")}`;
}

const imageSignatures: Record<(typeof editableImageMimes)[number], (bytes: Uint8Array) => boolean> = {
  "image/png": (bytes) => bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47,
  "image/jpeg": (bytes) => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff,
  "image/gif": (bytes) => bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46,
  "image/webp": (bytes) =>
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57,
};

function registerAddImage(
  server: McpServer,
  deps: EditMcpDeps,
  caller: DriveCaller,
  helpers: Pick<DesignWriteHelpers, "gated" | "gate" | "madeBy" | "itemLine">,
): void {
  const { gated, gate, madeBy, itemLine } = helpers;
  server.registerTool(
    "drive_add_image",
    {
      title: "Add an image to a file",
      description: `Stores an image in a document, presentation, HTML presentation, design or board so the edit tools can place it, and answers with its fileId. Send the image as base64, up to ${Math.floor(maxEditableImageBytes / 1024 / 1024)} MB. The image is only stored: place it with the edit tool for the file's kind. The company may ask the person to approve it first.`,
      inputSchema: {
        itemId: DriveId,
        name: z.string().trim().min(1).max(200).describe("The image's file name, such as chart.png."),
        mediaType: z.enum(editableImageMimes),
        data: z
          .string()
          .min(8)
          .max(Math.ceil((maxEditableImageBytes * 4) / 3) + 8)
          .describe("The image's bytes in base64."),
        approvalId: approvalField,
      },
      annotations: writeTool,
    },
    async (args) =>
      gated(async () => {
        const now = await readArtifact(deps, caller, args.itemId);
        const kind = now.manifest.artifactKind;
        if (kind !== "design" && !isAgentEditKind(kind)) throw new AgentEditFailure(notEditable);
        if (!now.item.access.owner && now.item.access.role !== "editor") throw new DriveFailure("forbidden", 403);
        if (kind === "spreadsheet") throw new AgentEditFailure(imagePlacement.spreadsheet);
        const bytes = new Uint8Array(Buffer.from(args.data, "base64"));
        if (bytes.byteLength === 0 || bytes.byteLength > maxEditableImageBytes) {
          throw new AgentEditFailure("The image is empty or too large.");
        }
        if (!imageSignatures[args.mediaType](bytes)) {
          throw new AgentEditFailure(`The data is not a ${args.mediaType} image.`);
        }
        await gate("save_version", args, async () => ({
          title: now.item.title,
          folder: null,
          audience: await audienceOf(deps.sql, now.item.id),
          bytes: bytes.byteLength,
          preview: `Image ${args.name}`,
        }));
        const sha256 = createHash("sha256").update(bytes).digest("hex");
        await uploadBlob(deps.sql, deps.blobs, caller, sha256, bytes);
        const file = {
          id: newFileId(),
          blob: { sha256, size: bytes.byteLength, mediaType: args.mediaType, name: args.name },
        };
        const room = await deps.sql.query("SELECT 1 FROM document_rooms WHERE item_id = $1 AND base_version = $2", [
          now.item.id,
          now.item.currentVersion,
        ]);
        let item = now.item;
        if (room.rows.length > 0) {
          await addRoomFiles(deps.sql, caller, now.item.id, [file]);
        } else {
          if ((now.manifest.files ?? []).length >= maxDriveArtifactFiles) {
            throw new AgentEditFailure(`A file holds at most ${maxDriveArtifactFiles} images.`);
          }
          item = await addVersion(deps.sql, caller, now.item.id, {
            baseVersion: now.item.currentVersion,
            manifest: { ...now.manifest, files: [...(now.manifest.files ?? []), file] },
            ...(madeBy ? { madeBy } : {}),
          });
        }
        return {
          item: itemLine(item),
          fileId: file.id,
          place: imagePlacement[kind].replaceAll("FILE", file.id),
        };
      }),
  );
}
