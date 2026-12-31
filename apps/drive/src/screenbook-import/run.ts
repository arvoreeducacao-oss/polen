import { readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { z } from "zod";
import { openPostgres, type Sql } from "@polen/service";
import { companyPrincipal } from "@polen/shared";
import type { DriveCaller } from "../auth.ts";
import { setGrant } from "../sharing.ts";
import { createTeamFolder } from "../team-folders.ts";
import { openBlobStore } from "../blob-store.ts";
import { loadDriveConfig } from "../config.ts";
import { importProduct, peopleFromEmails } from "./apply.ts";
import { listProducts, planProduct } from "./plan.ts";
import { openScreenbookStore } from "./store.ts";

function print(line: string): void {
  process.stdout.write(`${line}\n`);
}

const usage = [
  "usage: node src/screenbook-import/run.ts --store <dir:path|s3://bucket/prefix> --as <email>",
  "         (--parent <folderId> | --team-folder <title> --group <groupId>)",
  "         [--product name]... [--authors map.json] [--map out.json]",
  "       node src/screenbook-import/run.ts --map out.json",
].join("\n");

const AuthorMap = z.object({ authors: z.record(z.string(), z.email()) });

const ImportedRow = z.object({ product: z.string(), file_id: z.string() });
const ProposalRow = z.object({ file_id: z.string(), proposal_key: z.string(), item_id: z.string() });

export type ScreenbookAddressMap = {
  products: Record<string, { fileId: string; proposals: Record<string, string> }>;
};

export async function screenbookAddressMap(sql: Sql): Promise<ScreenbookAddressMap> {
  const imported = await sql.query("SELECT product, file_id FROM screenbook_imports ORDER BY product");
  const proposals = await sql.query(
    `SELECT f.proposal_of AS file_id, f.proposal_key, f.item_id
     FROM screens_files f JOIN screenbook_imports s ON s.file_id = f.proposal_of
     WHERE f.proposal_key IS NOT NULL ORDER BY f.proposal_key`,
  );
  const map: ScreenbookAddressMap = { products: {} };
  const byFile = new Map<string, Record<string, string>>();
  for (const raw of imported.rows) {
    const row = ImportedRow.parse(raw);
    const entry = { fileId: row.file_id, proposals: {} as Record<string, string> };
    map.products[row.product] = entry;
    byFile.set(row.file_id, entry.proposals);
  }
  for (const raw of proposals.rows) {
    const row = ProposalRow.parse(raw);
    const target = byFile.get(row.file_id);
    if (target) target[row.proposal_key] = row.item_id;
  }
  return map;
}

export async function teamFolderFor(sql: Sql, importer: DriveCaller, title: string, groupId: string): Promise<string> {
  const found = await sql.query<{ id: string }>(
    "SELECT id FROM items WHERE team_folder AND trashed_at IS NULL AND title = $1 ORDER BY created_at LIMIT 1",
    [title],
  );
  const id = found.rows[0]?.id ?? (await createTeamFolder(sql, importer, { title, groupId })).id;
  await setGrant(sql, importer, id, { principal: companyPrincipal, role: "editor" });
  return id;
}

async function importerOf(sql: Sql, email: string) {
  const found = await sql.query<{ id: string; email: string; name: string | null }>(
    "SELECT id, email, name FROM people WHERE lower(email) = lower($1) AND is_agent = false",
    [email],
  );
  const person = found.rows[0];
  if (!person) throw new Error(`no person with the e-mail ${email} in the Drive`);
  return { personId: person.id, email: person.email, name: person.name, deviceId: "service:screenbook-import" };
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      store: { type: "string" },
      parent: { type: "string" },
      "team-folder": { type: "string" },
      group: { type: "string" },
      as: { type: "string" },
      product: { type: "string", multiple: true },
      authors: { type: "string" },
      map: { type: "string" },
    },
  });
  const config = loadDriveConfig();
  const database = openPostgres(config.databaseUrl, { iamAuth: config.databaseIamAuth });
  try {
    const teamFolder = values["team-folder"];
    if (values.store && values.as && (values.parent || (teamFolder && values.group))) {
      const source = openScreenbookStore(values.store);
      const blobs = openBlobStore(config.blobs);
      const importer = await importerOf(database, values.as);
      const parentId = values.parent ?? (await teamFolderFor(database, importer, teamFolder ?? "", values.group ?? ""));
      print(JSON.stringify({ parent: parentId }));
      const authors = values.authors ? AuthorMap.parse(JSON.parse(await readFile(values.authors, "utf8"))).authors : {};
      const people = await peopleFromEmails(database, authors);
      const products = values.product?.length ? values.product : await listProducts(source);
      for (const product of products) {
        const started = Date.now();
        try {
          const plan = await planProduct(source, product);
          const result = await importProduct(database, { source, blobs, importer, parentId, people }, plan);
          print(
            JSON.stringify({
              product,
              seconds: Math.round((Date.now() - started) / 1000),
              fileId: result.fileId,
              replaced: result.replaced,
              screens: result.screens,
              versions: result.versions,
              proposals: result.proposals,
              comments: result.comments,
              parts: result.parts,
              links: result.links,
              stickies: result.stickies,
              canvas: result.canvas,
              skipped: result.skipped.length,
            }),
          );
        } catch (error) {
          process.exitCode = 1;
          print(JSON.stringify({ product, failed: error instanceof Error ? error.message : "error" }));
        }
      }
    } else if (!values.map) {
      process.stderr.write(`${usage}\n`);
      process.exitCode = 2;
      return;
    }
    if (values.map) {
      const map = await screenbookAddressMap(database);
      await writeFile(values.map, `${JSON.stringify(map, null, 2)}\n`);
      print(JSON.stringify({ map: values.map, products: Object.keys(map.products).length }));
    }
  } finally {
    await database.close();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
