import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { Sql } from "@polen/service";
import { createHash } from "node:crypto";
import { BoardScene } from "@polen/shared/board";
import { Workbook } from "@polen/shared/spreadsheet";
import {
  Deck,
  DocumentContent,
  HtmlDeck,
  DriveAlias,
  DriveBlobRef as DriveBlobRefSchema,
  DriveFrameAnchor,
  DriveId,
  DriveItemKind,
  DriveManifest,
  DrivePageLink,
  DrivePageTab,
  DriveStatusLabel,
  DriveTitle,
  ImportPageBody,
  ImportPageEntry,
  PublishPageBody,
  SetStatusBody,
  DriveAnswerView,
  maxDriveAnswerFind,
  maxDriveAnswerResults,
  maxDriveCommentCategoryLength,
  maxDriveCommentChars,
  maxDriveFilmSeconds,
  maxDriveImportEntries,
  maxDrivePageHtmlChars,
  maxDrivePageMarkdownChars,
  maxDrivePassageQuoteChars,
  maxBytesForArtifactKind,
  parseEditableContent,
  statusOfLabel,
  videoMarkArea,
  videoMomentTarget,
  videoSpec,
  type DriveAppWriteAudience,
  type DriveAppWriteHistory,
  type DriveAnswerRead,
  type DriveAppWriteSummary,
  type DriveBlobRef,
  type DriveFilmAnchor,
  type DriveItem,
  type DrivePagePublished,
  type DriveVideoAnchor,
} from "@polen/shared";
import { brand } from "@polen/shared/brand";
import { markdownToBlocks, settleTables } from "@polen/shared/document-edit";
import { readPolicy } from "./admin.ts";
import {
  asRoomReadsIt,
  isRoomArtifactKind,
  saveThroughLiveRoom,
  versionTextOf,
  type AgentRoomInput,
  type AgentRoomSave,
} from "./agent-room-save.ts";
import { passWriteGate } from "./app-writes.ts";
import { uploadBlob } from "./blobs.ts";
import { answerImage, answerRead, answerSearch } from "./answers.ts";
import type { DriveCaller } from "./auth.ts";
import type { BlobStore, StoredBlob } from "./blob-store.ts";
import { addComment, deleteComment, editComment, isFilmItem, listComments, resolveComment } from "./comments.ts";
import {
  boardCommentAnchor,
  spreadsheetCellAnchor,
  commentMentions,
  documentBlockAnchor,
  documentRowAnchor,
  presentationSlideAnchor,
  videoMomentAnchor,
} from "./comment-mcp.ts";
import { directoryPersonFinder } from "./person-finder.ts";
import {
  DriveFailure,
  addVersion,
  createFolder,
  getItem,
  listChildren,
  moveIntoDrive,
  renameItem,
  screensReadOnly,
} from "./items.ts";
import { silentNotifier, type DriveNotifier } from "./notify.ts";
import type { RoomAgentClient } from "./room-agent.ts";
import { importPage, openAlias } from "./imports.ts";
import { carryBlockIds, documentJsonFromMarkdown } from "./meeting-content.ts";
import { documentChangedRefusal, pageDocument } from "./page-document.ts";
import { lockPageAddress, publishPage } from "./pages.ts";
import { audienceOf, onlyTheCaller } from "./readers.ts";
import { setStatus } from "./statuses.ts";
import {
  approvalField,
  registerScreensReadTools,
  registerScreensWriteTools,
  screensReadOnlyText,
} from "./screens-mcp.ts";
import { registerDesignReadTools, registerDesignWriteTools } from "./design-mcp.ts";
import { readEditable, registerEditReadTools, registerEditWriteTools } from "./edit-mcp.ts";
import type { ScreenShots } from "./screen-shots.ts";
import { sharedWithMe } from "./sharing.ts";
import { listTeamFolders } from "./team-folders.ts";
import { registerUploadTool } from "./upload-mcp.ts";
import type { UploadTickets } from "./upload-tickets.ts";

export type DriveMcpDeps = {
  sql: Sql;
  blobs: BlobStore;
  publicUrl: string;
  uploadTickets?: UploadTickets;
  notifier?: DriveNotifier;
  shots?: ScreenShots;
  rooms?: RoomAgentClient;
};

export const maxDriveMcpContentChars = 900_000;

const contentFormats = {
  markdown: { mediaType: "text/markdown", extension: "md", artifactKind: "markdown" },
  html: { mediaType: "text/html", extension: "html", artifactKind: "html" },
  text: { mediaType: "text/plain", extension: "txt", artifactKind: null },
  csv: { mediaType: "text/csv", extension: "csv", artifactKind: null },
  json: { mediaType: "application/json", extension: "json", artifactKind: null },
  document: { mediaType: "application/json", extension: "json", artifactKind: "document" },
} as const;
type ContentFormat = keyof typeof contentFormats;
const ContentFormat = z.enum(["markdown", "html", "text", "csv", "json", "document"]);

const VersionManifest = z.object({ manifest: z.unknown() });

const instructions = `This is the company Drive of ${brand.name}. Every call acts as the person who signed in, with exactly what they can open. Use drive_search to find chats, artifacts, projects and files, drive_list to walk folders, and drive_read to read one. To change a document, spreadsheet, presentation or board, read it with drive_outline and edit it with the edit tool of its kind, a few operations at a time, instead of saving the whole file again. Read an item before relying on it, and give the person its link.`;

function itemLink(publicUrl: string, id: string): string {
  return `${publicUrl}/drive/i/${id}`;
}

function itemLine(publicUrl: string, item: DriveItem) {
  return {
    id: item.id,
    kind: item.kind,
    title: item.title,
    owner: item.ownerName,
    role: item.access.owner ? "owner" : item.access.role,
    version: item.currentVersion,
    updatedAt: item.updatedAt,
    link: itemLink(publicUrl, item.id),
    ...(item.status ? { status: item.status, statusLabel: item.statusLabel } : {}),
  };
}

const afterMentionName = /[\s.,;:!?)\]}"'\u2019]/;

function mentionedAt(body: string, name: string): boolean {
  const written = `@${name}`;
  for (let at = body.indexOf(written); at >= 0; at = body.indexOf(written, at + 1)) {
    const next = body[at + written.length];
    if (next === undefined || afterMentionName.test(next)) return true;
  }
  return false;
}

function mentionsIn(body: string | null, mentions: readonly { name: string }[] | undefined): { mentions?: string[] } {
  const named = (mentions ?? [])
    .filter((person) => body !== null && mentionedAt(body, person.name))
    .map((person) => person.name);
  return named.length > 0 ? { mentions: named } : {};
}

function answer(value: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value, null, 2) }], structuredContent: { result: value } };
}

