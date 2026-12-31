import { z } from "zod";
import type { Sql } from "@polen/service";
import type { DriveCaller } from "../auth.ts";
import { DriveFailure, requireAccess } from "../items.ts";

const Imported = z.object({ file_id: z.string() });
const Proposal = z.object({ item_id: z.string() });

export type ScreenbookAddress = { itemId: string; fileId: string; proposal: string | null };

export async function screenbookAddress(
  sql: Sql,
  caller: DriveCaller,
  product: string,
  proposal: string | null,
): Promise<ScreenbookAddress> {
  const imported = await sql.query("SELECT file_id FROM screenbook_imports WHERE product = $1", [product]);
  const row = imported.rows[0];
  if (!row) throw new DriveFailure("not_found", 404);
  const fileId = Imported.parse(row).file_id;
  let itemId = fileId;
  let found: string | null = null;
  if (proposal) {
    const matched = await sql.query("SELECT item_id FROM screens_files WHERE proposal_of = $1 AND proposal_key = $2", [
      fileId,
      proposal,
    ]);
    if (matched.rows[0]) {
      itemId = Proposal.parse(matched.rows[0]).item_id;
      found = proposal;
    }
  }
  await requireAccess(sql, caller, itemId, "read");
  return { itemId, fileId, proposal: found };
}
