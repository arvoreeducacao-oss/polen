import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import {
  DriveAppApprovalId,
  DriveId,
  ScreenGuideEdit,
  ScreenPageName,
  maxScreenBoardOps,
  maxScreenGuideChangeChars,
  maxScreenGuideChars,
  maxScreenGuideEdits,
  type DriveAppWriteSummary,
  type DriveVersionMadeBy,
} from "@polen/shared";
import type { Sql } from "@polen/service";
import type { DriveCaller } from "./auth.ts";
import { DriveFailure, getItem } from "./items.ts";
import { audienceOf } from "./readers.ts";
import type { BlobStore } from "./blob-store.ts";
import { BoardOpsError, boardSummary, listBoards, writeBoard } from "./screen-boards.ts";
import { boardShot } from "./screen-board-shot.ts";
import type { ScreenShots } from "./screen-shots.ts";
import { readGuide, writeGuide } from "./screen-guide.ts";
import { createPage } from "./screen-pages.ts";
import { BOARD_TYPES } from "@arvoreeducacao/screenbook/viewer-beta/board-model.js";

type ToolWork = (work: () => Promise<unknown>) => Promise<CallToolResult>;

type Gate = (
  tool: DriveAppWriteSummary["tool"],
  args: Record<string, unknown>,
  describe: () => Promise<Omit<DriveAppWriteSummary, "tool">>,
) => Promise<void>;

export type ScreensCanvasDeps = { sql: Sql; blobs: BlobStore };

const approvalField = DriveAppApprovalId.optional().describe(
  "Only when a save asked for approval: the approvalId it gave, after the person allowed it.",
);

const readOnly = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const writeTool = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };

const boardRef = z.string().trim().min(1).max(120).describe("The board's page key or name, from screens_read_board.");

function preview(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, 400);
}

class ToolExplanation extends Error {}

async function explained(wrap: ToolWork, work: () => Promise<unknown>): Promise<CallToolResult> {
  const said: { text: string | null } = { text: null };
  const result = await wrap(async () => {
    try {
      return await work();
    } catch (error) {
      if (error instanceof BoardOpsError || error instanceof ToolExplanation) said.text = error.message;
      throw error;
    }
  });
  return said.text === null ? result : { content: [{ type: "text", text: said.text }], isError: true };
}

