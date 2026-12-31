import { writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { summarizeCanvas } from "./canvas.ts";
import { listProducts, planProduct, summarize, type ProductPlan } from "./plan.ts";
import { openScreenbookStore } from "./store.ts";

function print(line: string): void {
  process.stdout.write(`${line}\n`);
}

const usage =
  "usage: node src/screenbook-import/cli.ts --store <dir:path|s3://bucket/prefix> [--product name]... [--out report.json]";

function megabytes(bytes: number): string {
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

function line(plan: ProductPlan): string {
  const versions = plan.screens.reduce((sum, screen) => sum + screen.versions.length, 0);
  const official = plan.screens.filter((screen) => screen.officialVersion !== null).length;
  return [
    plan.product.padEnd(28),
    `${plan.screens.length} screens`.padEnd(14),
    `${official} official`.padEnd(14),
    `${versions} versions`.padEnd(16),
    `${plan.proposals.length} proposals`.padEnd(16),
    `${plan.comments.total} comments`.padEnd(16),
    megabytes(plan.blobs.bytes).padEnd(12),
    plan.warnings.length > 0 ? `${plan.warnings.length} warnings` : "",
  ].join(" ");
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      store: { type: "string" },
      product: { type: "string", multiple: true },
      out: { type: "string" },
    },
  });
  if (!values.store) {
    console.error(usage);
    process.exitCode = 2;
    return;
  }
  const store = openScreenbookStore(values.store);
  const products = values.product?.length ? values.product : await listProducts(store);
  const plans: ProductPlan[] = [];
  for (const product of products) {
    const plan = await planProduct(store, product);
    plans.push(plan);
    print(line(plan));
  }
  const summary = summarize(plans);
  print("");
  print(
    `dry run, nothing written: ${JSON.stringify({ ...summary, people: summary.people.length, agents: summary.agents, guests: summary.guests.length })}`,
  );
  if (values.out) {
    await writeFile(
      values.out,
      `${JSON.stringify(
        {
          summary,
          products: plans.map((plan) => ({
            product: plan.product,
            title: plan.title,
            sections: plan.sections.length,
            screens: plan.screens.length,
            proposals: plan.proposals.map((proposal) => ({
              key: proposal.key,
              status: proposal.status,
              screens: Object.keys(proposal.screens).length,
            })),
            comments: plan.comments,
            parts: plan.parts,
            flows: plan.flows,
            stickies: plan.stickies,
            canvas: summarizeCanvas(plan.canvas),
            blobs: plan.blobs,
            authors: plan.authors,
            warnings: plan.warnings,
          })),
        },
        null,
        2,
      )}\n`,
    );
    print(`report written to ${values.out}`);
  }
}

await main();