function failure(error: unknown): CallToolResult {
  const code = error instanceof DriveFailure ? error.code : "unavailable";
  const explained = error instanceof DriveFailure && error.message !== error.code ? error.message : null;
  const text =
    explained ??
    (code === "not_found"
      ? "Not found, or you cannot open it."
      : code === "forbidden"
        ? "You cannot do this on that item."
        : code === "ai_reading_off"
          ? "The company turned off AI reading of the Drive."
          : code === "version_conflict"
            ? "Someone saved a newer version first. Read the item again and save on top of its current version."
            : code === "page_exists"
              ? "A page with that title already exists in the folder, so nothing was imported."
              : code === "read_only"
                ? screensReadOnlyText
                : `The Drive refused: ${code}.`);
  return { content: [{ type: "text", text }], isError: true };
}

async function run(work: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    return answer(await work());
  } catch (error) {
    return failure(error);
  }
}

async function withImage(
  result: CallToolResult,
  load: () => Promise<{ mediaType: string; blob: StoredBlob }>,
): Promise<CallToolResult> {
  try {
    const image = await load();
    const bytes = Buffer.from(await new Response(image.blob.body).arrayBuffer());
    return {
      ...result,
      content: [...result.content, { type: "image", data: bytes.toString("base64"), mimeType: image.mediaType }],
    };
  } catch (error) {
    const reason =
      error instanceof DriveFailure && error.code === "value_too_large" ? "too large to show" : "not available";
    return { ...result, content: [...result.content, { type: "text", text: `[The image itself is ${reason}.]` }] };
  }
}

class GateRefusal extends Error {}

function refused(reason: string): CallToolResult {
  return { content: [{ type: "text", text: reason }], isError: true };
}

function preview(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, 400);
}

function safeFileName(title: string, extension: string): string {
  const base = Array.from(title)
    .map((char) => ((char.codePointAt(0) ?? 0) < 0x20 || '\\/:*?"<>|'.includes(char) ? " " : char))
    .join("")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  return `${base.length > 0 ? base : "document"}.${extension}`;
}