const opsHelp =
  "Change a board with a list of ops, applied in order, one call at a time, so people editing the same board at once never lose a change. Ops:\n" +
  "- add: { op: 'add', ref?, item: { type, x?, y?, w?, h?, ... } }. Leave x and y out and items are laid in rows to the right of what is on the board. ref names the new item so later ops in the same call can use it in from, to, id or ids. Types and fields:\n" +
  "  sticky: text, color, size?, bold? (a 200x200 note; its text shrinks to fit)\n" +
  "  shape: shape, text inside, color, size?, bold?, align? (center|left). Shapes: rect, rounded, ellipse, diamond, triangle, triangle-down, parallelogram, trapezoid, hexagon, pentagon, octagon, star, plus, arrow-right, arrow-left, chevron, speech (speech bubble), shield, cylinder (database), document, documents (several documents), process (predefined process), manual-input, storage (internal storage), junction (summing junction), or\n" +
  "  text: loose text; text, color, size (px), bold?, align? (left|center)\n" +
  "  Text in sticky, shape and text items takes light markup, drawn as rich text: a line starting with '- ' is a bullet, '1. ' a numbered item, **bold**, *italic*, ~~strike~~, [label](https://...) a link (a bare https URL becomes a link too).\n" +
  "  code: a code block; text = the code, lang (plain|javascript|typescript|python|sql|json|html|css|bash|elixir|ruby|go|java|kotlin|swift|rust|php|c|cpp|csharp|yaml|markdown|graphql; aliases like ts, py, ex, sh work), w? (default 480). Its height follows the code, so leave h out.\n" +
  "  connector: from, to (an item id or ref, { id, side: n|s|e|w } to pin the side it leaves or enters, or { x, y }), text = label, style (straight|elbow|curved, default straight), dash (solid|dashed), start and end (none|arrow; end defaults to arrow)\n" +
  "  table: rows [[cell, ...], ...] (up to 30 rows by 12 columns), header (default true: first row bold and tinted), widths? (px per column), color = header tint, size?, bold?\n" +
  "  image: image = base64 (PNG, JPEG, WebP or GIF, up to 8 MB; a request carries about 700 KB of base64) or { sha256, size } of a file uploaded first to the Drive's blobs address; text = alt text, always say what the picture shows; w or h alone keeps its proportions. The Drive does not fetch pictures from web addresses.\n" +
  "  link: url (http or https), text = title; a card that opens the link in a new tab\n" +
  "  section: text = name; a titled frame that groups what sits inside it\n" +
  "  stamp: stamp (plus1|heart|check); screen: screen key, version? (a card that opens a real screen); path: points [[x,y],...] relative to x,y, marker: true for highlighter\n" +
  "  Any item takes locked: true, so people cannot move, resize or delete it by mouse or keyboard.\n" +
  "Every op below that takes id also takes ids (a list) or where { type?, color?, shape?, text? (any case, matches the code of a code block too), in? (a section id) } to change many items at once, like recoloring every yellow sticky in a section.\n" +
  "- update: { op: 'update', id | ids | where, set: { any field above } }; set.image replaces an image's picture.\n" +
  "- move: { op: 'move', id | ids | where, x, y } puts the group's top-left there, or { ..., dx, dy } shifts it. A section carries what sits inside it (contents: false moves only the frame).\n" +
  "- duplicate: { op: 'duplicate', id | ids | where, dx?, dy?, ref? } copies items (a section with its contents) and the connectors between them, 40px down and right unless dx/dy say otherwise; copies come back old id -> new id.\n" +
  "- connect: { op: 'connect', from, to, text?, style?, dash?, start?, end? } draws an arrow between two items; it follows them when they move.\n" +
  "- group: { op: 'group', name, ids, color?, x?, y? } makes a section named name and lays those items in a grid inside it. With section: id instead of name, it puts the items into that existing section, below what is there, and grows it.\n" +
  "- fit: { op: 'fit', id, padding? } resizes a section to wrap what sits inside it.\n" +
  "- align: { op: 'align', ids, to: left|center|right|top|middle|bottom }; distribute: { op: 'distribute', ids, axis: x|y, gap? } spaces them evenly (or gap px apart); tidy: { op: 'tidy', ids, columns?, gap?, x?, y? } lays them in a neat grid in reading order.\n" +
  "- replace: { op: 'replace', find, with, ids? | where?, case? } swaps text in every item (and table cell) of the board or of the chosen items; any case unless case: true.\n" +
  "- diagram: { op: 'diagram', mermaid, name?, x?, y?, color?, ref? } draws Mermaid as real board items: flowchart/graph (TD, TB, LR, RL, BT; nodes A[box], A(rounded), A([rounded]), A((circle)), A{decision}, A[(database)], A[/input/], A{{hexagon}}; edges -->, ---, -.->, ==> with |label| or -- label -->; A & B --> C; subgraph ... end becomes a section), sequenceDiagram, stateDiagram-v2, erDiagram, gantt and mindmap. name wraps the drawing in a section (ref names it); color tints its shapes; item refs come back in refs. Other Mermaid types are refused.\n" +
  "- delete: { op: 'delete', id | ids | where } (connectors to them go too; a section's contents stay unless contents: true); front / back: { op, id | ids } changes stacking.\n" +
  "Colors for sticky, shape, section and table: yellow, orange, pink, violet, blue, teal, green, gray; for text, connector and path: ink, red, orange, green, blue, violet. For a flowchart, prefer the diagram op. By hand, draw one shape per step about 260px apart (rounded for start and end, diamond for a decision, rect for a screen or action, cylinder for data, parallelogram for input) and connect them with style elbow; label decision branches. To turn a flow into real screens, draw them with screens_write_screen in one proposal, then add screen cards next to the steps.";

export const boardShotFields = {
  page: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .optional()
    .describe("A board's page key or name, to picture a board instead of a screen."),
  section: z.string().trim().min(1).max(40).optional().describe("With page: frame this section."),
  near: z.array(z.number()).length(4).optional().describe("With page: frame this box [x, y, w, h]."),
  ids: z.array(z.string().min(1).max(40)).max(400).optional().describe("With page: frame these items."),
  find: z.string().trim().min(1).max(200).optional().describe("With page: frame the items whose text has this."),
};

const noBoardShot =
  "No picture: the Drive cannot draw boards right now. Read the board with screens_read_board to check it.";

export async function boardShotAnswer(
  deps: ScreensCanvasDeps,
  shots: ScreenShots,
  caller: DriveCaller,
  fileId: string,
  page: string,
  filter: { section?: string; near?: number[]; ids?: string[]; find?: string },
): Promise<CallToolResult> {
  try {
    const shot = await boardShot(deps.sql, deps.blobs, shots, caller, fileId, page, {
      ...(filter.section ? { section: filter.section } : {}),
      ...(filter.near ? { near: filter.near } : {}),
      ...(filter.ids ? { ids: filter.ids } : {}),
      ...(filter.find ? { where: { text: filter.find } } : {}),
    });
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({ page: shot.page, frame: shot.frame, items: shot.items, picture: shot.picture }),
        },
        { type: "image", data: Buffer.from(shot.png).toString("base64"), mimeType: "image/png" },
      ],
    };
  } catch (error) {
    if (error instanceof BoardOpsError) return { content: [{ type: "text", text: error.message }], isError: true };
    if (error instanceof DriveFailure && error.code === "not_found") {
      return { content: [{ type: "text", text: "Not found, or you cannot open it." }], isError: true };
    }
    return { content: [{ type: "text", text: noBoardShot }], isError: true };
  }
}

