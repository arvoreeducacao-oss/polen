import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import {
  DriveAppApprovalId,
  DriveChatHandle,
  DriveId,
  DriveTitle,
  ScreenKey,
  ScreenName,
  ScreenReason,
  ScreenHtmlBlob,
  ScreenRoute,
  ScreenSide,
  maxDriveCommentChars,
  maxScreenHtmlChars,
  maxScreenPartChars,
  maxScreensHeadChars,
  type DriveAppWriteSummary,
  type DriveVersionMadeBy,
} from "@polen/shared";
import type { Sql } from "@polen/service";
import type { DriveCaller } from "./auth.ts";
import type { BlobStore } from "./blob-store.ts";
import { addComment, pendingMentions, readCommentImage, removeNote, resolveComment } from "./comments.ts";
import { DriveFailure, getItem } from "./items.ts";
import { silentNotifier, type DriveNotifier } from "./notify.ts";
import { audienceOf, onlyTheCaller } from "./readers.ts";
import { linkScreens, listLinks, listParts, readPart, writePart } from "./screen-parts.ts";
import {
  addScreenVersion,
  approveProposal,
  archiveProposal,
  archiveScreen,
  arrangeScreens,
  reopenProposal,
  restoreProposal,
  createProposal,
  createScreen,
  createScreensFile,
  getScreen,
  getScreensFile,
  listProposals,
  readScreenAsset,
  restoreScreen,
  uploadedHtml,
} from "./screens.ts";
import {
  boardShotAnswer,
  boardShotFields,
  registerScreensCanvasReadTools,
  registerScreensCanvasWriteTools,
} from "./screens-canvas-mcp.ts";
import { composedScreen, viewerNotesOf } from "./screens-viewer.ts";
import {
  keepOfficialParts,
  linkPartCopies,
  outdatedScreens,
  partUsageOfFile,
  updateOfficialParts,
} from "./screen-components.ts";
import { searchScreens } from "./screen-search.ts";
import { ScreenShots, type Capture } from "./screen-shots.ts";

export type ScreensMcpDeps = {
  sql: Sql;
  blobs: BlobStore;
  publicUrl: string;
  notifier?: DriveNotifier;
  shots?: ScreenShots;
};

type Gate = (
  tool: DriveAppWriteSummary["tool"],
  args: Record<string, unknown>,
  describe: () => Promise<Omit<DriveAppWriteSummary, "tool">>,
) => Promise<void>;

type ToolWork = (work: () => Promise<unknown>) => Promise<CallToolResult>;

export type ScreensReadHelpers = { run: ToolWork };

export type ScreensWriteHelpers = { gated: ToolWork; gate: Gate; madeBy: DriveVersionMadeBy | undefined };

export const approvalField = DriveAppApprovalId.optional().describe(
  "Only when a save asked for approval: the approvalId it gave, after the person allowed it.",
);

const readOnly = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const writeTool = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };

const Edit = z.object({ old_string: z.string().min(1), new_string: z.string() }).strict();

function preview(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, 400);
}

function clip(text: string): string {
  return text.slice(0, 200);
}

function fileLink(publicUrl: string, id: string): string {
  return `${publicUrl}/drive/i/${id}`;
}

async function blobText(stream: ReadableStream<Uint8Array>): Promise<string> {
  return new Response(stream).text();
}

const bigFileScreens = 120;

const htmlBlobField = ScreenHtmlBlob.optional().describe(
  "For HTML too big to send here: upload the UTF-8 bytes first with PUT /gateway/drive/blobs?sha256=<hex> on this server, with the same sign-in, then pass the sha256 and size instead of html.",
);
const maxCommentPictures = 4;

const fontAdvice =
  "The screen names these fonts, but neither the file's head nor its shared parts load them, so the screenshot falls back to another font. The head and the shared parts already load the product's fonts: remove the font names you wrote and let the text inherit them. Only load a new font when the product's guide asks for it.";

const noShot =
  "No screenshot: the Drive cannot render screens right now. Render screens_composed_html to check the screen.";

function shotsOf(deps: ScreensMcpDeps): ScreenShots {
  return deps.shots ?? new ScreenShots(deps.sql, deps.blobs, null);
}

function pictureOf(bytes: Uint8Array): CallToolResult["content"][number] {
  return { type: "image", data: Buffer.from(bytes).toString("base64"), mimeType: "image/png" };
}

function capturedContent(capture: Capture): CallToolResult["content"] {
  const content: CallToolResult["content"] = [pictureOf(capture.png)];
  if (capture.fontsMissing.length > 0) {
    content.push({ type: "text", text: JSON.stringify({ fontsNotLoaded: capture.fontsMissing, advice: fontAdvice }) });
  }
  return content;
}

async function withPicture(
  result: CallToolResult,
  picture: () => Promise<CallToolResult["content"]>,
): Promise<CallToolResult> {
  if (result.isError) return result;
  const extra = await picture().catch((): CallToolResult["content"] => [{ type: "text", text: noShot }]);
  return { ...result, content: [...result.content, ...extra] };
}

