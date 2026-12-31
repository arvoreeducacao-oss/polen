import { z } from "zod";
import { drivePageAddress } from "@polen/shared";
import type { Sql } from "@polen/service";
import type { DriveCaller } from "./auth.ts";
import { DriveFailure, getItem } from "./items.ts";
import { currentManifest, findPage } from "./pages.ts";

const linkedItemPath = /^\/drive\/i\/([A-Za-z0-9_-]{1,64})\/?$/;

const LastVersionRow = z.object({ made_by: z.string(), author_id: z.string() });

export type PageDocument = { itemId: string; currentVersion: number; writtenByThisAi: boolean };

export function driveItemIdOfUrl(url: string, publicUrl: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.origin !== new URL(publicUrl).origin) return null;
  return linkedItemPath.exec(parsed.pathname)?.[1] ?? null;
}

export function documentChangedRefusal(currentVersion: number): DriveFailure {
  return Object.assign(new DriveFailure("version_conflict", 409), {
    message: `Someone changed the page's document after your last publish; it is now at version ${currentVersion}. Read it with drive_read, fold their changes into your markdown, and publish again with documentVersion ${currentVersion}.`,
  });
}

async function linkedDocumentId(
  sql: Sql,
  caller: DriveCaller,
  publicUrl: string,
  title: string,
  folderId: string | null,
): Promise<string | null> {
  const pageId = await findPage(sql, caller, folderId, drivePageAddress(title));
  if (!pageId) return null;
  const page = await getItem(sql, caller, pageId).catch(() => null);
  if (!page) return null;
  const manifest = await currentManifest(sql, page.id, page.currentVersion);
  const last = manifest.tabs.document?.at(-1);
  return last?.content.type === "link" ? driveItemIdOfUrl(last.content.url, publicUrl) : null;
}

export async function pageDocument(
  sql: Sql,
  caller: DriveCaller,
  input: { publicUrl: string; title: string; folderId: string | null },
): Promise<PageDocument | null> {
  const id = await linkedDocumentId(sql, caller, input.publicUrl, input.title, input.folderId);
  if (!id) return null;
  const item = await getItem(sql, caller, id).catch(() => null);
  if (!item || item.kind !== "artifact" || item.trashedAt) return null;
  if (!item.access.owner && item.access.role !== "editor") return null;
  const last = await sql.query("SELECT made_by, author_id FROM versions WHERE item_id = $1 AND number = $2", [
    item.id,
    item.currentVersion,
  ]);
  const row = last.rows[0] ? LastVersionRow.safeParse(last.rows[0]) : null;
  return {
    itemId: item.id,
    currentVersion: item.currentVersion,
    writtenByThisAi: row?.success === true && row.data.made_by === "ai" && row.data.author_id === caller.personId,
  };
}
