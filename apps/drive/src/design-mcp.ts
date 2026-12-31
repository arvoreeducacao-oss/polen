import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { Design } from "@polen/shared";
import {
  buildDesign,
  builtInFontsBesides,
  copyDesignFrames,
  designCopyScope,
  type DesignCopyRequest,
  type DesignCopyResult,
  designLimits,
  DesignCreateInput,
  DesignEditError,
  designFontsUsed,
  type DesignFrame,
  designFrameByReference,
  designFrameChanges,
  designMoves,
  designMovesAdvice,
  designFrameDocument,
  designFrameNumber,
  designModelView,
  designPrototypeList,
  DesignOperation,
  designSpec,
  type DriveAppWriteAudience,
  type DriveAppWriteSummary,
  type DriveArtifactFile,
  type DriveBlobRef,
  type DriveFrameAnchor,
  DriveId,
  type DriveItem,
  DriveManifest,
  DriveTitle,
  editDesign,
  maxDriveArtifactFiles,
  maxEditableArtifactBytes,
  newDesignComponentId,
  newDesignFrameId,
  newDesignSectionId,
  parseEditableContent,
  serializeEditableContent,
  textUsesFile,
} from "@polen/shared";
import type { Sql } from "@polen/service";
import { readPolicy } from "./admin.ts";
import { adoptReadableBlobs } from "./blobs.ts";
import { addComment, listComments } from "./comments.ts";
import type { AgentRoomInput, AgentRoomSave } from "./agent-room-save.ts";
import type { DriveCaller } from "./auth.ts";
import type { BlobStore } from "./blob-store.ts";
import { designFontCss } from "./design-fonts.ts";
import { addRoomFiles, roomFilesOf } from "./document-room-files.ts";
import { newFileId } from "./edit-mcp.ts";
import { DriveFailure, addVersion, getItem, moveIntoDrive } from "./items.ts";
import { audienceOf } from "./readers.ts";
import { RenderFailure } from "./screen-render.ts";
import type { ScreenShots } from "./screen-shots.ts";
import { approvalField } from "./screens-mcp.ts";

export const maxDesignFramesPerRead = 20;
export const maxDesignOperationsPerEdit = 50;
export const maxCopiedNotes = 200;

export const designMediaType = "application/json";

export const maxDesignPictureWidth = 4_000;
export const maxDesignPictureArea = 6_000_000;
export const maxDesignPictureImageBytes = 8 * 1024 * 1024;

export type DesignMcpDeps = { sql: Sql; blobs: BlobStore; shots?: ScreenShots };

export type DesignReadHelpers = {
  run: (work: () => Promise<unknown>) => Promise<CallToolResult>;
  itemLine: (item: DriveItem) => unknown;
};

export type DesignWriteHelpers = DesignReadHelpers & {
  gated: (work: () => Promise<unknown>) => Promise<CallToolResult>;
  gate: (
    tool: DriveAppWriteSummary["tool"],
    args: Record<string, unknown>,
    describe: () => Promise<Omit<DriveAppWriteSummary, "tool">>,
  ) => Promise<void>;
  destination: (parentId: string | undefined) => Promise<{ folder: string | null; audience: DriveAppWriteAudience }>;
  storeText: (content: string, name: string, mediaType: string) => Promise<DriveBlobRef>;
  saveIntoRoom: (itemId: string, input: AgentRoomInput) => Promise<AgentRoomSave | null>;
  madeBy: { type: "ai"; model: string } | undefined;
};

const noPicture = "No picture: the Drive cannot draw frames right now. Read the frame with drive_design_read instead.";

const imagesAdvice =
  "The picture draws an empty box for the polen-file images this design does not hold in the Drive, or that are too large together. Store an image with drive_add_image and use the fileId it gives.";

const readOnly = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const writeTool = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };

function editFailure(error: DesignEditError): DriveFailure {
  return Object.assign(new DriveFailure("invalid", 400), { message: error.message });
}

