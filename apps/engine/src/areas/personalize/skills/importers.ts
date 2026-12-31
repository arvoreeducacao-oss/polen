import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join, relative, resolve, sep } from "node:path";
import { z } from "zod";
import type { EngineMode } from "../../../config.ts";
import { outboundFetch } from "../../../net/outbound-fetch.ts";
import { checkConnectorUrl } from "../connectors/policy.ts";
import {
  maxArchiveBytes,
  maxSkillBytes,
  maxSkillFileBytes,
  maxSkillFiles,
  parseSkillMarkdown,
  readSkillArchive,
  safeRelativePath,
  skillFileName,
  type SkillFiles,
} from "@polen/shared/skill-package";
import { brand } from "@polen/shared/brand";

export class ImportError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

export function readZip(bytes: Uint8Array): SkillFiles {
  const archive = readSkillArchive(bytes);
  if (!archive.ok) throw new ImportError(archive.problem);
  return archive.files;
}

export async function readFolder(path: string): Promise<SkillFiles> {
  const root = resolve(path === "~" ? homedir() : path.startsWith("~/") ? join(homedir(), path.slice(2)) : path);
  const info = await stat(root).catch(() => null);
  if (!info?.isDirectory()) throw new ImportError("not_a_folder");
  const files: SkillFiles = new Map();
  let total = 0;
  const walk = async (folder: string, depth: number): Promise<void> => {
    if (depth > 6) return;
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const full = join(folder, entry.name);
      const relativePath = relative(root, full).split(sep).join("/");
      if (!safeRelativePath(relativePath)) continue;
      if (entry.isDirectory()) {
        await walk(full, depth + 1);
      } else if (entry.isFile()) {
        const size = (await stat(full)).size;
        if (size > maxSkillFileBytes) continue;
        total += size;
        if (total > maxSkillBytes * 5 || files.size > maxSkillFiles * 5) throw new ImportError("too_large");
        files.set(relativePath, await readFile(full));
      }
    }
  };
  await walk(root, 0);
  return files;
}

async function safeFetch(url: string, mode: EngineMode, accept: string): Promise<Response> {
  const send = outboundFetch(mode) ?? fetch;
  let current = url;
  for (let hop = 0; hop < 4; hop += 1) {
    const verdict = checkConnectorUrl(current, mode);
    if (!verdict.ok) throw new ImportError(`url_${verdict.reason}`);
    const response = await send(verdict.url, {
      redirect: "manual",
      headers: { accept, "user-agent": brand.slug },
      signal: AbortSignal.timeout(20_000),
    }).catch(() => {
      throw new ImportError("unreachable");
    });
    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      current = new URL(location, verdict.url).toString();
      continue;
    }
    if (!response.ok) throw new ImportError("unreachable");
    return response;
  }
  throw new ImportError("unreachable");
}

async function limitedBytes(response: Response): Promise<Uint8Array> {
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (declared > maxArchiveBytes) throw new ImportError("too_large");
  const buffer = new Uint8Array(await response.arrayBuffer());
  if (buffer.byteLength > maxArchiveBytes) throw new ImportError("too_large");
  return buffer;
}

const GithubEntry = z.object({
  type: z.string(),
  path: z.string(),
  size: z.number().optional(),
  download_url: z.string().nullable().optional(),
});

type GithubFolder = { owner: string; repo: string; ref: string; path: string };

export function githubFolder(url: URL): GithubFolder | null {
  if (url.hostname !== "github.com") return null;
  const parts = url.pathname.split("/").filter(Boolean);
  const [owner, repo, kind, ref, ...rest] = parts;
  if (!owner || !repo) return null;
  if (!kind) return { owner, repo, ref: "HEAD", path: "" };
  if ((kind !== "tree" && kind !== "blob") || !ref) return null;
  const path = kind === "blob" && rest.at(-1) === skillFileName ? rest.slice(0, -1) : rest;
  return { owner, repo, ref, path: path.join("/") };
}

async function readGithubFolder(folder: GithubFolder, mode: EngineMode): Promise<SkillFiles> {
  const files: SkillFiles = new Map();
  let total = 0;
  let requests = 0;
  const walk = async (path: string): Promise<void> => {
    requests += 1;
    if (requests > 40) throw new ImportError("too_large");
    const api = `https://api.github.com/repos/${folder.owner}/${folder.repo}/contents/${path}?ref=${encodeURIComponent(folder.ref)}`;
    const response = await safeFetch(api, mode, "application/vnd.github+json");
    const listing = z.array(GithubEntry).safeParse(await response.json());
    if (!listing.success) throw new ImportError("unreadable");
    for (const entry of listing.data) {
      const relativePath = folder.path ? entry.path.slice(folder.path.length + 1) : entry.path;
      if (!safeRelativePath(relativePath)) continue;
      if (entry.type === "dir") await walk(entry.path);
      else if (entry.type === "file" && entry.download_url) {
        if ((entry.size ?? 0) > maxSkillFileBytes) continue;
        total += entry.size ?? 0;
        if (total > maxSkillBytes || files.size >= maxSkillFiles) throw new ImportError("too_large");
        files.set(relativePath, await limitedBytes(await safeFetch(entry.download_url, mode, "*/*")));
      }
    }
  };
  await walk(folder.path);
  return files;
}

export async function readUrl(url: string, mode: EngineMode): Promise<{ files: SkillFiles; name: string }> {
  const parsed = new URL(url);
  const folder = githubFolder(parsed);
  if (folder) {
    return { files: await readGithubFolder(folder, mode), name: basename(folder.path) || folder.repo };
  }
  const response = await safeFetch(url, mode, "application/zip, text/markdown, text/plain, */*");
  const bytes = await limitedBytes(response);
  const looksZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  const name = basename(parsed.pathname).replace(/\.(zip|skill|md)$/i, "") || parsed.hostname;
  if (looksZip) return { files: readZip(bytes), name };
  const text = new TextDecoder().decode(bytes);
  if (!parseSkillMarkdown(text)) throw new ImportError("no_skill");
  return { files: new Map([[skillFileName, bytes]]), name };
}

export function claudeSkillsFolder(): string {
  return join(homedir(), ".claude", "skills");
}

export async function listLocalSkills(): Promise<{ name: string; description: string; path: string }[]> {
  const root = claudeSkillsFolder();
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  const found: { name: string; description: string; path: string }[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    const path = join(root, entry.name);
    const text = await readFile(join(path, skillFileName), "utf8").catch(() => null);
    if (!text) continue;
    const parsed = parseSkillMarkdown(text);
    if (!parsed) continue;
    found.push({ name: parsed.name ?? entry.name, description: parsed.description, path });
  }
  return found.sort((a, b) => a.name.localeCompare(b.name));
}
