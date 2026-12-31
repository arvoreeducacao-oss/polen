import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const source = "https://ai-gateway.vercel.sh/v1/models";
const target = fileURLToPath(new URL("../packages/shared/src/list-prices.ts", import.meta.url));
const owners = ["anthropic", "openai", "google"];

function perMillion(cost) {
  if (cost === undefined || cost === null || cost === "") return null;
  const value = Number(cost) * 1_000_000;
  return Number.isFinite(value) && value >= 0 ? Math.round(value * 10_000) / 10_000 : null;
}

function lowest(base, tiers) {
  const costs = [base, ...(Array.isArray(tiers) ? tiers.map((tier) => tier?.cost) : [])]
    .map(perMillion)
    .filter((value) => value !== null);
  return costs.length > 0 ? Math.min(...costs) : null;
}

function directId(owner, gatewayId) {
  const bare = gatewayId.slice(owner.length + 1);
  return owner === "anthropic" ? bare.replace(/(\d)\.(\d)/g, "$1-$2") : bare;
}

const response = await fetch(source);
if (!response.ok) throw new Error(`${source} answered ${response.status}`);
const { data } = await response.json();
const rows = Object.fromEntries(owners.map((owner) => [owner, new Map()]));

for (const model of data) {
  const owner = String(model.id).split("/")[0];
  if (!owners.includes(owner) || model.type !== "language") continue;
  if (/-(batch|fast)$/.test(model.id) || /image/.test(model.id)) continue;
  const pricing = model.pricing ?? {};
  const input = lowest(pricing.input, pricing.input_tiers);
  const output = lowest(pricing.output, pricing.output_tiers);
  if (input === null || output === null) continue;
  const tiered = Boolean(pricing.input_tiers?.length || pricing.output_tiers?.length);
  rows[owner].set(directId(owner, model.id), tiered ? [input, output, "tiered"] : [input, output]);
}

const day = new Date().toISOString().slice(0, 10);
const providerBlock = (owner) =>
  [
    `  ${owner}: {`,
    ...[...rows[owner].entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([modelId, row]) => `    ${JSON.stringify(modelId)}: ${JSON.stringify(row)},`),
    "  },",
  ].join("\n");

writeFileSync(
  target,
  [
    `export const listPricesCheckedOn = "${day}";`,
    "",
    'export type ListPriceRow = readonly [number, number] | readonly [number, number, "tiered"];',
    "",
    'export const listPriceRows: Record<"anthropic" | "openai" | "google", Record<string, ListPriceRow>> = {',
    ...owners.map(providerBlock),
    "};",
    "",
  ].join("\n"),
);

console.log(owners.map((owner) => `${owner}: ${rows[owner].size}`).join(", "));