function designFileName(title: string): string {
  const base = Array.from(title)
    .filter((character) => /[\p{L}\p{N} ._-]/u.test(character))
    .join("")
    .trim()
    .slice(0, 80);
  return `${base || "design"}.polen-design.json`;
}

export function designOutline(design: Design): string {
  const start = design.frames.find((frame) => frame.id === design.start);
  const sections = design.sections ?? [];
  const sectionNames = new Map(sections.map((section) => [section.id, section.name]));
  const frameLine = (frame: DesignFrame) =>
    [
      `#${designFrameNumber(design, frame)}`,
      frame.id,
      `"${frame.name}"`,
      frame.section ? `section ${sectionNames.get(frame.section) ?? frame.section}` : "",
      frame.route ? `route ${frame.route}` : "",
      `${frame.device} ${frame.width} x ${frame.height}`,
      `at ${frame.x}, ${frame.y}`,
    ]
      .filter(Boolean)
      .join(" · ");
  return [
    `${design.frames.length} ${design.frames.length === 1 ? "frame" : "frames"}.${start ? ` The prototype starts on ${start.name} (${start.id}).` : ""}`,
    `Sections: ${sections.length === 0 ? "none" : sections.map((section) => `${section.name} (${section.id})`).join(", ")}.`,
    `Components: ${(design.components ?? []).map((component) => `${component.name} (${component.id})`).join(", ") || "none"}.`,
    designPrototypeList(design),
    "",
    ...design.frames.map(frameLine),
    "",
    "Read frames with frames to see their html, the design css and the components.",
  ].join("\n");
}

export function designWithFrames(design: Design, references: readonly string[]): Design {
  const wanted = new Set<string>();
  for (const reference of references) {
    const frame = designFrameByReference(design, reference);
    if (!frame) throw editFailure(new DesignEditError(`No frame is named ${reference}.`));
    wanted.add(frame.id);
  }
  return { ...design, frames: design.frames.filter((frame) => wanted.has(frame.id)) };
}

export function operationsPreview(operations: readonly DesignOperation[]): string {
  return operations
    .map((operation) => [operation.op, operation.frame ?? operation.name ?? operation.component ?? ""].join(" ").trim())
    .join("; ")
    .slice(0, 400);
}

type ArtifactManifest = Extract<DriveManifest, { kind: "artifact" }>;

const ManifestRow = z.object({ manifest: z.unknown() });

async function readDesign(
  deps: DesignMcpDeps,
  caller: DriveCaller,
  itemId: string,
): Promise<{ item: DriveItem; design: Design; manifest: ArtifactManifest }> {
  if (!(await readPolicy(deps.sql)).aiReadsDrive) throw new DriveFailure("ai_reading_off", 403);
  const item = await getItem(deps.sql, caller, itemId);
  return { item, ...(await savedDesign(deps, item)) };
}

export async function savedDesign(
  deps: Pick<DesignMcpDeps, "sql" | "blobs">,
  item: DriveItem,
): Promise<{ design: Design; manifest: ArtifactManifest }> {
  if (item.kind !== "artifact" || item.currentVersion < 1) throw new DriveFailure("invalid", 400);
  const stored = await deps.sql.query("SELECT manifest FROM versions WHERE item_id = $1 AND number = $2", [
    item.id,
    item.currentVersion,
  ]);
  const manifest = DriveManifest.safeParse(stored.rows[0] ? ManifestRow.parse(stored.rows[0]).manifest : null);
  if (!manifest.success || manifest.data.kind !== "artifact" || manifest.data.artifactKind !== "design") {
    throw new DriveFailure("invalid", 400);
  }
  const blob = await deps.blobs.get(manifest.data.content.sha256);
  if (!blob) throw new DriveFailure("invalid", 400);
  const parsed = parseEditableContent(designSpec, await new Response(blob.body).text());
  if (!parsed.ok) throw new DriveFailure("invalid", 400);
  return { design: parsed.content, manifest: manifest.data };
}