export function registerScreensCanvasReadTools(
  server: McpServer,
  deps: ScreensCanvasDeps,
  caller: DriveCaller,
  helpers: { run: ToolWork },
): void {
  const { sql } = deps;
  const { run } = helpers;

  server.registerTool(
    "screens_read_guide",
    {
      title: "Read the product guide",
      description:
        "Reads the guide of a Screens file: what people taught about drawing this product (visual patterns, tone, decisions that were approved, things that were refused), plus what happened on the canvas since it was last changed (approvals, archived options and screens, people's comments on screens an AI drew). Read it before drawing, and fold those lessons into it with screens_write_guide.",
      inputSchema: { fileId: DriveId.describe("The id of a Screens file or of one of its proposals.") },
      annotations: readOnly,
    },
    async ({ fileId }) =>
      run(async () => {
        const guide = await readGuide(sql, caller, fileId);
        return {
          guide: guide.text || "(empty: nobody taught anything yet)",
          version: guide.version,
          updatedBy: guide.updatedBy,
          updatedAt: guide.updatedAt,
          recentChanges: guide.changes.slice(0, 5),
          lessonsSinceUpdate: guide.lessons,
        };
      }),
  );

  server.registerTool(
    "screens_read_board",
    {
      title: "Read a board",
      description:
        "Reads a board (a whiteboard page of a Screens file): its sticky notes, shapes, text, connectors, sections, stamps, drawings, tables, images, links, code blocks and screen cards, each with id, type, box [x, y, w, h], text, color and the id of the smallest section it sits in (in), plus the fields of its type: shape, size, bold, align, locked; a connector's from/to item ids, style, dash, start/end caps and pinned sides (fromSide/toSide); a table's rows and header; an image's stored file (image); a link's url; a code block's lang. Fields at their default are left out. Without page, lists the boards. Big boards come cut to fit: pass section (a section id) or near [x, y, w, h] to read one part, or find (text, any case), type, color or ids to list only the matching items.",
      inputSchema: {
        fileId: DriveId.describe("The id of a Screens file or of one of its proposals."),
        page: boardRef.optional(),
        section: z.string().trim().min(1).max(40).optional().describe("Read only this section and what is inside it."),
        near: z.array(z.number()).length(4).optional().describe("Read only what overlaps this box [x, y, w, h]."),
        find: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .optional()
          .describe("Only items whose text (or table cells) has this, any case."),
        type: z.enum(BOARD_TYPES).optional().describe("Only items of this type."),
        color: z.string().trim().min(1).max(20).optional().describe("Only items of this color."),
        ids: z.array(z.string().min(1).max(40)).max(400).optional().describe("Only these items."),
      },
      annotations: readOnly,
    },
    async ({ fileId, page, section, near, find, type, color, ids }) =>
      explained(run, async () => {
        if (!page) {
          return {
            boards: await listBoards(sql, caller, fileId),
            next: "Call screens_read_board with a page, or screens_create_board to start one.",
          };
        }
        const where =
          find || type || color
            ? { ...(find ? { text: find } : {}), ...(type ? { type } : {}), ...(color ? { color } : {}) }
            : undefined;
        return boardSummary(sql, caller, fileId, page, {
          ...(section ? { section } : {}),
          ...(near ? { near } : {}),
          ...(where ? { where } : {}),
          ...(ids ? { ids } : {}),
        });
      }),
  );
}

