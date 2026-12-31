import { unzipSync } from "fflate";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import {
  maxArchiveBytes,
  maxSkillBytes,
  maxSkillFileBytes,
  maxSkillFiles,
  skillFileName,
  skillNamePattern,
  type SkillImportProblem,
} from "./personalize.ts";

export { maxArchiveBytes, maxSkillBytes, maxSkillFileBytes, maxSkillFiles, skillFileName };

const ignoredSegments = new Set([".git", "node_modules", "__pycache__", ".DS_Store", "__MACOSX"]);
const scriptPattern = /\.(sh|bash|zsh|py|js|mjs|cjs|ts|rb|pl|ps1|bat|cmd|exe)$/i;

const Frontmatter = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    description: z.string().trim().min(1).max(4000),
  })
  .loose();

export type SkillFiles = Map<string, Uint8Array>;

export type SkillPackage = {
  name: string;
  description: string;
  files: SkillFiles;
};

export type ParsedSkill = { name: string | null; description: string; body: string };

export function slugifySkillName(value: string): string {
  const slug = value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[-._]+|[-._]+$/g, "")
    .slice(0, 64);
  return skillNamePattern.test(slug) ? slug : "";
}

export function parseSkillMarkdown(text: string): ParsedSkill | null {
  const match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!match) return null;
  let data: unknown;
  try {
    data = parseYaml(match[1] ?? "");
  } catch {
    return null;
  }
  const parsed = Frontmatter.safeParse(data);
  if (!parsed.success) return null;
  return {
    name: parsed.data.name ?? null,
    description: parsed.data.description.slice(0, 1024),
    body: match[2] ?? "",
  };
}

function normalizePosix(path: string): string {
  const parts: string[] = [];
  for (const segment of path.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === ".." && parts.length > 0 && parts[parts.length - 1] !== "..") parts.pop();
    else parts.push(segment);
  }
  return parts.length > 0 ? parts.join("/") : ".";
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

function folderName(path: string): string {
  const index = path.lastIndexOf("/");
  return index < 0 ? "." : path.slice(0, index);
}

export function safeRelativePath(path: string): string | null {
  const unified = path.replace(/\\/g, "/");
  if (unified.startsWith("/") || /^[A-Za-z]:/.test(unified)) return null;
  const normalized = normalizePosix(unified);
  if (normalized === "." || normalized.startsWith("../") || normalized === "..") return null;
  if (normalized.split("/").some((segment) => ignoredSegments.has(segment))) return null;
  return normalized;
}

export function isScript(path: string): boolean {
  return scriptPattern.test(path) || path.split("/").includes("scripts");
}

export function isTextFile(bytes: Uint8Array): boolean {
  const sample = bytes.subarray(0, 8000);
  return !sample.includes(0);
}

export type FoundSkill = { root: string; result: SkillPackage | { problem: SkillImportProblem } };

export function findSkills(entries: SkillFiles, fallbackName: string): FoundSkill[] {
  const roots = [...entries.keys()]
    .filter((path) => baseName(path) === skillFileName)
    .map((path) => folderName(path))
    .sort((a, b) => a.length - b.length);
  const chosen: string[] = [];
  for (const root of roots) {
    if (chosen.some((parent) => parent === "." || root.startsWith(`${parent}/`))) continue;
    chosen.push(root);
  }
  return chosen.map((root) => ({ root, result: packageAt(entries, root, fallbackName) }));
}

function packageAt(
  entries: SkillFiles,
  root: string,
  fallbackName: string,
): SkillPackage | { problem: SkillImportProblem } {
  const prefix = root === "." ? "" : `${root}/`;
  const files: SkillFiles = new Map();
  let total = 0;
  for (const [path, bytes] of entries) {
    if (!path.startsWith(prefix)) continue;
    const relative = path.slice(prefix.length);
    if (!relative) continue;
    if (bytes.byteLength > maxSkillFileBytes) return { problem: "too_large" };
    total += bytes.byteLength;
    if (total > maxSkillBytes || files.size >= maxSkillFiles) return { problem: "too_large" };
    files.set(relative, bytes);
  }
  const markdown = files.get(skillFileName);
  if (!markdown) return { problem: "no_skill" };
  const parsed = parseSkillMarkdown(new TextDecoder().decode(markdown));
  if (!parsed) return { problem: "bad_frontmatter" };
  const name = slugifySkillName(parsed.name ?? "") || slugifySkillName(root === "." ? fallbackName : baseName(root));
  if (!name) return { problem: "bad_frontmatter" };
  return { name, description: parsed.description, files };
}

export function skillTemplate(name: string, description: string): string {
  const quoted = JSON.stringify(description);
  return `---\nname: ${name}\ndescription: ${quoted}\n---\n\n# ${name}\n\n## Steps\n\n1. \n`;
}

export type SkillArchive = { ok: true; files: SkillFiles } | { ok: false; problem: "too_large" | "unreadable" };

class ArchiveTooLarge extends Error {}

export function readSkillArchive(bytes: Uint8Array): SkillArchive {
  if (bytes.byteLength > maxArchiveBytes) return { ok: false, problem: "too_large" };
  let total = 0;
  let count = 0;
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(bytes, {
      filter: (file) => {
        if (file.name.endsWith("/")) return false;
        count += 1;
        total += file.originalSize;
        if (count > maxSkillFiles * 5 || total > maxSkillBytes * 5 || file.originalSize > maxSkillFileBytes) {
          throw new ArchiveTooLarge();
        }
        return safeRelativePath(file.name) !== null;
      },
    });
  } catch (error) {
    return { ok: false, problem: error instanceof ArchiveTooLarge ? "too_large" : "unreadable" };
  }
  const files: SkillFiles = new Map();
  for (const [name, data] of Object.entries(entries)) {
    const safe = safeRelativePath(name);
    if (safe) files.set(safe, data);
  }
  return { ok: true, files };
}