export function registerDesignReadTools(
  server: McpServer,
  deps: DesignMcpDeps,
  caller: DriveCaller,
  helpers: DesignReadHelpers,
): void {
  const { run, itemLine } = helpers;
  server.registerTool(
    "drive_design_read",
    {
      title: "Read a design",
      description: `Reads a design, a canvas of screens. Without frames it lists every frame with its number, id, name, section, route, size and position on the canvas, and the sections and components. With frames, up to ${maxDesignFramesPerRead} by id, number (#12) or exact name, it shows the design css, the components and those frames' html. version is what drive_design_edit takes as baseVersion.`,
      inputSchema: {
        itemId: DriveId,
        frames: z.array(z.string().trim().min(1).max(120)).min(1).max(maxDesignFramesPerRead).optional(),
      },
      annotations: readOnly,
    },
    async (args) =>
      run(async () => {
        const { item, design } = await readDesign(deps, caller, args.itemId);
        const text = args.frames ? designModelView(designWithFrames(design, args.frames)) : designOutline(design);
        return { item: itemLine(item), design: text };
      }),
  );

  server.registerTool(
    "drive_design_screenshot",
    {
      title: "See a frame of a design",
      description:
        "Draws one frame of a design at its own size, as people see it, named by its id, number (#12) or exact name. Take one after drive_design_create or drive_design_edit and fix overlaps, cut text and anything off the frame before you say it is done.",
      inputSchema: { itemId: DriveId, frame: z.string().trim().min(1).max(120) },
      annotations: readOnly,
    },
    async (args) => {
      const found: { design?: Design; frame?: DesignFrame; files?: DriveArtifactFile[] } = {};
      const facts = await run(async () => {
        const { item, design, manifest } = await readDesign(deps, caller, args.itemId);
        const frame = designFrameByReference(design, args.frame);
        if (!frame) throw editFailure(new DesignEditError(`No frame is named ${args.frame}.`));
        found.design = design;
        found.frame = frame;
        found.files = [...(manifest.files ?? []), ...(await roomFilesOf(deps.sql, item.id))];
        return {
          item: itemLine(item),
          frame: `#${designFrameNumber(design, frame)} · ${frame.id} · "${frame.name}" · ${frame.width} x ${frame.height}`,
        };
      });
      if (facts.isError || !found.design || !found.frame) return facts;
      return {
        content: [
          ...facts.content,
          ...(await framePicture(deps, caller, found.design, found.frame, found.files ?? [])),
        ],
      };
    },
  );
}

async function pictureImages(
  blobs: BlobStore,
  text: string,
  held: readonly DriveArtifactFile[],
): Promise<Map<string, string>> {
  const images = new Map<string, string>();
  let left = maxDesignPictureImageBytes;
  for (const file of held) {
    if (images.has(file.id) || file.blob.size > left || !textUsesFile(text, file.id)) continue;
    const blob = await blobs.get(file.blob.sha256);
    if (!blob) continue;
    const bytes = Buffer.from(await new Response(blob.body).arrayBuffer());
    left -= bytes.byteLength;
    images.set(file.id, `data:${file.blob.mediaType};base64,${bytes.toString("base64")}`);
  }
  return images;
}

export async function frameRenderDocument(
  deps: Pick<DesignMcpDeps, "blobs"> & { shots: ScreenShots },
  caller: DriveCaller,
  design: Design,
  frame: DesignFrame,
  held: readonly DriveArtifactFile[],
): Promise<ReturnType<typeof designFrameDocument>> {
  const companyFonts = deps.shots.companyFonts;
  const company = companyFonts
    ? await companyFonts.css(caller.personId, `${design.css}\n${frame.html}`)
    : { css: "", families: [] };
  const builtInCss = await designFontCss(
    builtInFontsBesides(
      designFontsUsed({ css: design.css, frames: [frame] }),
      company.families.map((family) => ({ family })),
    ),
  );
  const fontCss = [builtInCss, company.css].filter(Boolean).join("\n");
  return designFrameDocument(design, frame, {
    fontCss,
    files: await pictureImages(deps.blobs, `${design.css}\n${frame.html}`, held),
  });
}