export function registerScreensCanvasWriteTools(
  server: McpServer,
  deps: ScreensCanvasDeps,
  caller: DriveCaller,
  helpers: { gated: ToolWork; gate: Gate; madeBy: DriveVersionMadeBy | undefined },
): void {
  const { sql, blobs } = deps;
  const { gated, gate, madeBy } = helpers;
  const title = async (id: string) => (await getItem(sql, caller, id)).title.slice(0, 200);
  const ask = (tool: DriveAppWriteSummary["tool"], args: { fileId: string }, previewText: string) =>
    gate(tool, args, async () => ({
      title: await title(args.fileId),
      folder: null,
      bytes: null,
      preview: preview(previewText),
      audience: await audienceOf(sql, args.fileId),
    }));

  server.registerTool(
    "screens_write_guide",
    {
      title: "Update the product guide",
      description: `Updates the guide of a Screens file, the memory every future drawing reads first. Write short markdown rules under a few headings (## Visual, ## Tone, ## Approved, ## Refused, ## Open), one line each, concrete enough to apply ("cards use radius 12 and the --surface token", "never a colored stripe on one side of a card: refused by Ada on 20/10"). Merge with what is there instead of piling up; keep it under ${maxScreenGuideChars} characters. Pass edits to change a few lines, or text to replace it whole. Say in change what you learned and from whom.`,
      inputSchema: {
        fileId: DriveId,
        text: z.string().max(maxScreenGuideChars).optional().describe("The whole guide, in markdown."),
        edits: z
          .array(ScreenGuideEdit)
          .min(1)
          .max(maxScreenGuideEdits)
          .optional()
          .describe("Replacements in the current guide; each old_string must appear exactly once."),
        change: z
          .string()
          .trim()
          .min(1)
          .max(maxScreenGuideChangeChars)
          .describe("One line: what changed and why, for example learned from Ada's refusal of the side stripe."),
        approvalId: approvalField,
      },
      annotations: writeTool,
    },
    async (args) =>
      explained(gated, async () => {
        if ((args.text === undefined) === (args.edits === undefined)) {
          throw new ToolExplanation("Pass text with the whole guide, or edits, not both.");
        }
        await ask("write_guide", args, args.change);
        try {
          const guide = await writeGuide(sql, caller, args.fileId, {
            ...(args.text !== undefined ? { text: args.text } : {}),
            ...(args.edits ? { edits: args.edits } : {}),
            change: args.change,
            ...(madeBy ? { madeBy } : {}),
          });
          return { saved: true, version: guide.version, length: guide.text.length, updatedAt: guide.updatedAt };
        } catch (error) {
          if (error instanceof DriveFailure && error.code === "invalid" && args.edits) {
            throw new ToolExplanation(
              "Each old_string must appear exactly once in the guide. Read it again and retry.",
            );
          }
          if (error instanceof DriveFailure && error.code === "value_too_large") {
            throw new ToolExplanation(
              `The guide would pass ${maxScreenGuideChars} characters. Merge and cut old lines.`,
            );
          }
          throw error;
        }
      }),
  );

  server.registerTool(
    "screens_create_board",
    {
      title: "Create a board",
      description:
        "Creates a board page in a Screens file: a whiteboard for brainstorms, flows and notes, next to the pages of screens. Returns its page key for screens_write_board.",
      inputSchema: {
        fileId: DriveId,
        name: ScreenPageName.describe("The page name, for example Brainstorm onboarding."),
        approvalId: approvalField,
      },
      annotations: writeTool,
    },
    async (args) =>
      gated(async () => {
        await ask("create_board", args, args.name);
        const made = await createPage(sql, caller, args.fileId, { name: args.name, kind: "board" });
        return { page: made.page.key, name: made.page.name, next: "Call screens_write_board with this page." };
      }),
  );

  server.registerTool(
    "screens_write_board",
    {
      title: "Draw on a board",
      description: opsHelp,
      inputSchema: {
        fileId: DriveId,
        page: boardRef,
        ops: z.array(z.record(z.string(), z.unknown())).min(1).max(maxScreenBoardOps),
        approvalId: approvalField,
      },
      annotations: writeTool,
    },
    async (args) =>
      explained(gated, async () => {
        await ask("write_board", args, `${args.page}: ${args.ops.length} change(s)`);
        const result = await writeBoard(sql, blobs, caller, args.fileId, args.page, args.ops);
        const added = result.ops.flatMap((op) =>
          op.op === "add" && typeof op.item === "object" && op.item !== null
            ? [op.item as Record<string, unknown>]
            : [],
        );
        return {
          page: result.page,
          rev: result.rev,
          added: added.map((item) => ({
            id: item.id,
            type: item.type,
            ...(typeof item.text === "string" && item.text ? { text: item.text.slice(0, 60) } : {}),
            ...(item.type === "image" ? { image: item.src } : {}),
            ...(typeof item.x === "number" && typeof item.y === "number"
              ? { at: [Math.round(item.x), Math.round(item.y)] }
              : {}),
          })),
          changed: result.ops.filter((op) => op.op === "update").length,
          deleted: result.ops.filter((op) => op.op === "delete").map((op) => op.id),
          refs: result.refs,
          ...(result.copies && Object.keys(result.copies).length > 0 ? { copies: result.copies } : {}),
        };
      }),
  );
}
