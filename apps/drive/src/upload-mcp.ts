import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { Sql } from "@polen/service";
import {
  DriveBlobDigest,
  DriveId,
  DriveManifest,
  DriveTitle,
  driveAppBlobsPath,
  maxDriveFileBytes,
  maxDriveTitleLength,
  type DriveAppWriteAudience,
  type DriveAppWriteSummary,
  type DriveItem,
  type DriveVersionMadeBy,
} from "@polen/shared";
import type { DriveCaller } from "./auth.ts";
import { uploadedSize } from "./blobs.ts";
import { DriveFailure, addVersion, getItem, moveIntoDrive, requireAccess } from "./items.ts";
import { appWritePolicy } from "./app-writes.ts";
import { audienceOf } from "./readers.ts";
import { approvalField } from "./screens-mcp.ts";
import { uploadTicketMinutes, type UploadTickets } from "./upload-tickets.ts";

const megabyte = 1024 * 1024;

const StoredManifest = z.object({ manifest: DriveManifest });

const uploadArgs = {
  name: z.string().trim().min(1).max(maxDriveTitleLength).describe("The file's name, with its extension."),
  mediaType: z
    .string()
    .max(200)
    .regex(/^[a-z]+\/[a-z0-9][a-z0-9.+-]*$/)
    .describe("Such as video/mp4, application/pdf or image/png."),
  size: z.number().int().min(1).max(maxDriveFileBytes).describe("The file's size in bytes."),
  sha256: DriveBlobDigest.describe("The SHA-256 of the file's bytes, in lowercase hex."),
  title: DriveTitle.optional().describe("The title of a new file in the Drive. The file's name without it."),
  parentId: DriveId.optional(),
  itemId: DriveId.optional().describe("A file already in the Drive, to save these bytes as its next version."),
  baseVersion: z.number().int().min(1).optional(),
  approvalId: approvalField,
};

type UploadKit = {
  gated: (work: () => Promise<unknown>) => Promise<CallToolResult>;
  gate: (
    tool: DriveAppWriteSummary["tool"],
    args: Record<string, unknown>,
    describe: () => Promise<Omit<DriveAppWriteSummary, "tool">>,
  ) => Promise<void>;
  destination: (parentId: string | undefined) => Promise<{ folder: string | null; audience: DriveAppWriteAudience }>;
  madeBy: DriveVersionMadeBy | undefined;
  refuse: (reason: string) => never;
  itemLine: (item: DriveItem) => unknown;
};

async function nextVersionOf(
  sql: Sql,
  caller: DriveCaller,
  itemId: string,
  baseVersion: number | undefined,
): Promise<DriveItem> {
  await requireAccess(sql, caller, itemId, "write");
  const item = await getItem(sql, caller, itemId);
  const stored = await sql.query("SELECT manifest FROM versions WHERE item_id = $1 AND number = $2", [
    item.id,
    item.currentVersion,
  ]);
  const current = StoredManifest.safeParse(stored.rows[0]);
  if (!current.success || current.data.manifest.kind !== "file") throw new DriveFailure("invalid", 400);
  if (item.currentVersion !== baseVersion) throw new DriveFailure("version_conflict", 409);
  return item;
}

export function registerUploadTool(
  server: McpServer,
  deps: { sql: Sql; publicUrl: string; uploadTickets?: UploadTickets },
  caller: DriveCaller,
  kit: UploadKit,
): void {
  const { sql, publicUrl, uploadTickets } = deps;
  const { app } = caller;
  if (!uploadTickets || !app) return;
  const { madeBy } = kit;

  server.registerTool(
    "drive_upload_file",
    {
      title: "Upload a file",
      description: `Puts a file from this computer in the Drive as it is, up to ${maxDriveFileBytes / megabyte} MB: a finished video, which people watch and comment on at the exact second, a PDF, an image or another file. Call it twice with the same arguments. The first call gives a command that sends the bytes; run it on the computer that has the file. The second call saves the file in parentId, or in the person's own files without it, where only the person sees it. To replace a file and keep its link and comments, pass itemId and the version you read as baseVersion; if someone saved after it, the save is refused so nothing is lost. For text, use drive_create. The company may ask the person to approve it first.`,
      inputSchema: uploadArgs,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args) =>
      kit.gated(async () => {
        const replaced = args.itemId ? await nextVersionOf(sql, caller, args.itemId, args.baseVersion) : null;
        if (!replaced && args.parentId) await requireAccess(sql, caller, args.parentId, "write");
        const uploaded = await uploadedSize(sql, caller, args.sha256);
        if (uploaded === null) {
          const allowed = await appWritePolicy(sql, caller);
          if (!allowed.ok) return kit.refuse(allowed.reason);
          const { token, expiresAt } = uploadTickets.issue({
            grantId: app.grantId,
            personId: caller.personId,
            sha256: args.sha256,
            size: args.size,
          });
          const address = `${publicUrl}${driveAppBlobsPath}?sha256=${args.sha256}`;
          return {
            saved: false,
            next: `Nothing is in the Drive yet. Put the file's path in this command and run it within ${uploadTicketMinutes} minutes. Then call this tool again with the same arguments.`,
            command: `curl -fsS -T '<path of the file>' -H 'Authorization: Bearer ${token}' '${address}'`,
            expiresAt,
          };
        }
        if (uploaded !== args.size) throw new DriveFailure("invalid", 400);
        const manifest: DriveManifest = {
          kind: "file",
          blob: { sha256: args.sha256, size: args.size, mediaType: args.mediaType, name: args.name },
        };
        const made = madeBy ? { madeBy } : {};
        if (replaced) {
          await kit.gate("save_version", args, async () => ({
            title: replaced.title,
            folder: null,
            audience: await audienceOf(sql, replaced.id),
            bytes: args.size,
            preview: args.name,
          }));
          const baseVersion = replaced.currentVersion;
          return kit.itemLine(await addVersion(sql, caller, replaced.id, { baseVersion, manifest, ...made }));
        }
        const title = args.title ?? args.name;
        await kit.gate("create", args, async () => ({
          title,
          ...(await kit.destination(args.parentId)),
          bytes: args.size,
          preview: args.name,
        }));
        return kit.itemLine(
          await moveIntoDrive(sql, caller, { title, parentId: args.parentId ?? null, manifest, ...made }),
        );
      }),
  );
}