async function framePicture(
  deps: DesignMcpDeps,
  caller: DriveCaller,
  design: Design,
  frame: DesignFrame,
  held: readonly DriveArtifactFile[],
): Promise<CallToolResult["content"]> {
  if (!deps.shots?.canRender) return [{ type: "text", text: noPicture }];
  if (frame.width > maxDesignPictureWidth || frame.width * frame.height > maxDesignPictureArea) {
    return [
      {
        type: "text",
        text: `No picture: the Drive draws frames up to ${maxDesignPictureWidth}px wide and ${maxDesignPictureArea.toLocaleString("en")} pixels in all, such as 1440 x 4000.`,
      },
    ];
  }
  const document = await frameRenderDocument({ ...deps, shots: deps.shots }, caller, design, frame, held);
  try {
    const capture = await deps.shots.picture(document.html, { width: frame.width, height: frame.height });
    const notes = {
      ...(document.filesMissing.length > 0
        ? { imagesNotShown: document.filesMissing.length, advice: imagesAdvice }
        : {}),
      ...(capture.fontsMissing.length > 0 ? { fontsNotLoaded: capture.fontsMissing } : {}),
    };
    return [
      { type: "image", data: Buffer.from(capture.png).toString("base64"), mimeType: "image/png" },
      ...(Object.keys(notes).length > 0 ? [{ type: "text" as const, text: JSON.stringify(notes) }] : []),
    ];
  } catch (error) {
    if (error instanceof RenderFailure || error instanceof DriveFailure) return [{ type: "text", text: noPicture }];
    throw error;
  }
}

export function registerDesignWriteTools(
  server: McpServer,
  deps: DesignMcpDeps,
  caller: DriveCaller,
  helpers: DesignWriteHelpers,
): void {
  const { sql } = deps;
  const { gated, gate, destination, storeText, saveIntoRoom, madeBy, itemLine } = helpers;

  server.registerTool(
    "drive_design_create",
    {
      title: "Create a design",
      description:
        "Creates a design, a canvas of screens drawn in html and css, in parentId or in the person's own files without it. Each frame is a screen at phone, tablet, desktop or a custom size; group the frames of one part of the product in a section and give each the route of the screen it shows. Check each frame with drive_design_screenshot. The company may ask the person to approve it first.",
      inputSchema: {
        title: DriveTitle,
        parentId: DriveId.optional(),
        design: DesignCreateInput,
        approvalId: approvalField,
      },
      annotations: writeTool,
    },
    async (args) =>
      gated(async () => {
        let design: Design;
        try {
          design = buildDesign(args.design, newDesignFrameId);
        } catch (error) {
          if (error instanceof DesignEditError) throw editFailure(error);
          throw error;
        }
        const content = serializeEditableContent(design);
        await gate("create", args, async () => ({
          title: args.title,
          ...(await destination(args.parentId)),
          bytes: new TextEncoder().encode(content).byteLength,
          preview: design.frames
            .map((frame) => frame.name)
            .join(", ")
            .slice(0, 400),
        }));
        const blob = await storeText(content, designFileName(args.title), designMediaType);
        const created = await moveIntoDrive(sql, caller, {
          title: args.title,
          parentId: args.parentId ?? null,
          manifest: { kind: "artifact", artifactKind: "design", language: null, content: blob },
          ...(madeBy ? { madeBy } : {}),
        });
        return itemLine(created);
      }),
  );

  server.registerTool(
    "drive_design_edit",
    {
      title: "Edit a design",
      description: `Changes a design with up to ${maxDesignOperationsPerEdit} operations, applied in order: add, change, move, resize, duplicate or delete frames, change the css, sections and components. To bring frames from another design, use drive_design_copy_frames instead of resending their html. Name a frame by its id, number (#12) or exact name. Pass the version you read as baseVersion; if someone saved after it, the edit is refused so nothing is lost. When a section grows over another, the canvas moves the other one, and the answer says what moved and where it is now. While people have the design open, the change reaches them live. For photos and screenshots, store each image once with drive_add_image and use its fileId, instead of data: URLs in the html. Check the frames you changed with drive_design_screenshot. The company may ask the person to approve it first.`,
      inputSchema: {
        itemId: DriveId,
        baseVersion: z.number().int().min(1),
        operations: z.array(DesignOperation).min(1).max(maxDesignOperationsPerEdit),
        approvalId: approvalField,
      },
      annotations: writeTool,
    },
    async (args) =>
      gated(async () => {
        const { item, design, manifest } = await readDesign(deps, caller, args.itemId);
        if (!item.access.owner && item.access.role !== "editor") throw new DriveFailure("forbidden", 403);
        if (item.currentVersion !== args.baseVersion) throw new DriveFailure("version_conflict", 409);
        let next: Design;
        try {
          next = editDesign(design, args.operations);
        } catch (error) {
          if (error instanceof DesignEditError) throw editFailure(error);
          throw error;
        }
        const content = serializeEditableContent(next);
        const room = { baseVersion: args.baseVersion, content, ...(madeBy ? { model: madeBy.model } : {}) };
        await saveIntoRoom(item.id, { ...room, dryRun: true });
        await gate("save_version", args, async () => ({
          title: item.title,
          folder: null,
          audience: await audienceOf(sql, item.id),
          bytes: new TextEncoder().encode(content).byteLength,
          preview: operationsPreview(args.operations),
        }));
        const moves = designMoves(design, next, args.operations);
        const answer = (saved: DriveItem) =>
          moves ? { ...(itemLine(saved) as object), moved: { ...moves, advice: designMovesAdvice } } : itemLine(saved);
        if (await saveIntoRoom(item.id, room)) return answer(await getItem(sql, caller, item.id));
        const blob = await storeText(content, manifest.content.name, manifest.content.mediaType);
        const saved = await addVersion(sql, caller, item.id, {
          baseVersion: args.baseVersion,
          manifest: { ...manifest, content: blob },
          frameChanges: designFrameChanges(design, next),
          ...(madeBy ? { madeBy } : {}),
        });
        return answer(saved);
      }),
  );

  registerDesignCopyTool(server, deps, caller, helpers);
}