export function driveMcpServer(
  deps: DriveMcpDeps,
  caller: DriveCaller,
  options: { screensReadOnly?: boolean } = {},
): McpServer {
  const { sql, blobs, publicUrl } = deps;
  const server = new McpServer({ name: `${brand.slug}-drive`, version: "1.0.0" }, { instructions });
  const readOnly = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };

  server.registerTool(
    "drive_whoami",
    {
      title: "Who am I in the Drive",
      description: "Says which person the Drive acts as, what this connection may do, and the company's AI settings.",
      inputSchema: {},
      annotations: readOnly,
    },
    async () =>
      run(async () => {
        const policy = await readPolicy(sql);
        return {
          person: { email: caller.email, name: caller.name },
          app: caller.app ? { name: caller.app.name, scopes: caller.app.scopes } : null,
          aiReadsDrive: policy.aiReadsDrive,
        };
      }),
  );

  server.registerTool(
    "drive_search",
    {
      title: "Search the Drive",
      description:
        "Searches titles and text of everything the person can open. Returns ids, kinds, titles, folder paths, a snippet and a link.",
      inputSchema: {
        query: z.string().trim().min(1).max(300).describe("Words to look for."),
        kinds: z.array(DriveItemKind).max(5).optional().describe("Only these kinds."),
        limit: z.number().int().min(1).max(maxDriveAnswerResults).optional(),
      },
      annotations: readOnly,
    },
    async ({ query, kinds, limit }) =>
      run(async () => {
        const results = await answerSearch(sql, caller, { q: query, kinds: kinds ?? [], limit: limit ?? 8 });
        return results.map((result) => ({
          ...itemLine(publicUrl, result.item),
          path: result.path,
          snippet: result.snippet,
        }));
      }),
  );

  server.registerTool(
    "drive_open_alias",
    {
      title: "Open by an old address",
      description:
        "Finds the item that an imported page's old address points to, such as shelf:<slug>, when the person can open it. Returns its id, title and link.",
      inputSchema: { alias: DriveAlias.describe("The old address, as <source>:<key>.") },
      annotations: readOnly,
    },
    async ({ alias }) => run(async () => itemLine(publicUrl, await openAlias(sql, caller, alias))),
  );

  server.registerTool(
    "drive_list",
    {
      title: "List a folder",
      description:
        "Without folderId: the person's own files at the top, their team folders and what was shared with them. With folderId: what that folder holds.",
      inputSchema: { folderId: DriveId.optional().describe("The id of a folder.") },
      annotations: readOnly,
    },
    async ({ folderId }) =>
      run(async () => {
        if (folderId) {
          const folder = await getItem(sql, caller, folderId);
          const children = await listChildren(sql, caller, folderId);
          return { folder: itemLine(publicUrl, folder), items: children.map((item) => itemLine(publicUrl, item)) };
        }
        const [mine, team, shared] = await Promise.all([
          listChildren(sql, caller, null),
          listTeamFolders(sql, caller),
          sharedWithMe(sql, caller),
        ]);
        return {
          myFiles: mine.map((item) => itemLine(publicUrl, item)),
          teamFolders: team.items.map((item) => itemLine(publicUrl, item)),
          sharedWithMe: shared.map((item) => itemLine(publicUrl, item)),
        };
      }),
  );

  server.registerTool(
    "drive_read",
    {
      title: "Read an item",
      description:
        "Reads the text of a chat, artifact, project or file, or what a folder holds, in parts of 20,000 characters. Pass offset to read the next part. An image file also comes back as the image itself. A dashboard or app keeps its numbers and rules in its code, which the text leaves out: when sourceTotal comes back, read with view source. Pass find to get only the passages around a word, each with the offset it starts at, instead of reading the whole item.",
      inputSchema: {
        itemId: DriveId.describe("The id of the item."),
        offset: z.number().int().min(0).optional(),
        view: DriveAnswerView.optional().describe(
          "text (default) reads what a person sees; source reads an artifact's or file's full code, data included.",
        ),
        find: z
          .string()
          .trim()
          .min(1)
          .max(maxDriveAnswerFind)
          .optional()
          .describe("A name or word to jump to. Case does not matter."),
      },
      annotations: readOnly,
    },
    async ({ itemId, offset, view, find }) => {
      let read: DriveAnswerRead;
      try {
        read = await answerRead(sql, blobs, caller, itemId, { offset: offset ?? 0, view: view ?? "text", find });
      } catch (error) {
        return failure(error);
      }
      const next = read.offset + read.text.length;
      const result = answer({
        item: itemLine(publicUrl, read.item),
        path: read.path,
        text: read.text,
        offset: read.offset,
        total: read.total,
        nextOffset: read.matches == null && next < read.total ? next : null,
        view: read.view ?? "text",
        ...(read.sourceTotal ? { sourceTotal: read.sourceTotal } : {}),
        ...(read.matches != null ? { matches: read.matches } : {}),
      });
      return read.offset === 0 && read.image
        ? withImage(result, () => answerImage(sql, blobs, caller, itemId))
        : result;
    },
  );

  server.registerTool(
    "drive_comments",
    {
      title: "Read comments",
      description:
        "Lists the comments on an item, with their replies: who wrote each one, whether it is resolved, and what it points at (a table row, a block or a passage of a block of a document, a slide or a piece of a presentation, an element of a board, a cell or range of a spreadsheet, a moment of a video, a frame of a design, a passage or a spot of a page or an app). On a design, frame is the frame id, spot is where the pin sits (x and y from 0 to 1 of the frame's width and height), and element, when the person clicked on a piece of the frame, is that piece as it was when they commented: its path of child indexes inside the frame, a CSS selector, its text and its HTML. On a page or an app, spot and element say the same about the piece the person clicked, such as a box of a diagram, with spot from 0 to 1 of that piece, and tab is the tab it is on. On a video, at is the second of the whole video, moment says how far into the scene it is and which part of the canvas the person drew over, and element is the piece of the scene under the drawing. On a video file, such as an MP4, there are no scenes: at is the second of the file and drawnOver, when the person drew, is the part of the picture under the drawing. A comment you wrote says mine.",
      inputSchema: { itemId: DriveId.describe("The id of the item.") },
      annotations: readOnly,
    },
    async ({ itemId }) =>
      run(async () => {
        const thread = await listComments(sql, caller, itemId);
        return {
          canComment: thread.canComment,
          comments: thread.comments.map((comment) => ({
            id: comment.id,
            parentId: comment.parentId,
            author: comment.author ? (comment.author.name ?? comment.author.email) : null,
            body: comment.body,
            createdAt: comment.createdAt,
            ...(comment.kind === "note" ? { note: true, category: comment.category ?? null } : {}),
            ...(comment.resolved ? { resolved: true } : {}),
            ...(comment.row ? { row: { block: comment.row.block, quote: comment.row.quote } } : {}),
            ...(comment.frame
              ? {
                  frame: comment.frame.frame,
                  spot: comment.frame.point,
                  ...(comment.frame.element ? { element: comment.frame.element } : {}),
                }
              : {}),
            ...(comment.page ? { passage: comment.page.quote } : {}),
            ...(comment.pagePiece
              ? { tab: comment.pagePiece.tab, spot: comment.pagePiece.point, element: comment.pagePiece.element }
              : {}),
            ...(comment.block
              ? {
                  block: {
                    id: comment.block.block,
                    kind: comment.block.kind,
                    ...(comment.block.span === "passage" ? { passage: comment.block.quote } : {}),
                  },
                }
              : {}),
            ...(comment.slide
              ? {
                  slide: {
                    id: comment.slide.slide,
                    title: comment.slide.title,
                    ...(comment.slide.piece
                      ? { piece: comment.slide.piece.id ?? comment.slide.piece.element?.selector ?? null }
                      : {}),
                  },
                }
              : {}),
            ...(comment.cells
              ? {
                  cells: {
                    sheet: comment.cells.sheetName,
                    range: comment.cells.range,
                    header: comment.cells.header,
                    text: comment.cells.quote,
                    ...(comment.cells.removed ? { deleted: true } : {}),
                  },
                }
              : {}),
            ...(comment.video
              ? {
                  video: {
                    at: comment.video.at,
                    scene: comment.video.scene,
                    title: comment.video.title,
                    moment: videoMomentTarget(comment.video.seconds, comment.video.mark),
                    ...(comment.video.element ? { element: comment.video.element } : {}),
                  },
                }
              : {}),
            ...(comment.film
              ? {
                  video: {
                    at: comment.film.at,
                    ...(comment.film.mark.length > 0 ? { drawnOver: videoMarkArea(comment.film.mark) } : {}),
                  },
                }
              : {}),
            ...(comment.board
              ? { board: { element: comment.board.piece, kind: comment.board.kind, text: comment.board.label } }
              : {}),
            ...mentionsIn(comment.body, comment.mentions),
            ...(comment.edited ? { edited: comment.edited } : {}),
            ...(comment.deleted ? { deleted: true } : {}),
            ...(comment.mine ? { mine: true } : {}),
          })),
        };
      }),
  );

  registerScreensReadTools(server, deps, caller, { run });
  registerDesignReadTools(server, deps, caller, { run, itemLine: (item) => itemLine(publicUrl, item) });
  registerEditReadTools(server, deps, caller, { run, itemLine: (item) => itemLine(publicUrl, item) });

  if (caller.app && !caller.app.scopes.includes("drive:write")) return server;

  const writeTool = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };

  const gate = async (
    tool: DriveAppWriteSummary["tool"],
    args: Record<string, unknown>,
    describe: () => Promise<Omit<DriveAppWriteSummary, "tool">>,
  ) => {
    const result = await passWriteGate(sql, caller, {
      publicUrl,
      tool,
      args,
      describe: async () => ({ tool, ...(await describe()) }),
      approvalId: typeof args.approvalId === "string" ? args.approvalId : undefined,
    });
    if (!result.ok) throw new GateRefusal(result.reason);
  };

  const gated = async (work: () => Promise<unknown>): Promise<CallToolResult> => {
    try {
      return answer(await work());
    } catch (error) {
      if (error instanceof GateRefusal) return refused(error.message);
      return failure(error);
    }
  };

  const destination = async (
    parentId: string | undefined,
  ): Promise<{ folder: string | null; audience: DriveAppWriteAudience }> => {
    if (!parentId) return { folder: null, audience: onlyTheCaller };
    const folder = await getItem(sql, caller, parentId);
    return { folder: folder.title, audience: await audienceOf(sql, folder.id) };
  };

  const historyOf = (entries: readonly { at: string }[]): DriveAppWriteHistory | undefined => {
    const times = entries.map((entry) => entry.at).sort((a, b) => Date.parse(a) - Date.parse(b));
    const from = times[0];
    const to = times.at(-1);
    return from && to ? { versions: times.length, from, to } : undefined;
  };

  const storeText = async (content: string, name: string, mediaType: string): Promise<DriveBlobRef> => {
    const bytes = new TextEncoder().encode(content);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    await uploadBlob(sql, blobs, caller, sha256, bytes);
    return { sha256, size: bytes.byteLength, mediaType, name };
  };

  const saveIntoRoom = async (itemId: string, input: AgentRoomInput): Promise<AgentRoomSave | null> => {
    if (deps.rooms) {
      const outcome = await deps.rooms.save(caller, itemId, input);
      if (outcome.kind === "applied") return { saved: outcome.saved };
      if (outcome.kind === "no_room") return null;
    }
    return saveThroughLiveRoom(sql, blobs, caller, itemId, input, deps.notifier ?? silentNotifier);
  };

  type PageDocumentInput = {
    title: string;
    folderId: string | null;
    markdown: string;
    documentVersion: number | undefined;
  };
  type PublishWithLink = (db: Sql, link: string) => Promise<DrivePagePublished>;
  type SavedDocument = { id: string; version: number; link: string };

  const documentOfPage = async (db: Sql, input: PageDocumentInput) => {
    const linked = await pageDocument(db, caller, { publicUrl, title: input.title, folderId: input.folderId });
    const stored = linked ? await versionTextOf(db, blobs, linked.itemId, linked.currentVersion) : null;
    return linked && stored?.artifactKind === "document" ? { linked, stored } : null;
  };

  const createPageDocument = async (
    input: PageDocumentInput,
    publish: PublishWithLink,
  ): Promise<{ document: SavedDocument; published: DrivePagePublished } | null> => {
    const content = documentJsonFromMarkdown(input.markdown);
    if (new TextEncoder().encode(content).byteLength > maxBytesForArtifactKind("document")) {
      throw new DriveFailure("value_too_large", 413);
    }
    const blob = await storeText(content, safeFileName(input.title, "json"), "application/json");
    return sql.transaction(async (tx) => {
      await lockPageAddress(tx, caller, input.folderId, input.title);
      if (await documentOfPage(tx, input)) return null;
      const created = await moveIntoDrive(tx, caller, {
        title: input.title,
        parentId: input.folderId,
        manifest: { kind: "artifact", artifactKind: "document", language: null, content: blob },
        ...(madeBy ? { madeBy } : {}),
      });
      const link = itemLink(publicUrl, created.id);
      return {
        document: { id: created.id, version: created.currentVersion, link },
        published: await publish(tx, link),
      };
    });
  };

  const updatePageDocument = async (
    input: PageDocumentInput,
    { linked, stored }: NonNullable<Awaited<ReturnType<typeof documentOfPage>>>,
  ): Promise<SavedDocument> => {
    if (!linked.writtenByThisAi && input.documentVersion !== linked.currentVersion) {
      throw documentChangedRefusal(linked.currentVersion);
    }
    const before = DocumentContent.parse(JSON.parse(stored.text));
    const inRoom = asRoomReadsIt(before.blocks);
    const wanted = carryBlockIds(inRoom, asRoomReadsIt(markdownToBlocks(input.markdown)));
    const { blocks } = settleTables(inRoom, wanted, { addOptions: true });
    const content = JSON.stringify(DocumentContent.parse({ ...before, blocks }));
    const link = itemLink(publicUrl, linked.itemId);
    if (content === JSON.stringify(DocumentContent.parse(before))) {
      return { id: linked.itemId, version: linked.currentVersion, link };
    }
    if (new TextEncoder().encode(content).byteLength > maxBytesForArtifactKind("document")) {
      throw new DriveFailure("value_too_large", 413);
    }
    const room = { baseVersion: linked.currentVersion, content, ...(madeBy ? { model: madeBy.model } : {}) };
    if (await saveIntoRoom(linked.itemId, room)) {
      const saved = await getItem(sql, caller, linked.itemId);
      return { id: saved.id, version: saved.currentVersion, link };
    }
    const current = await sql.query("SELECT manifest FROM versions WHERE item_id = $1 AND number = $2", [
      linked.itemId,
      linked.currentVersion,
    ]);
    const manifest = DriveManifest.parse(VersionManifest.parse(current.rows[0]).manifest);
    if (manifest.kind !== "artifact") throw new DriveFailure("invalid", 400);
    const blob = await storeText(content, manifest.content.name, manifest.content.mediaType);
    const saved = await addVersion(sql, caller, linked.itemId, {
      baseVersion: linked.currentVersion,
      manifest: { ...manifest, content: blob },
      ...(madeBy ? { madeBy } : {}),
    });
    return { id: saved.id, version: saved.currentVersion, link };
  };

  const publishDocumentMarkdown = async (
    input: PageDocumentInput,
    publish: PublishWithLink,
  ): Promise<{ document: SavedDocument; published: DrivePagePublished }> => {
    const found = await documentOfPage(sql, input);
    if (!found) {
      const created = await createPageDocument(input, publish);
      if (created) return created;
    }
    const existing = found ?? (await documentOfPage(sql, input));
    if (!existing) throw new DriveFailure("version_conflict", 409);
    const document = await updatePageDocument(input, existing);
    return { document, published: await publish(sql, document.link) };
  };

  const rowAnchorOf = async (itemId: string, at: { block: string; row: number }) => {
    const now = await readEditable(deps, caller, itemId);
    if (now.kind !== "document") throw new DriveFailure("invalid", 400);
    const content = DocumentContent.safeParse(now.content);
    if (!content.success) throw new DriveFailure("invalid", 400);
    return documentRowAnchor(content.data, at.block, at.row);
  };

  const blockAnchorOf = async (itemId: string, at: { block: string; quote?: string | undefined }) => {
    const now = await readEditable(deps, caller, itemId);
    if (now.kind !== "document") throw new DriveFailure("invalid", 400);
    const content = DocumentContent.safeParse(now.content);
    if (!content.success) throw new DriveFailure("invalid", 400);
    return documentBlockAnchor(content.data, at.block, at.quote);
  };

  const slideAnchorOf = async (itemId: string, at: { slide: number; piece?: string | undefined }) => {
    const now = await readEditable(deps, caller, itemId);
    if (now.kind === "presentation") {
      const content = Deck.safeParse(now.content);
      if (!content.success) throw new DriveFailure("invalid", 400);
      return presentationSlideAnchor({ kind: "presentation", content: content.data }, at.slide, at.piece);
    }
    if (now.kind === "deck") {
      const content = HtmlDeck.safeParse(now.content);
      if (!content.success) throw new DriveFailure("invalid", 400);
      return presentationSlideAnchor({ kind: "deck", content: content.data }, at.slide, at.piece);
    }
    throw new DriveFailure("invalid", 400);
  };

  const boardAnchorOf = async (itemId: string, at: { element: string }) => {
    const now = await readEditable(deps, caller, itemId);
    if (now.kind !== "board") throw new DriveFailure("invalid", 400);
    const scene = BoardScene.safeParse(now.content);
    if (!scene.success) throw new DriveFailure("invalid", 400);
    return boardCommentAnchor(scene.data, at.element);
  };

  const cellsAnchorOf = async (itemId: string, at: { sheet?: string | undefined; range: string }) => {
    const now = await readEditable(deps, caller, itemId);
    if (now.kind !== "spreadsheet") throw new DriveFailure("invalid", 400);
    const workbook = Workbook.safeParse(now.content);
    if (!workbook.success) throw new DriveFailure("invalid", 400);
    return spreadsheetCellAnchor(workbook.data, at.sheet, at.range);
  };

  const momentOf = async (
    item: DriveItem,
    at: number,
  ): Promise<{ video: DriveVideoAnchor } | { film: DriveFilmAnchor }> => {
    if (await isFilmItem(sql, { id: item.id, kind: item.kind, version: item.currentVersion })) {
      return { film: { at, mark: [] } };
    }
    const policy = await readPolicy(sql);
    if (!policy.aiReadsDrive) throw new DriveFailure("ai_reading_off", 403);
    const now = await versionTextOf(sql, deps.blobs, item.id, item.currentVersion);
    const video = now.artifactKind === "video" ? parseEditableContent(videoSpec, now.text) : null;
    if (!video?.ok) throw new DriveFailure("invalid", 400);
    return { video: videoMomentAnchor(video.content, at) };
  };

  const madeBy = caller.app ? { type: "ai" as const, model: caller.app.name.slice(0, 120) } : undefined;

  if (!options.screensReadOnly) registerScreensWriteTools(server, deps, caller, { gated, gate, madeBy });
  registerDesignWriteTools(server, deps, caller, {
    run,
    gated,
    gate,
    destination,
    storeText,
    saveIntoRoom,
    madeBy,
    itemLine: (item) => itemLine(publicUrl, item),
  });
  registerEditWriteTools(server, deps, caller, {
    gated,
    gate,
    storeText,
    saveIntoRoom,
    madeBy,
    itemLine: (item) => itemLine(publicUrl, item),
  });

  server.registerTool(
    "drive_create_folder",
    {
      title: "Create a folder",
      description:
        "Creates a folder inside parentId, or in the person's own files without it. The company may ask the person to approve it first.",
      inputSchema: { title: DriveTitle, parentId: DriveId.optional(), approvalId: approvalField },
      annotations: writeTool,
    },
    async (args) =>
      gated(async () => {
        await gate("create_folder", args, async () => ({
          title: args.title,
          ...(await destination(args.parentId)),
          bytes: null,
          preview: "",
        }));
        return itemLine(
          publicUrl,
          await createFolder(sql, caller, { title: args.title, parentId: args.parentId ?? null }),
        );
      }),
  );

  server.registerTool(
    "drive_create",
    {
      title: "Create a document",
      description:
        "Creates a document from text: document turns markdown into a native document that people edit and comment on together in the Drive, markdown or html become an artifact that opens in the Drive, text, csv or json become a file. Put it in parentId, or in the person's own files without it. The company may ask the person to approve it first.",
      inputSchema: {
        title: DriveTitle,
        format: ContentFormat,
        content: z.string().min(1).max(maxDriveMcpContentChars),
        parentId: DriveId.optional(),
        approvalId: approvalField,
      },
      annotations: writeTool,
    },
    async (args) =>
      gated(async () => {
        const format = contentFormats[args.format as ContentFormat];
        const content = args.format === "document" ? documentJsonFromMarkdown(args.content) : args.content;
        const bytes = new TextEncoder().encode(content).byteLength;
        if (format.artifactKind && bytes > maxBytesForArtifactKind(format.artifactKind)) {
          throw new DriveFailure("value_too_large", 413);
        }
        await gate("create", args, async () => ({
          title: args.title,
          ...(await destination(args.parentId)),
          bytes,
          preview: preview(args.content),
        }));
        const blob = await storeText(content, safeFileName(args.title, format.extension), format.mediaType);
        const manifest: DriveManifest = format.artifactKind
          ? { kind: "artifact", artifactKind: format.artifactKind, language: null, content: blob }
          : { kind: "file", blob };
        const created = await moveIntoDrive(sql, caller, {
          title: args.title,
          parentId: args.parentId ?? null,
          manifest,
          ...(madeBy ? { madeBy } : {}),
        });
        return itemLine(publicUrl, created);
      }),
  );

  registerUploadTool(server, deps, caller, {
    gated,
    gate,
    destination,
    madeBy,
    refuse: (reason) => {
      throw new GateRefusal(reason);
    },
    itemLine: (item) => itemLine(publicUrl, item),
  });

  server.registerTool(
    "drive_save_version",
    {
      title: "Save a new version",
      description:
        "Saves new text as the next version of a document or text file, keeping its format. Pass the version you read as baseVersion; if someone saved after it, the save is refused so nothing is lost. The company may ask the person to approve it first.",
      inputSchema: {
        itemId: DriveId,
        baseVersion: z.number().int().min(1),
        content: z.string().min(1).max(maxDriveMcpContentChars),
        approvalId: approvalField,
      },
      annotations: writeTool,
    },
    async (args) =>
      gated(async () => {
        const item = await getItem(sql, caller, args.itemId);
        if (!item.access.owner && item.access.role !== "editor") throw new DriveFailure("forbidden", 403);
        const stored = await sql.query("SELECT manifest FROM versions WHERE item_id = $1 AND number = $2", [
          item.id,
          item.currentVersion,
        ]);
        const current = stored.rows[0] ? DriveManifest.safeParse(VersionManifest.parse(stored.rows[0]).manifest) : null;
        if (!current?.success) throw new DriveFailure("invalid", 400);
        const manifest = current.data;
        const previous =
          manifest.kind === "artifact" ? manifest.content : manifest.kind === "file" ? manifest.blob : null;
        if (!previous || !/^(text\/|application\/json)/.test(previous.mediaType))
          throw new DriveFailure("invalid", 400);
        if (item.currentVersion !== args.baseVersion) throw new DriveFailure("version_conflict", 409);
        const room = {
          baseVersion: args.baseVersion,
          content: args.content,
          ...(madeBy ? { model: madeBy.model } : {}),
        };
        const roomHolds = manifest.kind === "artifact" && isRoomArtifactKind(manifest.artifactKind);
        if (roomHolds) await saveIntoRoom(item.id, { ...room, dryRun: true });
        await gate("save_version", args, async () => ({
          title: item.title,
          folder: null,
          audience: await audienceOf(sql, item.id),
          bytes: new TextEncoder().encode(args.content).byteLength,
          preview: preview(args.content),
        }));
        if (roomHolds && (await saveIntoRoom(item.id, room))) {
          return itemLine(publicUrl, await getItem(sql, caller, item.id));
        }
        const blob = await storeText(args.content, previous.name, previous.mediaType);
        const next: DriveManifest =
          manifest.kind === "artifact" ? { ...manifest, content: blob } : { kind: "file", blob };
        const saved = await addVersion(sql, caller, item.id, {
          baseVersion: args.baseVersion,
          manifest: next,
          ...(madeBy ? { madeBy } : {}),
        });
        return itemLine(publicUrl, saved);
      }),
  );

  server.registerTool(
    "drive_comment",
    {
      title: "Comment on an item",
      description:
        "Adds a comment to an item, or a reply when parentId is a comment's id. Mention a person with @[full name]: the Drive finds them in the company and they get an e-mail. On a document, row puts the comment on one row of a table, by the table's block id from drive_outline and the row number under the header, and block puts it on another block, or on a passage of it when you pass quote. On a presentation, slide puts it on a slide by its position, or on one piece of it. On a board, board puts it on one element, by its id from drive_outline. On a spreadsheet, cells puts it on a cell or a range, such as C5 or D6:D8, of a sheet by name or of the first sheet. On a video, or on a video file such as an MP4, video puts it on a second of it. On a design, frame pins it to a spot of one frame. With note true, and a frame, it is a note instead: it explains why a choice was made, sits beside the frame when the person turns Notes on, takes no replies, and its first line shows as the note's title. category names the kind of note, for example Decision, Source, Heuristics or Risk. The company may ask the person to approve it first.",
      inputSchema: {
        itemId: DriveId,
        body: z.string().trim().min(1).max(maxDriveCommentChars),
        parentId: DriveId.optional(),
        frame: DriveFrameAnchor.optional().describe(
          "On a design: the frame id and the spot on it, x and y from 0 to 1 of the frame's width and height.",
        ),
        row: z
          .object({
            block: z.string().trim().min(1).max(66).describe("The table's block id, as drive_outline shows it."),
            row: z.number().int().min(1).max(10_000).describe("The row, counting from 1 under the header row."),
          })
          .strict()
          .optional()
          .describe("On a document: the table row the comment is about."),
        block: z
          .object({
            block: z.string().trim().min(1).max(66).describe("The block id, as drive_outline shows it."),
            quote: z
              .string()
              .trim()
              .min(1)
              .max(maxDrivePassageQuoteChars)
              .optional()
              .describe("Words of that block, copied exactly, to comment on that passage only."),
          })
          .strict()
          .optional()
          .describe("On a document: a paragraph, heading, list item, quote, code block or image, or a passage of it."),
        slide: z
          .object({
            slide: z
              .number()
              .int()
              .min(1)
              .max(1000)
              .describe("The slide's position, as drive_outline lists it, from 1."),
            piece: z
              .string()
              .trim()
              .min(1)
              .max(64)
              .optional()
              .describe("On an editable presentation: a piece name or element id from drive_outline, such as chart."),
          })
          .strict()
          .optional()
          .describe("On a presentation: a slide, or one piece of it."),
        board: z
          .object({
            element: z.string().trim().min(1).max(100).describe("The element's id, as drive_outline lists it."),
          })
          .strict()
          .optional()
          .describe("On a board: one element, such as a sticky note, a shape or an arrow."),
        cells: z
          .object({
            sheet: z
              .string()
              .trim()
              .min(1)
              .max(31)
              .optional()
              .describe("The sheet's name. Leave out for the first sheet."),
            range: z.string().trim().min(1).max(24).describe("A cell or a range, such as C5 or D6:D8."),
          })
          .strict()
          .optional()
          .describe("On a spreadsheet: a cell or a range."),
        video: z
          .object({ at: z.number().min(0).max(maxDriveFilmSeconds).describe("Seconds from the video's start.") })
          .strict()
          .optional()
          .describe("On a video or a video file: one moment of it."),
        note: z.boolean().optional(),
        category: z.string().trim().min(1).max(maxDriveCommentCategoryLength).optional(),
        approvalId: approvalField,
      },
      annotations: writeTool,
    },
    async (args) =>
      gated(async () => {
        if ((args.note || args.category !== undefined) && !args.frame) throw new DriveFailure("invalid", 400);
        if (args.row && (args.frame || args.parentId)) throw new DriveFailure("invalid", 400);
        if (args.block && (args.frame || args.row || args.parentId)) throw new DriveFailure("invalid", 400);
        if (args.slide && (args.frame || args.row || args.block || args.parentId)) {
          throw new DriveFailure("invalid", 400);
        }
        if (args.board && (args.frame || args.row || args.block || args.slide || args.parentId)) {
          throw new DriveFailure("invalid", 400);
        }
        if (args.cells && (args.frame || args.row || args.block || args.slide || args.board || args.parentId)) {
          throw new DriveFailure("invalid", 400);
        }
        if (args.video && (args.frame || args.row || args.block || args.slide || args.board || args.cells)) {
          throw new DriveFailure("invalid", 400);
        }
        const item = await getItem(sql, caller, args.itemId);
        const row = args.row ? await rowAnchorOf(args.itemId, args.row) : undefined;
        const block = args.block ? await blockAnchorOf(args.itemId, args.block) : undefined;
        const slide = args.slide ? await slideAnchorOf(args.itemId, args.slide) : undefined;
        const board = args.board ? await boardAnchorOf(args.itemId, args.board) : undefined;
        const cells = args.cells ? await cellsAnchorOf(args.itemId, args.cells) : undefined;
        const moment = args.video ? await momentOf(item, args.video.at) : undefined;
        const written = args.note
          ? { body: args.body, mentions: [], unmatched: [] }
          : await commentMentions(args.body, directoryPersonFinder(sql));
        await gate("comment", args, async () => ({
          title: item.title,
          folder: null,
          audience: await audienceOf(sql, item.id),
          bytes: null,
          preview: preview(args.body),
        }));
        const comment = await addComment(
          sql,
          caller,
          item.id,
          {
            body: written.body,
            parentId: args.parentId ?? null,
            ...(args.frame ? { frame: args.frame } : {}),
            ...(row ? { row } : {}),
            ...(block ? { block } : {}),
            ...(slide ? { slide } : {}),
            ...(board ? { board } : {}),
            ...(cells ? { cells } : {}),
            ...(moment ?? {}),
            ...(written.mentions.length > 0 ? { mentions: written.mentions } : {}),
            ...(args.note ? { kind: "note" as const } : {}),
            ...(args.category !== undefined ? { category: args.category } : {}),
          },
          deps.notifier ?? silentNotifier,
        );
        return {
          id: comment.id,
          item: itemLine(publicUrl, item),
          ...(written.unmatched.length > 0 ? { notMentioned: written.unmatched } : {}),
        };
      }),
  );

  server.registerTool(
    "drive_resolve_comment",
    {
      title: "Resolve a comment",
      description:
        "Resolves a conversation, which hides it from the open comments, or brings it back with reopen true. Answer the conversation first when it asked for something. The company may ask the person to approve it first.",
      inputSchema: {
        itemId: DriveId,
        commentId: DriveId.describe("The id of the conversation's first comment."),
        reopen: z.boolean().optional(),
        approvalId: approvalField,
      },
      annotations: writeTool,
    },
    async (args) =>
      gated(async () => {
        const item = await getItem(sql, caller, args.itemId);
        await gate("resolve", args, async () => ({
          title: item.title,
          folder: null,
          audience: await audienceOf(sql, item.id),
          bytes: null,
          preview: args.reopen ? "reopen" : "resolve",
        }));
        const comment = await resolveComment(sql, caller, item.id, args.commentId, args.reopen ?? false);
        return { id: comment.id, resolved: Boolean(comment.resolved), item: itemLine(publicUrl, item) };
      }),
  );

  server.registerTool(
    "drive_edit_comment",
    {
      title: "Edit a comment",
      description:
        "Rewrites a comment you wrote. Mention a person with @[full name]. The company may ask the person to approve it first.",
      inputSchema: {
        itemId: DriveId,
        commentId: DriveId,
        body: z.string().trim().min(1).max(maxDriveCommentChars),
        approvalId: approvalField,
      },
      annotations: writeTool,
    },
    async (args) =>
      gated(async () => {
        const item = await getItem(sql, caller, args.itemId);
        const written = await commentMentions(args.body, directoryPersonFinder(sql));
        await gate("edit_comment", args, async () => ({
          title: item.title,
          folder: null,
          audience: await audienceOf(sql, item.id),
          bytes: null,
          preview: preview(written.body),
        }));
        const comment = await editComment(sql, caller, item.id, args.commentId, {
          body: written.body,
          ...(written.mentions.length > 0 ? { mentions: written.mentions } : {}),
        });
        return {
          id: comment.id,
          item: itemLine(publicUrl, item),
          ...(written.unmatched.length > 0 ? { notMentioned: written.unmatched } : {}),
        };
      }),
  );

  server.registerTool(
    "drive_delete_comment",
    {
      title: "Delete a comment",
      description:
        "Deletes a comment you wrote, or any comment on an item you own. Replies to it stay. The company may ask the person to approve it first.",
      inputSchema: { itemId: DriveId, commentId: DriveId, approvalId: approvalField },
      annotations: { ...writeTool, destructiveHint: true },
    },
    async (args) =>
      gated(async () => {
        const item = await getItem(sql, caller, args.itemId);
        await gate("delete_comment", args, async () => ({
          title: item.title,
          folder: null,
          audience: await audienceOf(sql, item.id),
          bytes: null,
          preview: args.commentId,
        }));
        await deleteComment(sql, caller, item.id, args.commentId);
        return { deleted: true, item: itemLine(publicUrl, item) };
      }),
  );

  server.registerTool(
    "drive_rename",
    {
      title: "Rename an item",
      description:
        "Gives an item a new title. A page's title is also its address in the folder. The company may ask the person to approve it first.",
      inputSchema: { itemId: DriveId, title: DriveTitle, approvalId: approvalField },
      annotations: writeTool,
    },
    async (args) =>
      gated(async () => {
        const item = await getItem(sql, caller, args.itemId);
        await gate("rename", args, async () => ({
          title: item.title,
          folder: null,
          audience: await audienceOf(sql, item.id),
          bytes: null,
          preview: args.title,
        }));
        return itemLine(publicUrl, await renameItem(sql, caller, item.id, args.title));
      }),
  );

  server.registerTool(
    "drive_publish_page",
    {
      title: "Publish a page",
      description:
        "Publishes an HTML page into a folder, or into the person's own files without folderId. The title is the address: in that folder, a page with the same title, ignoring case, accents and punctuation, gets a new version of the tab; otherwise a new page is created. Each tab keeps its last 12 versions. Send exactly one of html, blob (uploaded first), link (screens or document tab) or markdown (document or context tab). Markdown on the document tab becomes the page's native document, which people edit and comment on together: the first publish creates it in the page's folder, and each later publish saves a new version of that same document, keeping what people commented on. Its tables keep the column types set with drive_document_edit, and a new value in an option column becomes a new option. If someone changed that document after your last publish, the publish is refused: read the document with drive_read, fold their changes into your markdown, and publish again with documentVersion set to the version you read. The context tab is the notes an AI keeps to pick the work back up: it stays out of the page's tab bar and opens from the page's ⋯ menu. A label moves the page's status forward (draft, in-review, decided, delivered, closed, optionally with a kebab suffix); a label behind the current status is ignored unless reopen is true, and no label keeps the status. The company may ask the person to approve it first.",
      inputSchema: {
        title: DriveTitle.describe("The page's title, which is also its address in the folder."),
        folderId: DriveId.optional().describe("The folder to publish into. Leave it out for the person's own files."),
        tab: DrivePageTab.describe("document, screens, plan, lens or context."),
        html: z.string().min(1).max(maxDrivePageHtmlChars).optional().describe("The page's HTML, inline."),
        blob: DriveBlobRefSchema.optional().describe(
          "An HTML file already uploaded, for pages too large to send inline.",
        ),
        link: z
          .object({ url: DrivePageLink, title: DriveTitle })
          .strict()
          .optional()
          .describe(
            "On the screens or document tab only: an https link to the screens or to a Drive document, and its title.",
          ),
        markdown: z
          .string()
          .min(1)
          .max(maxDrivePageMarkdownChars)
          .optional()
          .describe("On the document tab, the page's document; on the context tab, the notes. Plain Markdown."),
        documentVersion: z
          .number()
          .int()
          .min(1)
          .optional()
          .describe(
            "Markdown on the document tab only: the version of the page's document you read, after someone else changed it.",
          ),
        label: DriveStatusLabel.optional().describe("The status this publication moves the page to."),
        reopen: z.boolean().optional().describe("Move the page back to an earlier status on purpose."),
        model: z.string().trim().min(1).max(120).optional().describe("When an AI wrote the page, the model's name."),
        approvalId: approvalField,
      },
      annotations: writeTool,
    },
    async (args) =>
      gated(async () => {
        const model = args.model ?? caller.app?.name.slice(0, 120);
        const documentMarkdown = args.tab === "document" && args.markdown !== undefined ? args.markdown : null;
        if (args.documentVersion !== undefined && documentMarkdown === null) throw new DriveFailure("invalid", 400);
        const bodyOf = (link: { url: string; title: string } | undefined) =>
          PublishPageBody.safeParse({
            title: args.title,
            folderId: args.folderId ?? null,
            tab: args.tab,
            ...(args.html === undefined ? {} : { html: args.html }),
            ...(args.blob === undefined ? {} : { blob: args.blob }),
            ...(link === undefined ? {} : { link }),
            ...(args.markdown === undefined || documentMarkdown !== null ? {} : { markdown: args.markdown }),
            ...(args.label === undefined ? {} : { label: args.label }),
            reopen: args.reopen ?? false,
            ...(model ? { madeBy: { type: "ai", model } } : {}),
          });
        const pendingDocument =
          documentMarkdown === null ? undefined : { url: itemLink(publicUrl, "pending00"), title: args.title };
        if (
          documentMarkdown !== null &&
          (args.html !== undefined || args.blob !== undefined || args.link !== undefined)
        )
          throw new DriveFailure("invalid", 400);
        const parsed = bodyOf(pendingDocument ?? args.link);
        if (!parsed.success) throw new DriveFailure("invalid", 400);
        const inline = args.html ?? args.markdown;
        const content = inline ?? (args.link ? `${args.link.title} ${args.link.url}` : "");
        await gate("publish_page", args, async () => ({
          title: args.title,
          ...(await destination(args.folderId)),
          bytes: args.blob ? args.blob.size : inline ? new TextEncoder().encode(inline).byteLength : null,
          preview: preview(content.replace(/<[^>]*>/g, " ")),
        }));
        const publishWithLink: PublishWithLink = async (db, link) => {
          const body = bodyOf({ url: link, title: args.title });
          if (!body.success) throw new DriveFailure("invalid", 400);
          return publishPage(db, blobs, caller, body.data);
        };
        const { document, published } =
          documentMarkdown === null
            ? { document: null, published: await publishPage(sql, blobs, caller, parsed.data) }
            : await publishDocumentMarkdown(
                {
                  title: args.title,
                  folderId: args.folderId ?? null,
                  markdown: documentMarkdown,
                  documentVersion: args.documentVersion,
                },
                publishWithLink,
              );
        return {
          ...itemLine(publicUrl, published.item),
          tab: published.tab,
          tabVersion: published.tabVersion,
          created: published.created,
          unchanged: published.unchanged,
          statusMoved: published.statusMoved,
          tabLink: `${itemLink(publicUrl, published.item.id)}?tab=${published.tab}`,
          ...(document ? { document } : {}),
        };
      }),
  );

  server.registerTool(
    "drive_import_page",
    {
      title: "Import a page with its history",
      description:
        "Company admins only. Imports a page from another system into a folder with its history: each entry is one tab version with its original date and status label, replayed in date order. The alias (<source>:<key>) names the page in the old system; calling again with the same alias adds the entries not imported yet, so a large page can go in several calls. Entries take html, blob (uploaded first) or link (screens or document tab). status sets the page's final status. The company may ask the person to approve each call.",
      inputSchema: {
        alias: DriveAlias.describe("The page's address in the old system, as <source>:<key>."),
        title: DriveTitle.describe("The page's title."),
        folderId: DriveId.describe("The folder to import into."),
        entries: z
          .array(ImportPageEntry)
          .max(maxDriveImportEntries)
          .describe("Tab versions, each with a ref unique in the page."),
        status: z
          .object({ label: DriveStatusLabel, at: z.iso.datetime() })
          .strict()
          .optional()
          .describe("The page's final status and when it was set."),
        source: z
          .object({ owner: z.string().trim().max(100).optional(), seat: z.string().trim().max(200).optional() })
          .strict()
          .optional()
          .describe("Who made the page in the old system."),
        model: z.string().trim().min(1).max(120).optional().describe("When an AI wrote the page, the model's name."),
        approvalId: approvalField,
      },
      annotations: writeTool,
    },
    async (args) =>
      gated(async () => {
        const parsed = ImportPageBody.safeParse({
          alias: args.alias,
          title: args.title,
          folderId: args.folderId,
          entries: args.entries,
          ...(args.status === undefined ? {} : { status: args.status }),
          ...(args.source === undefined ? {} : { source: args.source }),
          ...(args.model ? { madeBy: { type: "ai", model: args.model } } : {}),
        });
        if (!parsed.success) throw new DriveFailure("invalid", 400);
        const history = historyOf(parsed.data.entries);
        await gate("import_page", args, async () => ({
          title: args.title,
          ...(await destination(args.folderId)),
          bytes: args.entries.reduce(
            (total, entry) =>
              total + (entry.blob ? entry.blob.size : entry.html ? new TextEncoder().encode(entry.html).byteLength : 0),
            0,
          ),
          preview: "",
          ...(history ? { history } : {}),
          ...(parsed.data.status ? { status: statusOfLabel(parsed.data.status.label) } : {}),
        }));
        const result = await importPage(sql, blobs, caller, parsed.data);
        return {
          ...itemLine(publicUrl, result.item),
          created: result.created,
          imported: result.imported,
          skipped: result.skipped,
        };
      }),
  );

  server.registerTool(
    "drive_set_status",
    {
      title: "Set a page's status",
      description:
        "Moves the status of a page: draft, in-review, decided, delivered, closed, optionally with a kebab suffix. It only moves forward unless reopen is true. The company may ask the person to approve it first.",
      inputSchema: {
        itemId: DriveId.describe("The id of the page."),
        label: DriveStatusLabel.describe("The new status, with an optional suffix."),
        reopen: z.boolean().optional().describe("Move the page back to an earlier status on purpose."),
        approvalId: approvalField,
      },
      annotations: writeTool,
    },
    async (args) =>
      gated(async () => {
        const parsed = SetStatusBody.safeParse({ label: args.label, reopen: args.reopen ?? false });
        if (!parsed.success) throw new DriveFailure("invalid", 400);
        const item = await getItem(sql, caller, args.itemId);
        await gate("set_status", args, async () => ({
          title: item.title,
          folder: null,
          audience: await audienceOf(sql, item.id),
          bytes: null,
          preview: parsed.data.label,
          status: statusOfLabel(parsed.data.label),
        }));
        const result = await setStatus(sql, caller, item.id, parsed.data);
        return { ...itemLine(publicUrl, result.item), moved: result.moved };
      }),
  );

  return server;
}

export async function handleMcpRequest(deps: DriveMcpDeps, caller: DriveCaller, request: Request): Promise<Response> {
  const server = driveMcpServer(deps, caller, { screensReadOnly: await screensReadOnly(deps.sql) });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  try {
    return await transport.handleRequest(request);
  } finally {
    void server.close();
  }
}