export const screensReadOnlyText =
  "Screens files are read only in this company: they can be opened and read, but not changed or commented. Draw new screens in a design.";

export function applyEdits(source: string, edits: { old_string: string; new_string: string }[]): string {
  let html = source;
  for (const edit of edits) {
    const first = html.indexOf(edit.old_string);
    if (first === -1 || html.indexOf(edit.old_string, first + 1) !== -1) throw new DriveFailure("invalid", 400);
    html = html.slice(0, first) + edit.new_string + html.slice(first + edit.old_string.length);
  }
  return html;
}

export function registerScreensReadTools(
  server: McpServer,
  deps: ScreensMcpDeps,
  caller: DriveCaller,
  helpers: ScreensReadHelpers,
): void {
  const { sql, blobs, publicUrl } = deps;
  const { run } = helpers;
  const shots = shotsOf(deps);

  server.registerTool(
    "screens_open",
    {
      title: "Open a Screens file",
      description:
        "Opens a Screens file (a product's canvas) or one of its proposals: sections in order, every screen with its number, official and latest version, the open proposals, the shared parts and the comments that mention you and still wait for your answer. Pass a proposal's id to see the file as that proposal draws it, with each screen's version in the proposal. Start here before drawing, and answer what is pending first.",
      inputSchema: {
        fileId: DriveId.describe("The id of a Screens file or of one of its proposals."),
        section: z
          .string()
          .max(200)
          .optional()
          .describe(
            `A section's key or name. In a file with more than ${bigFileScreens} screens, the other sections list only screen keys.`,
          ),
      },
      annotations: readOnly,
    },
    async ({ fileId, section }) =>
      run(async () => {
        const file = await getScreensFile(sql, caller, fileId);
        const wanted = section?.trim().toLowerCase() ?? null;
        const chosen =
          wanted === null
            ? null
            : (file.sections.find((entry) => entry.key === wanted || entry.name.toLowerCase() === wanted) ?? null);
        if (wanted !== null && chosen === null) throw new DriveFailure("not_found", 404);
        const inFull = (screen: { section: string }) =>
          chosen === null ? file.screens.length <= bigFileScreens : screen.section === chosen.key;
        const [parts, mentions] = await Promise.all([listParts(sql, caller, fileId), pendingMentions(sql, caller)]);
        const here = new Set([file.fileId, ...file.openProposals.map((proposal) => proposal.id)]);
        return {
          title: file.item.title,
          link: fileLink(publicUrl, file.fileId),
          fileId: file.fileId,
          proposal: file.proposal,
          canDraw: file.canDraw,
          sections: file.sections,
          screens: file.screens.map((screen) =>
            inFull(screen)
              ? {
                  key: screen.key,
                  number: screen.number,
                  name: screen.name,
                  section: screen.section,
                  route: screen.route,
                  variantOf: screen.variantOf,
                  replaces: screen.replaces,
                  official: screen.officialVersion,
                  latest: screen.latestVersion,
                  ...(typeof screen.proposalVersion === "number" ? { inProposal: screen.proposalVersion } : {}),
                }
              : { key: screen.key, number: screen.number, section: screen.section },
          ),
          ...(file.screens.length > bigFileScreens && wanted === null
            ? { next: "This file is big: call screens_open again with a section to see its screens in full." }
            : {}),
          openProposals: file.openProposals.map((proposal) => ({
            id: proposal.id,
            key: proposal.key,
            title: proposal.title,
            status: proposal.status,
            screens: proposal.screens,
          })),
          parts: parts.parts,
          outdated: outdatedScreens(await partUsageOfFile(sql, file.fileId)),
          pending: mentions.mentions
            .filter((mention) => here.has(mention.item.id))
            .map((mention) => ({
              itemId: mention.item.id,
              commentId: mention.comment.id,
              threadId: mention.threadId,
              screen: mention.comment.screen ?? null,
              body: mention.comment.body,
            })),
        };
      }),
  );

  server.registerTool(
    "screens_read_screen",
    {
      title: "Read a screen",
      description:
        "Reads one screen of a Screens file: its HTML at a version (the official one, or the latest when nothing is official), its versions with who drew each, the links to and from it, and the comments and notes pinned to it.",
      inputSchema: {
        fileId: DriveId,
        screen: ScreenKey,
        version: z.number().int().positive().optional(),
      },
      annotations: readOnly,
    },
    async ({ fileId, screen, version }) => {
      let shown = null as number | null;
      let pictured: { id: string; item: string; author: string; files: string[] }[] = [];
      const result = await run(async () => {
        const detail = await getScreen(sql, caller, fileId, screen);
        const number = version ?? detail.officialVersion ?? detail.latestVersion;
        shown = number;
        const html = await blobText((await readScreenAsset(sql, blobs, caller, fileId, screen, number, "html")).body);
        const [links, notes] = await Promise.all([
          listLinks(sql, caller, fileId),
          viewerNotesOf(sql, caller, fileId, screen),
        ]);
        pictured = notes.flatMap((note) =>
          note.images?.length
            ? [{ id: note.id, item: note.item, author: note.author, files: note.images.map((image) => image.file) }]
            : [],
        );
        return {
          screen: { ...detail, versions: undefined },
          version: number,
          html,
          versions: detail.versions.map((entry) => ({
            number: entry.number,
            proposalId: entry.proposalId,
            by: entry.author?.name ?? null,
            madeBy: entry.madeBy,
            at: entry.createdAt,
            width: entry.width,
            height: entry.height,
            parts: entry.parts,
          })),
          links: {
            leadsTo: links.links.filter((link) => link.from === screen),
            comesFrom: links.links.filter((link) => link.to === screen),
          },
          comments: notes.map((note) => ({
            id: note.id,
            kind: note.kind === "annotation" ? "note" : "comment",
            category: note.category ?? null,
            by: note.author,
            text: note.text,
            replyTo: note.replyTo,
            version: note.version,
            els: note.els ?? (note.el ? [note.el] : null),
            at: note.at,
            resolved: note.resolved ?? null,
          })),
        };
      });
      const number = shown;
      if (number === null) return result;
      return withPicture(result, async () => {
        const shot = await shots.asset(caller, fileId, screen, number, "shot").catch(() => null);
        const content: CallToolResult["content"] = [
          shot
            ? pictureOf(new Uint8Array(await new Response(shot.body).arrayBuffer()))
            : { type: "text", text: noShot },
        ];
        const wanted = pictured.flatMap((note) => note.files.map((name, position) => ({ note, position, name })));
        for (const entry of wanted.slice(0, maxCommentPictures)) {
          const image = await readCommentImage(
            sql,
            blobs,
            caller,
            entry.note.item,
            entry.note.id,
            entry.position,
          ).catch(() => null);
          if (!image) continue;
          content.push({
            type: "text",
            text: `Image ${entry.position + 1} attached by ${entry.note.author} to comment ${entry.note.id}:`,
          });
          content.push({
            type: "image",
            data: Buffer.from(await new Response(image.blob.body).arrayBuffer()).toString("base64"),
            mimeType: image.mediaType,
          });
        }
        if (wanted.length > maxCommentPictures) {
          content.push({ type: "text", text: `${wanted.length - maxCommentPictures} more images are attached.` });
        }
        return content;
      });
    },
  );

  server.registerTool(
    "screens_read_part",
    {
      title: "Read a shared part",
      description:
        "Reads a shared part (sb-part) of a Screens file at its newest version or at the one asked, with its versions.",
      inputSchema: { fileId: DriveId, name: ScreenKey, version: z.number().int().positive().optional() },
      annotations: readOnly,
    },
    async ({ fileId, name, version }) => run(() => readPart(sql, blobs, caller, fileId, name, version)),
  );

  server.registerTool(
    "screens_proposals",
    {
      title: "List proposals",
      description:
        "Lists every proposal of a Screens file with its status (draft, in-review, decided, delivered, closed) and how many screens it drew and approved.",
      inputSchema: { fileId: DriveId },
      annotations: readOnly,
    },
    async ({ fileId }) => run(() => listProposals(sql, caller, fileId)),
  );

  server.registerTool(
    "screens_composed_html",
    {
      title: "Get a screen ready to render",
      description:
        "Returns a screen version as a full HTML document, with the file's head and the shared parts it shows. Render it to check how the screen looks.",
      inputSchema: { fileId: DriveId, screen: ScreenKey, version: z.number().int().positive() },
      annotations: readOnly,
    },
    async ({ fileId, screen, version }) =>
      run(async () => ({ html: await composedScreen(sql, blobs, caller, fileId, screen, version) })),
  );

  server.registerTool(
    "screens_screenshot",
    {
      title: "See a screen's picture",
      description:
        "See how something looks. With screen: the screenshot of a screen version (the official one, or the latest when nothing is official) at its own size, or at phone width with mobile, or the whole page height with fullPage. With page: a picture of a board (or part of it) drawn exactly as people see it: pass section (a section id), near [x, y, w, h], ids (items to frame) or find (text) to frame one part; without them the whole board. Take one after a big screens_write_board change and fix overlaps, cut text or crossing lines before you say it is done.",
      inputSchema: {
        fileId: DriveId,
        screen: ScreenKey.optional().describe("The screen's key; leave it out when you pass page."),
        version: z.number().int().positive().optional(),
        mobile: z.boolean().optional(),
        fullPage: z.boolean().optional(),
        ...boardShotFields,
      },
      annotations: readOnly,
    },
    async ({ fileId, screen, version, mobile, fullPage, page, section, near, ids, find }) => {
      if (page) return boardShotAnswer(deps, shots, caller, fileId, page, { section, near, ids, find });
      if (!screen) {
        return {
          content: [{ type: "text", text: "Pass screen to see a screen, or page to see a board." }],
          isError: true,
        };
      }
      try {
        const detail = await getScreen(sql, caller, fileId, screen);
        const number = version ?? detail.officialVersion ?? detail.latestVersion;
        const facts = {
          type: "text" as const,
          text: JSON.stringify({ screen, version: number, mobile: mobile ?? false }),
        };
        if (mobile || fullPage) {
          const capture = await shots.capture(caller, fileId, screen, number, {
            ...(mobile ? { mobile } : {}),
            ...(fullPage ? { fullPage } : {}),
          });
          return { content: [facts, ...capturedContent(capture)] };
        }
        const shot = await shots.asset(caller, fileId, screen, number, "shot");
        return { content: [facts, pictureOf(new Uint8Array(await new Response(shot.body).arrayBuffer()))] };
      } catch (error) {
        if (error instanceof DriveFailure && error.code === "not_found" && shots.canRender) {
          return { content: [{ type: "text", text: "Not found, or you cannot open it." }], isError: true };
        }
        return { content: [{ type: "text", text: noShot }], isError: true };
      }
    },
  );

  server.registerTool(
    "screens_read_proposal",
    {
      title: "Read a proposal",
      description:
        "Reads one proposal of a Screens file: its title and status, every screen it drew with the version in the proposal and whether that version is approved, and the comments and notes on each of those screens.",
      inputSchema: { proposalId: DriveId },
      annotations: readOnly,
    },
    async ({ proposalId }) =>
      run(async () => {
        const file = await getScreensFile(sql, caller, proposalId);
        if (!file.proposal) throw new DriveFailure("invalid", 400);
        const drawn = file.screens.filter((screen) => typeof screen.proposalVersion === "number");
        const notes = await Promise.all(drawn.map((screen) => viewerNotesOf(sql, caller, proposalId, screen.key)));
        return {
          title: file.item.title,
          link: fileLink(publicUrl, proposalId),
          proposal: file.proposal,
          fileId: file.fileId,
          screens: drawn.map((screen, index) => ({
            key: screen.key,
            number: screen.number,
            name: screen.name,
            section: screen.section,
            version: screen.proposalVersion,
            official: screen.officialVersion,
            approved: screen.officialVersion !== null && screen.officialVersion === screen.proposalVersion,
            comments: (notes[index] ?? []).map((note) => ({
              id: note.id,
              kind: note.kind === "annotation" ? "note" : "comment",
              by: note.author,
              text: note.text,
              replyTo: note.replyTo,
              version: note.version,
              els: note.els ?? (note.el ? [note.el] : null),
              resolved: note.resolved ?? null,
            })),
          })),
        };
      }),
  );

  server.registerTool(
    "screens_inspect_screen",
    {
      title: "Measure a screen",
      description:
        "Measures a screen the way the browser renders it. Without el: the design tokens it uses with their values, its colors and type scale by frequency, and every data-el piece with its box. With el (a data-el name or a CSS selector): that piece's computed styles, the tokens and CSS rules behind it, its text and its children. Use it to copy the exact look of an existing screen before drawing a new one.",
      inputSchema: {
        fileId: DriveId,
        screen: ScreenKey,
        version: z.number().int().positive().optional(),
        el: z.string().min(1).max(300).optional(),
      },
      annotations: readOnly,
    },
    async ({ fileId, screen, version, el }) =>
      run(async () => {
        const detail = await getScreen(sql, caller, fileId, screen);
        const number = version ?? detail.officialVersion ?? detail.latestVersion;
        return { screen, version: number, ...(await shots.inspect(caller, fileId, screen, number, el ?? null)) };
      }),
  );

  server.registerTool(
    "screens_find_screens",
    {
      title: "Find similar screens",
      description:
        "Finds the screens of this file that look like what you are about to draw: by words (what the screen shows, its route, the names of its pieces) or like another screen. Returns the best matches with their section, route, pieces and a line of their text. Read or inspect the closest one before drawing, so the new screen looks like its neighbors.",
      inputSchema: {
        fileId: DriveId,
        query: z.string().max(500).optional(),
        like: ScreenKey.optional(),
        limit: z.number().int().positive().max(20).optional(),
      },
      annotations: readOnly,
    },
    async ({ fileId, query, like, limit }) =>
      run(async () => ({ matches: await searchScreens(sql, blobs, caller, fileId, { query, like, limit }) })),
  );

  server.registerTool(
    "screens_pending_mentions",
    {
      title: "Mentions waiting for you",
      description:
        "Lists the comments that mention you and still have no answer from you in their thread, with the item, the screen and the piece they are pinned to, and the screen comments that call the agents with @claude (or with @ and the chat's name you pass as handle) and no AI has answered yet. Answer each one, then reply in its thread.",
      inputSchema: {
        handle: DriveChatHandle.optional().describe(
          "A chat's name, for comments that call it as @name. Defaults to claude.",
        ),
      },
      annotations: readOnly,
    },
    async ({ handle }) =>
      run(async () => {
        const pending = await pendingMentions(sql, caller, handle);
        return pending.mentions.map((mention) => ({
          item: { ...mention.item, link: fileLink(publicUrl, mention.item.id) },
          threadId: mention.threadId,
          commentId: mention.comment.id,
          author: mention.comment.author?.name ?? mention.comment.author?.email ?? null,
          body: mention.comment.body,
          screen: mention.comment.screen ?? null,
          createdAt: mention.comment.createdAt,
        }));
      }),
  );

  registerScreensCanvasReadTools(server, deps, caller, helpers);
}