type CopyFilePlan = { renamed: Map<string, string>; adding: DriveArtifactFile[]; missing: string[] };

function copyFilePlan(
  fileIds: readonly string[],
  sourceFiles: readonly DriveArtifactFile[],
  targetFiles: readonly DriveArtifactFile[],
): CopyFilePlan {
  const renamed = new Map<string, string>();
  const adding: DriveArtifactFile[] = [];
  const missing: string[] = [];
  const held = [...targetFiles];
  for (const id of fileIds) {
    const file = sourceFiles.find((candidate) => candidate.id === id);
    if (!file) {
      if (!held.some((candidate) => candidate.id === id)) missing.push(id);
      continue;
    }
    const same = held.find((candidate) => candidate.blob.sha256 === file.blob.sha256);
    if (same) {
      if (same.id !== id) renamed.set(id, same.id);
      continue;
    }
    const added = held.some((candidate) => candidate.id === id) ? { ...file, id: newFileId() } : file;
    if (added.id !== id) renamed.set(id, added.id);
    adding.push(added);
    held.push(added);
  }
  return { renamed, adding, missing };
}

function shiftedElement(
  element: DriveFrameAnchor["element"],
  scoped: boolean,
): DriveFrameAnchor["element"] | undefined {
  if (!element || !scoped) return element;
  const path = `0.${element.path}`;
  return path.length <= 320 && path.split(".").length <= 64 ? { ...element, path } : undefined;
}

