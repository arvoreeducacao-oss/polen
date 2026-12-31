import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const allowedLicenses = new Set([
  "0BSD",
  "Apache-2.0",
  "BlueOak-1.0.0",
  "BSD",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "CC-BY-4.0",
  "CC0-1.0",
  "EPL-2.0",
  "ISC",
  "MIT",
  "MPL-2.0",
  "OFL-1.1",
  "Python-2.0",
  "Unlicense",
  "Zlib",
]);

const licenseFiles = new Map([["khroma", "MIT"]]);

const refusedPackages = [
  { pattern: /^@blocknote\/xl-/, reason: "BlockNote xl packages are GPL-3.0 or paid" },
  { pattern: /^@univerjs-pro\//, reason: "Univer Pro is paid" },
  { pattern: /^@tiptap-pro\//, reason: "Tiptap Pro is paid" },
  { pattern: /^(@tldraw\/|tldraw$)/, reason: "tldraw needs a paid license key in production" },
];

function allowedTerm(term) {
  return term
    .split(/\s+AND\s+/)
    .map((part) => part.replace(/[()]/g, "").trim())
    .every((part) => allowedLicenses.has(part));
}

export function allowedExpression(expression) {
  return expression
    .replace(/^\((.*)\)$/, "$1")
    .split(/\s+OR\s+/)
    .some((term) => allowedTerm(term));
}

export function licenseProblems(listing) {
  const problems = [];
  for (const [license, packages] of Object.entries(listing)) {
    for (const entry of packages) {
      const versions = entry.versions.join(", ");
      const refused = refusedPackages.find(({ pattern }) => pattern.test(entry.name));
      if (refused) {
        problems.push(`${entry.name}@${versions}: ${refused.reason}`);
        continue;
      }
      const effective = license === "Unknown" ? licenseFiles.get(entry.name) : license;
      if (!effective) {
        problems.push(`${entry.name}@${versions}: no license in package.json; check its license file and add it here`);
      } else if (!allowedExpression(effective)) {
        problems.push(`${entry.name}@${versions}: ${license} is not on the allowed list`);
      }
    }
  }
  return problems;
}

function readListing() {
  const file = process.argv[2];
  const json = file
    ? readFileSync(file, "utf8")
    : execFileSync("pnpm", ["licenses", "list", "--json", "--prod"], {
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
      });
  return JSON.parse(json);
}

const problems = licenseProblems(readListing());
if (problems.length > 0) {
  console.error(`Dependencies with a license the app cannot ship:\n${problems.map((line) => `- ${line}`).join("\n")}`);
  process.exit(1);
}
console.log("Every production dependency has an allowed license.");
