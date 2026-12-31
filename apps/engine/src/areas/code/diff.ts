import { join } from "node:path";
import type { DiffFile, DiffHunk, SessionDiff } from "@polen/shared";
import { localWorkspace, type WorkspaceHost } from "../../workspace-host/index.ts";
import { readText } from "./files.ts";
import { runGit } from "./git.ts";
import type { CodeSessionRow } from "./schema.ts";

const lineLimitPerFile = 4000;
const untrackedLimit = 200;
const untrackedSizeLimit = 512_000;

function unquote(path: string): string {
  if (!path.startsWith('"')) return path;
  try {
    return JSON.parse(path) as string;
  } catch {
    return path.slice(1, -1);
  }
}

function stripPrefix(path: string): string {
  const clean = unquote(path);
  return clean.startsWith("a/") || clean.startsWith("b/") ? clean.slice(2) : clean;
}

export function parseUnifiedDiff(text: string): DiffFile[] {
  const files: DiffFile[] = [];
  let file: DiffFile | null = null;
  let hunk: DiffHunk | null = null;
  let oldLine = 0;
  let newLine = 0;
  let lines = 0;
  for (const raw of text.split("\n")) {
    if (raw.startsWith("diff --git ")) {
      const match = /^diff --git (".*?"|\S+) (".*?"|\S+)$/.exec(raw);
      file = {
        path: match ? stripPrefix(match[2] ?? "") : raw.slice(11),
        oldPath: null,
        status: "modified",
        additions: 0,
        deletions: 0,
        binary: false,
        truncated: false,
        hunks: [],
      };
      files.push(file);
      hunk = null;
      lines = 0;
      continue;
    }
    if (!file) continue;
    if (!hunk) {
      if (raw.startsWith("new file mode")) file.status = "added";
      else if (raw.startsWith("deleted file mode")) file.status = "deleted";
      else if (raw.startsWith("rename from ")) {
        file.status = "renamed";
        file.oldPath = unquote(raw.slice(12));
      } else if (raw.startsWith("rename to ")) file.path = unquote(raw.slice(10));
      else if (raw.startsWith("Binary files ") || raw.startsWith("GIT binary patch")) file.binary = true;
      else if (raw.startsWith("+++ ") && raw !== "+++ /dev/null") file.path = stripPrefix(raw.slice(4));
    }
    const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(raw);
    if (header) {
      oldLine = Number(header[1]);
      newLine = Number(header[2]);
      hunk = { header: raw, lines: [] };
      file.hunks.push(hunk);
      continue;
    }
    if (!hunk) continue;
    const marker = raw[0];
    if (marker === "+") {
      file.additions += 1;
      if (lines++ < lineLimitPerFile)
        hunk.lines.push({ kind: "add", oldNumber: null, newNumber: newLine, text: raw.slice(1) });
      else file.truncated = true;
      newLine += 1;
    } else if (marker === "-") {
      file.deletions += 1;
      if (lines++ < lineLimitPerFile)
        hunk.lines.push({ kind: "del", oldNumber: oldLine, newNumber: null, text: raw.slice(1) });
      else file.truncated = true;
      oldLine += 1;
    } else if (marker === " ") {
      if (lines++ < lineLimitPerFile) {
        hunk.lines.push({ kind: "context", oldNumber: oldLine, newNumber: newLine, text: raw.slice(1) });
      } else file.truncated = true;
      oldLine += 1;
      newLine += 1;
    }
  }
  return files;
}

async function untrackedFile(root: string, path: string, workspace: WorkspaceHost): Promise<DiffFile> {
  const full = join(root, path);
  const base: DiffFile = {
    path,
    oldPath: null,
    status: "added",
    additions: 0,
    deletions: 0,
    binary: false,
    truncated: false,
    hunks: [],
  };
  const info = await workspace.files.stat(full).catch(() => null);
  if (info?.type !== "file") return base;
  if (info.size > untrackedSizeLimit) return { ...base, truncated: true };
  const file = await readText(workspace.files, full, untrackedSizeLimit).catch(() => null);
  if (!file || file.binary || file.text === null) return { ...base, binary: true };
  const lines = file.text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  const shown = lines.slice(0, lineLimitPerFile);
  return {
    ...base,
    additions: lines.length,
    truncated: lines.length > shown.length,
    hunks:
      lines.length === 0
        ? []
        : [
            {
              header: `@@ -0,0 +1,${lines.length} @@`,
              lines: shown.map((line, index) => ({
                kind: "add" as const,
                oldNumber: null,
                newNumber: index + 1,
                text: line,
              })),
            },
          ],
  };
}

export async function sessionDiff(
  session: CodeSessionRow,
  workspace: WorkspaceHost = localWorkspace,
): Promise<SessionDiff> {
  const host = workspace.processes;
  const empty = {
    baseBranch: session.baseBranch,
    branch: session.branch,
    files: [],
    uncommitted: 0,
    ahead: 0,
  };
  if (!session.isGit) return { ...empty, available: false, reason: "not_git" };
  if (!session.baseCommit) return { ...empty, available: false, reason: "no_base" };
  const tracked = await runGit(
    session.workPath,
    ["-c", "core.quotepath=off", "diff", "--no-color", "--no-ext-diff", "--find-renames", session.baseCommit, "--"],
    { host },
  );
  const files = tracked.code === 0 ? parseUnifiedDiff(tracked.stdout) : [];
  const others = await runGit(session.workPath, ["ls-files", "--others", "--exclude-standard", "-z"], { host });
  const untracked = others.code === 0 ? others.stdout.split("\0").filter(Boolean).slice(0, untrackedLimit) : [];
  for (const path of untracked) files.push(await untrackedFile(session.workPath, path, workspace));
  const status = await runGit(session.workPath, ["status", "--porcelain", "-z"], { host });
  const ahead = await runGit(session.workPath, ["rev-list", "--count", `${session.baseCommit}..HEAD`], { host });
  return {
    ...empty,
    available: true,
    reason: null,
    files: files.sort((a, b) => a.path.localeCompare(b.path)),
    uncommitted: status.code === 0 ? status.stdout.split("\0").filter(Boolean).length : 0,
    ahead: ahead.code === 0 ? Number(ahead.stdout.trim()) || 0 : 0,
  };
}