function registerDesignCopyTool(
  server: McpServer,
  deps: DesignMcpDeps,
  caller: DriveCaller,
  helpers: DesignWriteHelpers,
): void {
  const { sql } = deps;
  const { gated, gate, storeText, saveIntoRoom, madeBy, itemLine } = helpers;
  server.registerTool(
    "drive_design_copy_frames",
    {
      title: "Copy frames from another design",
      description: `Copies frames from another design the person can read into this one, on the server, without sending their html: use it to merge designs or to move a section into a new design. Pick the frames by id, number (#12) or exact name, a whole section, or leave both out to copy every frame; up to ${designLimits.frames} frames per design. Each copy keeps its name, html, size, route and section (targetSection puts them all in one section) and lands on free canvas. Components the frames use come along; when this design already has a component of the same name, its own stays and is reported. When the two designs have different css, the copies are wrapped in a scope and the source css is added scoped to them, with their classes prefixed, so neither design restyles the other. Prototype links among the copied frames point to the copies; links to frames left behind are reported. Images and the frames' notes come along too. The answer maps each source frame to its copy. To move frames, copy them, check the copies with drive_design_screenshot, then delete the originals with drive_design_edit. The company may ask the person to approve it first.`,
      inputSchema: {
        itemId: DriveId.describe("The design that receives the frames."),
        baseVersion: z.number().int().min(1).describe("The version of itemId you read, as in drive_design_edit."),
        sourceItemId: DriveId.describe("The design to copy from."),
        frames: z
          .array(z.string().trim().min(1).max(120))
          .min(1)
          .max(designLimits.frames)
          .optional()
          .describe("Frames of the source design by id (f_…), number (#12) or exact name."),
        section: z
          .string()
          .trim()
          .min(1)
          .max(designLimits.name)
          .optional()
          .describe("A section of the source design, by id or name: copies all its frames."),
        targetSection: z
          .string()
          .trim()
          .max(designLimits.name)
          .optional()
          .describe(
            "The section of this design that takes every copy, by id or name; a new name makes a section, an empty string leaves them out of any section. Without it, each copy goes to a section with its source section's name.",
          ),
        approvalId: approvalField,
      },
      annotations: writeTool,
    },
    async (args) =>
      gated(async () => {
        if (args.sourceItemId === args.itemId) {
          throw editFailure(
            new DesignEditError("To copy frames inside one design, use duplicate_frame in drive_design_edit."),
          );
        }
        const source = await readDesign(deps, caller, args.sourceItemId);
        const { item, design, manifest } = await readDesign(deps, caller, args.itemId);
        if (!item.access.owner && item.access.role !== "editor") throw new DriveFailure("forbidden", 403);
        if (item.currentVersion !== args.baseVersion) throw new DriveFailure("version_conflict", 409);
        const request: DesignCopyRequest = {
          frames: args.frames,
          section: args.section,
          targetSection: args.targetSection,
          scope: designCopyScope(source.item.id),
        };
        const ids = { frame: newDesignFrameId, section: newDesignSectionId, component: newDesignComponentId };
        const copy = (renamedFiles?: ReadonlyMap<string, string>): DesignCopyResult => {
          try {
            return copyDesignFrames(
              design,
              source.design,
              { ...request, ...(renamedFiles ? { renamedFiles } : {}) },
              ids,
            );
          } catch (error) {
            if (error instanceof DesignEditError) throw editFailure(error);
            throw error;
          }
        };
        let copied = copy();
        const sourceFiles = [...(source.manifest.files ?? []), ...(await roomFilesOf(sql, source.item.id))];
        const targetFiles = [...(manifest.files ?? []), ...(await roomFilesOf(sql, item.id))];
        const files = copyFilePlan(copied.fileIds, sourceFiles, targetFiles);
        if (targetFiles.length + files.adding.length > maxDriveArtifactFiles) {
          throw editFailure(
            new DesignEditError(
              `The copied frames use ${files.adding.length} images this design does not hold, and a design holds at most ${maxDriveArtifactFiles}. Nothing changed. Copy fewer frames.`,
            ),
          );
        }
        if (files.renamed.size > 0) copied = copy(files.renamed);
        const content = serializeEditableContent(copied.design);
        const bytes = new TextEncoder().encode(content).byteLength;
        if (bytes > maxEditableArtifactBytes) {
          throw editFailure(
            new DesignEditError(
              `The design would be ${(bytes / 1024 / 1024).toFixed(1)} MB, and a design holds at most ${maxEditableArtifactBytes / 1024 / 1024} MB. Nothing changed. Copy fewer frames, or copy them into a new design.`,
            ),
          );
        }
        const room = { baseVersion: args.baseVersion, content, ...(madeBy ? { model: madeBy.model } : {}) };
        await saveIntoRoom(item.id, { ...room, dryRun: true });
        await gate("save_version", args, async () => ({
          title: item.title,
          folder: null,
          audience: await audienceOf(sql, item.id),
          bytes,
          preview: `Copy ${copied.frames.length} frames from ${source.item.title}: ${copied.frames
            .map((frame) => frame.from.name)
            .join(", ")}`.slice(0, 400),
        }));
        if (files.adding.length > 0) {
          await adoptReadableBlobs(
            sql,
            caller,
            source.item.id,
            files.adding.map((file) => file.blob.sha256),
          );
          const live = await sql.query("SELECT 1 FROM document_rooms WHERE item_id = $1 AND base_version = $2", [
            item.id,
            item.currentVersion,
          ]);
          if (live.rows.length > 0) await addRoomFiles(sql, caller, item.id, files.adding);
        }
        let saved: DriveItem;
        if (await saveIntoRoom(item.id, room)) {
          saved = await getItem(sql, caller, item.id);
        } else {
          const blob = await storeText(content, manifest.content.name, manifest.content.mediaType);
          const held = manifest.files ?? [];
          const fresh = files.adding.filter((file) => !held.some((candidate) => candidate.id === file.id));
          saved = await addVersion(sql, caller, item.id, {
            baseVersion: args.baseVersion,
            manifest: { ...manifest, content: blob, ...(fresh.length > 0 ? { files: [...held, ...fresh] } : {}) },
            frameChanges: designFrameChanges(design, copied.design),
            ...(madeBy ? { madeBy } : {}),
          });
        }
        const copiedTo = new Map(copied.frames.map((frame) => [frame.from.id, frame.to.id]));
        const notes = (await listComments(sql, caller, source.item.id)).comments.filter(
          (comment) => comment.kind === "note" && comment.body && comment.frame && copiedTo.has(comment.frame.frame),
        );
        let notesCopied = 0;
        const notesLeft: { frame: string; body: string }[] = [];
        for (const note of notes) {
          const anchor = note.frame as DriveFrameAnchor;
          const frame = copiedTo.get(anchor.frame) as string;
          if (notesCopied >= maxCopiedNotes) {
            notesLeft.push({ frame, body: note.body as string });
            continue;
          }
          const element = shiftedElement(anchor.element, copied.css === "scoped");
          try {
            await addComment(sql, caller, item.id, {
              body: note.body as string,
              kind: "note",
              ...(note.category ? { category: note.category } : {}),
              frame: { frame, point: anchor.point, ...(element ? { element } : {}) },
            });
            notesCopied += 1;
          } catch (error) {
            if (!(error instanceof DriveFailure)) throw error;
            notesLeft.push({ frame, body: note.body as string });
          }
        }
        return {
          item: itemLine(saved),
          frames: copied.frames.map((frame) => ({
            from: `#${frame.from.number} ${frame.from.id} "${frame.from.name}"`,
            to: `#${frame.to.number} ${frame.to.id}`,
          })),
          css:
            copied.css === "shared"
              ? "Both designs have the same css, so the html was copied as it is."
              : `The copies are wrapped in a div with data-polen-scope="${request.scope}", their classes carry the prefix ${request.scope}-, and the source css was added to the design css scoped to them.`,
          ...(copied.droppedCss.length > 0 ? { cssLeftOut: copied.droppedCss } : {}),
          components: copied.components,
          ...(copied.components.keptTarget.length > 0
            ? {
                componentsNote:
                  "keptTarget components have the same name in both designs but different html; the copies now show this design's version.",
              }
            : {}),
          ...(copied.unresolvedLinks.length > 0 ? { linksToFramesNotCopied: copied.unresolvedLinks } : {}),
          imagesCopied: files.adding.length,
          ...(files.missing.length > 0 ? { imagesNotFound: files.missing } : {}),
          notesCopied,
          ...(notesLeft.length > 0 ? { notesNotCopied: notesLeft } : {}),
        };
      }),
  );
}
