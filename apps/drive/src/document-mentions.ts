import { z } from "zod";
import type { Sql } from "@polen/service";
import { canDo, maxDocumentMentionNotices, type DriveManifest, type ServiceNotification } from "@polen/shared";
import type { DriveCaller } from "./auth.ts";
import { accessOf, loadItem } from "./items.ts";
import type { DriveNotifier } from "./notify.ts";

const MentionedPerson = z.object({ id: z.string(), email: z.string() });

export function mentionsDocument(manifest: DriveManifest): boolean {
  return manifest.kind === "artifact" && manifest.artifactKind === "document";
}

export async function documentMentionNotice(
  sql: Sql,
  caller: DriveCaller,
  input: { itemId: string; version: number; mentions: readonly string[] },
): Promise<ServiceNotification | null> {
  const wanted = [...new Set(input.mentions)].filter((person) => person !== caller.personId);
  if (wanted.length === 0) return null;
  const item = await loadItem(sql, caller.personId, input.itemId);
  if (!item || item.trashed_at) return null;
  const people = await sql.query(
    "SELECT id, email FROM people WHERE id = ANY($1) AND active AND NOT is_agent ORDER BY email",
    [wanted],
  );
  const recipients: string[] = [];
  for (const raw of people.rows) {
    const person = MentionedPerson.parse(raw);
    const reached = await loadItem(sql, person.id, input.itemId);
    if (!reached || reached.trashed_at || !canDo(accessOf(reached), "read", reached.kind)) continue;
    recipients.push(person.email);
    if (recipients.length === maxDocumentMentionNotices) break;
  }
  if (recipients.length === 0) return null;
  return {
    kind: "drive_mention",
    actor: { email: caller.email, name: caller.name?.trim() || null },
    item: { id: item.id, title: item.title, kind: item.kind },
    version: input.version,
    recipients,
  };
}

export async function notifyDocumentMentions(
  sql: Sql,
  notifier: DriveNotifier,
  caller: DriveCaller,
  input: { itemId: string; version: number; manifest: DriveManifest; mentions: readonly string[] | undefined },
  log: (line: string) => void = (line) => process.stderr.write(`${line}\n`),
): Promise<void> {
  if (!input.mentions?.length || !mentionsDocument(input.manifest)) return;
  try {
    const notice = await documentMentionNotice(sql, caller, {
      itemId: input.itemId,
      version: input.version,
      mentions: input.mentions,
    });
    if (notice) notifier.send(notice);
  } catch {
    log("polen-drive: could not work out who a document mentions; the version is saved without e-mails");
  }
}