export function registerScreensWriteTools(
  server: McpServer,
  deps: ScreensMcpDeps,
  caller: DriveCaller,
  helpers: ScreensWriteHelpers,
): void {
  const { sql, blobs, publicUrl } = deps;
  const { gated, gate, madeBy } = helpers;
  const ask = (
    tool: DriveAppWriteSummary["tool"],
    args: Record<string, unknown>,
    summary: Omit<DriveAppWriteSummary, "tool" | "audience">,
  ) =>
    gate(tool, args, async () => {
      const target = [args.proposalId, args.fileId, args.itemId, args.parentId].find(
        (value): value is string => typeof value === "string",
      );
      return { ...summary, audience: target ? await audienceOf(sql, target) : onlyTheCaller };
    });
  const shots = shotsOf(deps);
  const title = async (id: string) => clip((await getItem(sql, caller, id)).title);

  server.registerTool(
    "screens_create_file",
    {
      title: "Create a Screens file",
      description:
        "Creates a Screens file (a product's canvas) in a folder. headHtml holds the fonts and CSS variables every screen gets. copyFrom starts it with the head, sections and shared parts of another Screens file the person can open, without its screens.",
      inputSchema: {
        title: DriveTitle,
        parentId: DriveId.optional(),
        headHtml: z.string().max(maxScreensHeadChars).optional(),
        copyFrom: DriveId.optional(),
        approvalId: approvalField,
      },
      annotations: writeTool,
    },
    async (args) =>
      gated(async () => {
        await ask("create_screens", args, {
          title: clip(args.title),
          folder: args.parentId ? await title(args.parentId) : null,
          bytes: null,
          preview: "",
        });
        const file = await createScreensFile(sql, caller, {
          title: args.title,
          parentId: args.parentId ?? null,
          ...(args.headHtml !== undefined ? { headHtml: args.headHtml } : {}),
          ...(args.copyFrom !== undefined ? { copyFrom: args.copyFrom } : {}),
        });
        return { id: file.item.id, link: fileLink(publicUrl, file.item.id) };
      }),
  );

  server.registerTool(
    "screens_create_proposal",
    {
      title: "Open a proposal",
      description:
        "Opens a proposal in a Screens file, as a draft. Its title is the question it answers. Draw in it by passing its id to screens_write_screen.",
      inputSchema: { fileId: DriveId, title: DriveTitle, key: ScreenKey.optional(), approvalId: approvalField },
      annotations: writeTool,
    },
    async (args) =>
      gated(async () => {
        await ask("create_proposal", args, {
          title: clip(args.title),
          folder: await title(args.fileId),
          bytes: null,
          preview: "",
        });
        const proposal = await createProposal(sql, caller, args.fileId, {
          title: args.title,
          ...(args.key ? { key: args.key } : {}),
        });
        return { id: proposal.item.id, key: proposal.proposal?.key, link: fileLink(publicUrl, proposal.item.id) };
      }),
  );

  server.registerTool(
    "screens_write_screen",
    {
      title: "Draw a screen",
      description:
        "Draws a new screen, or a new version of one, inside a proposal (pass the proposal's id as fileId) or straight in the file. Write plain HTML; the file's head is added around it and every <sb-part name> stays linked to that part. Give every piece people may comment on a stable data-el. New screens need name and section. To change a few lines of the latest version, pass edits instead of html. To fix your own latest draft in a proposal before anyone commented on it, pass amend so the broken try does not stay in the history.",
      inputSchema: {
        fileId: DriveId,
        screen: ScreenKey.optional(),
        name: ScreenName.optional(),
        section: ScreenName.optional(),
        route: ScreenRoute.optional(),
        variantOf: ScreenKey.optional(),
        replaces: ScreenKey.optional(),
        after: z.union([ScreenKey, z.literal("start")]).optional(),
        html: z.string().min(1).max(maxScreenHtmlChars).optional(),
        htmlBlob: htmlBlobField,
        edits: z.array(Edit).min(1).max(50).optional(),
        width: ScreenSide.optional(),
        height: ScreenSide.optional(),
        amend: z.boolean().optional(),
        approvalId: approvalField,
      },
      annotations: writeTool,
    },
    async (args) => {
      let drawn = null as { key: string; version: number } | null;
      const result = await gated(async () => {
        const given = [args.html, args.edits, args.htmlBlob].filter((value) => value !== undefined).length;
        if (given !== 1) throw new DriveFailure("invalid", 400);
        const file = await getScreensFile(sql, caller, args.fileId);
        const existing = args.screen ? file.screens.find((screen) => screen.key === args.screen) : undefined;
        let html = args.htmlBlob ? await uploadedHtml(sql, blobs, caller, args.htmlBlob) : args.html;
        if (args.edits) {
          if (!existing) throw new DriveFailure("not_found", 404);
          const source = await blobText(
            (await readScreenAsset(sql, blobs, caller, args.fileId, existing.key, existing.latestVersion, "html")).body,
          );
          html = applyEdits(source, args.edits);
        }
        if (html === undefined) throw new DriveFailure("invalid", 400);
        await ask("write_screen", args, {
          title: clip(existing?.name ?? args.name ?? args.screen ?? ""),
          folder: await title(file.fileId),
          bytes: new TextEncoder().encode(html).byteLength,
          preview: preview(html),
        });
        const input = {
          html,
          ...(args.width ? { width: args.width } : {}),
          ...(args.height ? { height: args.height } : {}),
          ...(madeBy ? { madeBy } : {}),
        };
        const saved = existing
          ? await addScreenVersion(sql, blobs, caller, args.fileId, existing.key, {
              ...input,
              ...(args.amend ? { amend: true } : {}),
            }).catch((error: unknown) => {
              if (!args.amend || !(error instanceof DriveFailure) || error.code === "not_found") throw error;
              const refusal = new DriveFailure(error.code, error.status);
              refusal.message =
                "Only the latest version of a screen, drawn in this proposal, not official and without comments, can be amended. Draw a new version instead.";
              throw refusal;
            })
          : await (async () => {
              if (!args.name || !args.section) throw new DriveFailure("invalid", 400);
              return createScreen(sql, blobs, caller, args.fileId, {
                ...input,
                name: args.name,
                section: args.section,
                ...(args.screen ? { key: args.screen } : {}),
                ...(args.route ? { route: args.route } : {}),
                ...(args.variantOf ? { variantOf: args.variantOf } : {}),
                ...(args.replaces ? { replaces: args.replaces } : {}),
                ...(args.after ? { after: args.after } : {}),
              });
            })();
        drawn = { key: saved.key, version: saved.latestVersion };
        return {
          screen: saved.key,
          number: saved.number,
          version: saved.latestVersion,
          link: `${fileLink(publicUrl, args.fileId)}#${saved.key}/v${saved.latestVersion}`,
        };
      });
      const done = drawn;
      if (!done) return result;
      return withPicture(result, async () =>
        capturedContent(await shots.capture(caller, args.fileId, done.key, done.version)),
      );
    },
  );

  server.registerTool(
    "screens_write_part",
    {
      title: "Change a shared part",
      description:
        "Writes a new version of a shared part (sb-part) of a Screens file. Screens in proposals show it at once; official screens keep the version they were approved with.",
      inputSchema: {
        fileId: DriveId,
        name: ScreenKey,
        html: z.string().min(1).max(maxScreenPartChars).optional(),
        htmlBlob: htmlBlobField,
        note: z.string().trim().min(1).max(500).optional(),
        approvalId: approvalField,
      },
      annotations: writeTool,
    },
    async (args) =>
      gated(async () => {
        if ((args.html === undefined) === (args.htmlBlob === undefined)) throw new DriveFailure("invalid", 400);
        const html = args.html ?? (await uploadedHtml(sql, blobs, caller, args.htmlBlob ?? { sha256: "", size: 0 }));
        await ask("write_part", args, {
          title: clip(args.name),
          folder: await title(args.fileId),
          bytes: new TextEncoder().encode(html).byteLength,
          preview: preview(html),
        });
        const part = await writePart(sql, blobs, caller, args.fileId, args.name, {
          html,
          ...(args.note ? { note: args.note } : {}),
        });
        return { name: part.name, version: part.version };
      }),
  );

  server.registerTool(
    "screens_link",
    {
      title: "Link two screens",
      description:
        "Records that a piece (data-el) of one screen leads to another screen, for the flow map and the presentation. Pass remove to delete a link.",
      inputSchema: {
        fileId: DriveId,
        from: ScreenKey,
        to: ScreenKey,
        el: z.string().trim().min(1).max(120).optional(),
        label: z.string().trim().min(1).max(200).optional(),
        remove: z.boolean().optional(),
        approvalId: approvalField,
      },
      annotations: writeTool,
    },
    async (args) =>
      gated(async () => {
        await ask("link_screens", args, {
          title: clip(`${args.from} → ${args.to}`),
          folder: await title(args.fileId),
          bytes: null,
          preview: preview(args.label ?? ""),
        });
        const links = await linkScreens(sql, caller, args.fileId, {
          from: args.from,
          to: args.to,
          ...(args.el ? { el: args.el } : {}),
          ...(args.label ? { label: args.label } : {}),
          ...(args.remove ? { remove: true } : {}),
        });
        return { links: links.links.filter((link) => link.from === args.from) };
      }),
  );

  server.registerTool(
    "screens_comment",
    {
      title: "Comment on a screen",
      description:
        "Comments on a screen of a Screens file or proposal, pinned to a version and optionally to pieces (data-el), or replies in a thread with parentId. kind note leaves a note beside the screen (why a choice was made, a risk, a source) that never waits for an answer.",
      inputSchema: {
        itemId: DriveId.describe("The Screens file or proposal the comment belongs to."),
        body: z.string().trim().min(1).max(maxDriveCommentChars),
        parentId: DriveId.optional(),
        screen: ScreenKey.optional(),
        version: z.number().int().positive().optional(),
        els: z.array(z.string().trim().min(1).max(120)).min(1).max(20).optional(),
        kind: z.enum(["comment", "note"]).optional(),
        category: z.string().trim().min(1).max(40).optional(),
        mentions: z.array(DriveId).max(20).optional(),
        approvalId: approvalField,
      },
      annotations: writeTool,
    },
    async (args) =>
      gated(async () => {
        const itemTitle = await title(args.itemId);
        await ask(args.kind === "note" ? "annotate" : "comment", args, {
          title: itemTitle,
          folder: null,
          bytes: null,
          preview: preview(args.body),
        });
        let version = args.version;
        if (args.screen && version === undefined)
          version = (await getScreen(sql, caller, args.itemId, args.screen)).latestVersion;
        const comment = await addComment(
          sql,
          caller,
          args.itemId,
          {
            body: args.body,
            parentId: args.parentId ?? null,
            ...(args.screen && version
              ? { screen: { screen: args.screen, version, ...(args.els ? { els: args.els } : {}) } }
              : {}),
            ...(args.kind === "note"
              ? { kind: "note" as const, ...(args.category ? { category: args.category } : {}) }
              : {}),
            ...(args.mentions ? { mentions: args.mentions } : {}),
          },
          deps.notifier ?? silentNotifier,
        );
        return { id: comment.id };
      }),
  );

  server.registerTool(
    "screens_resolve",
    {
      title: "Resolve a conversation",
      description:
        "Marks a comment thread on a screen as resolved once its change is made, or reopens it. Never resolve a thread that only asked a question.",
      inputSchema: { itemId: DriveId, commentId: DriveId, reopen: z.boolean().optional(), approvalId: approvalField },
      annotations: writeTool,
    },
    async (args) =>
      gated(async () => {
        await ask("resolve", args, { title: await title(args.itemId), folder: null, bytes: null, preview: "" });
        const comment = await resolveComment(sql, caller, args.itemId, args.commentId, args.reopen === true);
        return { id: comment.id, resolved: comment.resolved ?? null };
      }),
  );

  server.registerTool(
    "screens_approve",
    {
      title: "Approve a proposal",
      description:
        "Approves a proposal, or one screen of it: the proposal's latest version of each screen becomes official in the file, and a screen that replaces another retires it. When every screen is approved the proposal becomes delivered. Approve only what is live in the product or what a person asked to approve, and say why in reason.",
      inputSchema: {
        proposalId: DriveId,
        screen: ScreenKey.optional(),
        reason: ScreenReason.optional(),
        approvalId: approvalField,
      },
      annotations: { ...writeTool, destructiveHint: true },
    },
    async (args) =>
      gated(async () => {
        await ask("approve", args, {
          title: await title(args.proposalId),
          folder: null,
          bytes: null,
          preview: preview(args.reason ?? ""),
        });
        const file = await approveProposal(sql, caller, args.proposalId, {
          ...(args.screen ? { screen: args.screen } : {}),
          ...(args.reason ? { reason: args.reason } : {}),
        });
        return { proposal: file.proposal };
      }),
  );

  server.registerTool(
    "screens_archive",
    {
      title: "Archive or restore a proposal",
      description:
        "Archives a proposal nobody is going to build. It becomes closed and stays in the history with its versions. With restore, brings an archived proposal back to review.",
      inputSchema: {
        proposalId: DriveId,
        reason: ScreenReason.optional(),
        restore: z.boolean().optional(),
        approvalId: approvalField,
      },
      annotations: writeTool,
    },
    async (args) =>
      gated(async () => {
        await ask("archive", args, {
          title: await title(args.proposalId),
          folder: null,
          bytes: null,
          preview: preview(args.reason ?? ""),
        });
        const file = args.restore
          ? await restoreProposal(sql, caller, args.proposalId)
          : await archiveProposal(sql, caller, args.proposalId, args.reason);
        return { proposal: file.proposal };
      }),
  );

  server.registerTool(
    "screens_reopen",
    {
      title: "Undo an approval",
      description:
        "Undoes the approval of a proposal, or of one of its screens: the screen goes back to the official version it had before, a screen it had replaced comes back, and the proposal returns to review. Use it when something was approved by mistake or did not ship.",
      inputSchema: {
        proposalId: DriveId,
        screen: ScreenKey.optional(),
        reason: ScreenReason.optional(),
        approvalId: approvalField,
      },
      annotations: writeTool,
    },
    async (args) =>
      gated(async () => {
        await ask("reopen", args, {
          title: await title(args.proposalId),
          folder: null,
          bytes: null,
          preview: preview(args.reason ?? args.screen ?? ""),
        });
        const file = await reopenProposal(sql, caller, args.proposalId, {
          ...(args.screen ? { screen: args.screen } : {}),
          ...(args.reason ? { reason: args.reason } : {}),
        });
        return { proposal: file.proposal };
      }),
  );

  server.registerTool(
    "screens_update_parts",
    {
      title: "Bring an official screen up to date with its parts",
      description:
        "Official screens keep the shared part versions they were approved with, so a part that changed leaves them waiting (outdated in screens_open). When the change is live, call this on each waiting official screen with the PR in reason, and it shows the newest parts. With keep, the screen keeps its versions and stops waiting.",
      inputSchema: {
        fileId: DriveId,
        screen: ScreenKey,
        reason: ScreenReason.optional(),
        keep: z.boolean().optional(),
        approvalId: approvalField,
      },
      annotations: writeTool,
    },
    async (args) =>
      gated(async () => {
        await ask("update_parts", args, {
          title: clip(args.screen),
          folder: await title(args.fileId),
          bytes: null,
          preview: preview(args.reason ?? (args.keep ? "keep" : "")),
        });
        return args.keep
          ? keepOfficialParts(sql, caller, args.fileId, args.screen)
          : updateOfficialParts(sql, caller, args.fileId, args.screen, args.reason);
      }),
  );

  server.registerTool(
    "screens_link_part_copies",
    {
      title: "Link pasted copies of a part",
      description:
        "Screens drawn before a part existed carry pasted copies of its HTML. This finds them in the official and latest version of every screen and, unless dryRun, turns each copy into a link to the part, without changing how any screen looks. Run it with dryRun first and tell the person how many screens it would touch.",
      inputSchema: { fileId: DriveId, part: ScreenKey, dryRun: z.boolean().optional(), approvalId: approvalField },
      annotations: writeTool,
    },
    async (args) =>
      gated(async () => {
        if (!args.dryRun) {
          await ask("link_part_copies", args, {
            title: clip(args.part),
            folder: await title(args.fileId),
            bytes: null,
            preview: "",
          });
        }
        return linkPartCopies(sql, blobs, caller, args.fileId, args.part, args.dryRun ?? false);
      }),
  );

  server.registerTool(
    "screens_remove_note",
    {
      title: "Remove a note",
      description:
        "Removes a note left beside a screen (one made with screens_comment and kind note) when it is no longer true. Pass the item the note is on (the file or the proposal) and the note's id.",
      inputSchema: { itemId: DriveId, noteId: DriveId, approvalId: approvalField },
      annotations: writeTool,
    },
    async (args) =>
      gated(async () => {
        await ask("remove_note", args, {
          title: await title(args.itemId),
          folder: null,
          bytes: null,
          preview: "",
        });
        await removeNote(sql, caller, args.itemId, args.noteId);
        return { removed: args.noteId };
      }),
  );

  server.registerTool(
    "screens_archive_screen",
    {
      title: "Archive or restore a screen",
      description:
        "Archives one screen of a Screens file that is not in the product and nobody is building, with the reason, or brings an archived screen back with restore. Nothing is deleted: archived screens stay in the file's history. Pass the file's id, not a proposal's.",
      inputSchema: {
        fileId: DriveId,
        screen: ScreenKey,
        reason: ScreenReason.optional(),
        restore: z.boolean().optional(),
        approvalId: approvalField,
      },
      annotations: writeTool,
    },
    async (args) =>
      gated(async () => {
        await ask("archive_screen", args, {
          title: clip(args.screen),
          folder: await title(args.fileId),
          bytes: null,
          preview: preview(args.reason ?? ""),
        });
        const screen = args.restore
          ? await restoreScreen(sql, caller, args.fileId, args.screen)
          : await archiveScreen(sql, caller, args.fileId, args.screen, args.reason);
        return { screen: screen.key, number: screen.number, archived: screen.archived !== null };
      }),
  );

  server.registerTool(
    "screens_arrange",
    {
      title: "Arrange the canvas",
      description:
        "Puts sections in order and each section's screens in the order of the flow. Listing one section reorders only that section; screen numbers never change.",
      inputSchema: {
        fileId: DriveId,
        sections: z
          .array(
            z.object({ key: ScreenKey.optional(), name: ScreenName, screens: z.array(ScreenKey).max(5_000) }).strict(),
          )
          .min(1)
          .max(200),
        approvalId: approvalField,
      },
      annotations: writeTool,
    },
    async (args) =>
      gated(async () => {
        await ask("arrange", args, {
          title: await title(args.fileId),
          folder: null,
          bytes: null,
          preview: preview(args.sections.map((section) => section.name).join(", ")),
        });
        const file = await arrangeScreens(sql, caller, args.fileId, { sections: args.sections });
        return { sections: file.sections };
      }),
  );

  registerScreensCanvasWriteTools(server, deps, caller, helpers);
}
