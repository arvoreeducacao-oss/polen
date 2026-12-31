import { join, relative, sep } from "node:path";
import type { FileContent, FileEntry } from "@polen/shared";
import { fileReadLimit, localWorkspace, type FileHost, type WorkspaceHost } from "../../workspace-host/index.ts";
import { runGit } from "./git.ts";
import { relativeInside } from "./workspace.ts";

export const skippedDirectories = new Set([
  ".git",
  "node_modules",
  ".next",
  ".turbo",
  ".cache",
  "dist",
  "build",
  "coverage",
  ".venv",
  "venv",
  "__pycache__",
  "target",
  ".gradle",
  "Pods",
  "vendor",
]);

const readLimitBytes = 1_000_000;

export function toPosix(path: string): string {
  return path.split(sep).join("/");
}

export function isBinary(bytes: Buffer): boolean {
  return bytes.subarray(0, 8000).includes(0);
}

export async function readText(
  files: FileHost,
  path: string,
  maxBytes: number,
): Promise<{ size: number; binary: boolean; truncated: boolean; text: string | null }> {
  const info = await files.stat(path);
  if (!info) throw new Error("not_found");
  if (info.type !== "file") throw new Error("not_a_file");
  if (info.size > fileReadLimit) return { size: info.size, binary: false, truncated: true, text: null };
  const bytes = await files.readFile(path, { maxBytes: fileReadLimit });
  if (isBinary(bytes)) return { size: info.size, binary: true, truncated: false, text: null };
  const truncated = bytes.length > maxBytes;
  return { size: info.size, binary: false, truncated, text: bytes.subarray(0, maxBytes).toString("utf8") };
}

export async function listDirectory(
  root: string,
  input: string,
  workspace: WorkspaceHost = localWorkspace,
): Promise<FileEntry[]> {
  const { absolute, relative: relativePath } = await relativeInside(root, input, workspace.files);
  const entries = await workspace.files.readdir(absolute);
  const result: FileEntry[] = [];
  for (const entry of entries) {
    if (entry.name === ".git") continue;
    const path = relativePath ? `${relativePath}/${entry.name}` : entry.name;
    const type = entry.type === "symlink" ? "symlink" : entry.type === "directory" ? "directory" : "file";
    const size =
      type === "file"
        ? ((await workspace.files.stat(join(absolute, entry.name)).catch(() => null))?.size ?? null)
        : null;
    result.push({ name: entry.name, path, type, size });
  }
  return result.sort((a, b) => {
    if (a.type === "directory" && b.type !== "directory") return -1;
    if (b.type === "directory" && a.type !== "directory") return 1;
    return a.name.localeCompare(b.name);
  });
}

export async function readFileContent(
  root: string,
  input: string,
  workspace: WorkspaceHost = localWorkspace,
): Promise<FileContent> {
  const { absolute, relative: relativePath } = await relativeInside(root, input, workspace.files);
  const file = await readText(workspace.files, absolute, readLimitBytes);
  return { path: relativePath, size: file.size, binary: file.binary, truncated: file.truncated, text: file.text };
}

export async function filesUnder(
  root: string,
  directory: string,
  options: { isGit: boolean; limit: number; workspace?: WorkspaceHost },
): Promise<string[]> {
  const workspace = options.workspace ?? localWorkspace;
  if (options.isGit) {
    const result = await runGit(directory, ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], {
      host: workspace.processes,
    });
    if (result.code === 0) {
      return result.stdout
        .split("\0")
        .filter(Boolean)
        .slice(0, options.limit)
        .map((path) => toPosix(relative(root, join(directory, path))));
    }
  }
  const found: string[] = [];
  const walk = async (current: string, depth: number): Promise<void> => {
    if (found.length >= options.limit || depth > 12) return;
    const entries = await workspace.files.readdir(current).catch(() => []);
    for (const entry of entries) {
      if (found.length >= options.limit) return;
      if (entry.type === "directory") {
        if (!skippedDirectories.has(entry.name)) await walk(join(current, entry.name), depth + 1);
      } else if (entry.type === "file") {
        found.push(toPosix(relative(root, join(current, entry.name))));
      }
    }
  };
  await walk(directory, 0);
  return found;
}

export function globToRegExp(glob: string): RegExp {
  let pattern = "";
  for (let index = 0; index < glob.length; index += 1) {
    const char = glob[index] ?? "";
    if (char === "*") {
      if (glob[index + 1] === "*") {
        const slash = glob[index + 2] === "/";
        pattern += slash ? "(?:.*/)?" : ".*";
        index += slash ? 2 : 1;
      } else {
        pattern += "[^/]*";
      }
    } else if (char === "?") {
      pattern += "[^/]";
    } else if (char === "{") {
      const close = glob.indexOf("}", index);
      if (close > index) {
        const options = glob
          .slice(index + 1, close)
          .split(",")
          .map((option) => option.replace(/[.+^${}()|[\]\\]/g, "\\$&"));
        pattern += `(?:${options.join("|")})`;
        index = close;
      } else {
        pattern += "\\{";
      }
    } else {
      pattern += char.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${pattern}$`);
}

export function matchesGlob(path: string, glob: string): boolean {
  const regex = globToRegExp(glob);
  if (glob.includes("/")) return regex.test(path);
  return regex.test(path.split("/").pop() ?? path);
}
