import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { z } from "zod";
import { openMemoryDatabase } from "@polen/service/testing";
import { MemoryBlobStore } from "../blob-store.ts";
import { migrate } from "../db.ts";
import { getScreensFile, listProposals } from "../screens.ts";
import { viewerOverview } from "../screens-viewer.ts";
import { importProduct, peopleFromEmails } from "./apply.ts";
import { listProducts, planProduct } from "./plan.ts";
import { openScreenbookStore } from "./store.ts";

function print(line: string): void {
  process.stdout.write(`${line}\n`);
}

const usage =
  "usage: node src/screenbook-import/rehearse.ts --store <dir:path|s3://bucket/prefix> [--product name]... [--authors map.json]";

const AuthorMap = z.object({ authors: z.record(z.string(), z.email()) });

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { store: { type: "string" }, product: { type: "string", multiple: true }, authors: { type: "string" } },
  });
  if (!values.store) {
    console.error(usage);
    process.exitCode = 2;
    return;
  }
  const source = openScreenbookStore(values.store);
  const database = openMemoryDatabase();
  await migrate(database);
  const blobs = new MemoryBlobStore();
  await database.query(
    "INSERT INTO people (id, email, name) VALUES ('rehearsal-importer', 'importer@northwind.example.com', 'Importer')",
  );
  await database.query(
    "INSERT INTO devices (id, kind, name, person_id) VALUES ('computer:rehearsal', 'computer', 'rehearsal', 'rehearsal-importer')",
  );
  const authors = values.authors ? AuthorMap.parse(JSON.parse(await readFile(values.authors, "utf8"))).authors : {};
  for (const email of new Set(Object.values(authors))) {
    await database.query("INSERT INTO people (id, email, name) VALUES ($1, $2, $2) ON CONFLICT DO NOTHING", [
      `rehearsal-${email}`,
      email,
    ]);
  }
  const people = await peopleFromEmails(database, authors);
  const importer = {
    personId: "rehearsal-importer",
    email: "importer@northwind.example.com",
    name: "Importer",
    deviceId: "computer:rehearsal",
  };
  const products = values.product?.length ? values.product : await listProducts(source);
  for (const product of products) {
    const started = Date.now();
    const plan = await planProduct(source, product);
    const result = await importProduct(database, { source, blobs, importer, parentId: null, people }, plan);
    const file = await getScreensFile(database, importer, result.fileId);
    const proposals = await listProposals(database, importer, result.fileId);
    const overview = await viewerOverview(database, importer, result.fileId);
    const plannedVersions = plan.screens.reduce((sum, screen) => sum + screen.versions.length, 0);
    const shownVersions = overview.screens.concat([]).reduce((sum, screen) => sum + screen.versions.length, 0);
    print(
      JSON.stringify({
        product,
        seconds: Math.round((Date.now() - started) / 1000),
        planned: {
          screens: plan.screens.length,
          versions: plannedVersions,
          proposals: plan.proposals.length,
          comments: plan.comments.total,
        },
        imported: {
          screens: result.screens,
          versions: result.versions,
          proposals: result.proposals,
          comments: result.comments,
          parts: result.parts,
          links: result.links,
          stickies: result.stickies,
          canvas: result.canvas,
        },
        drive: {
          officialScreens: file.screens.filter((screen) => screen.officialVersion !== null).length,
          openProposals: file.openProposals.length,
          proposals: proposals.proposals.length,
          viewerScreens: overview.screens.length,
          viewerArchived: overview.archived.length,
          viewerVersions: shownVersions,
          viewerNotes: overview.notes.length,
        },
        mappedPeople: people.size,
        skipped: result.skipped.length,
        skippedSample: result.skipped.slice(0, 5),
      }),
    );
  }
  await database.close();
}

await main();
