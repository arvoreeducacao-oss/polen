import { localProcesses, type CommandConsent, type ExecResult, type ProcessHost } from "../../workspace-host/index.ts";

export type GitResult = ExecResult;

export function gitEnv(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return { ...source, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", LC_ALL: "C" };
}

export function runGit(
  cwd: string,
  args: string[],
  options: {
    env?: NodeJS.ProcessEnv;
    timeoutMs?: number;
    maxBuffer?: number;
    host?: ProcessHost;
    consent?: CommandConsent;
  } = {},
): Promise<GitResult> {
  return (options.host ?? localProcesses).execFile({
    file: "git",
    args,
    cwd,
    env: options.env ?? gitEnv(),
    timeoutMs: options.timeoutMs ?? 30_000,
    maxBuffer: options.maxBuffer ?? 20 * 1024 * 1024,
    consent: options.consent ?? "engine",
  });
}

export async function repositoryRoot(path: string, host?: ProcessHost): Promise<string | null> {
  const result = await runGit(path, ["rev-parse", "--show-toplevel"], { host });
  return result.code === 0 ? result.stdout.trim() || null : null;
}

export async function currentBranch(path: string, host?: ProcessHost): Promise<string | null> {
  const result = await runGit(path, ["symbolic-ref", "--quiet", "--short", "HEAD"], { host });
  return result.code === 0 ? result.stdout.trim() || null : null;
}

export async function listBranches(path: string, host?: ProcessHost): Promise<string[]> {
  const result = await runGit(
    path,
    ["for-each-ref", "--sort=-committerdate", "--format=%(refname:short)", "refs/heads"],
    { host },
  );
  if (result.code !== 0) return [];
  return result.stdout
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

export async function commitOf(path: string, ref: string, host?: ProcessHost): Promise<string | null> {
  const result = await runGit(path, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { host });
  return result.code === 0 ? result.stdout.trim() || null : null;
}

export async function isValidBranchName(path: string, name: string, host?: ProcessHost): Promise<boolean> {
  if (name.startsWith("-")) return false;
  const result = await runGit(path, ["check-ref-format", "--branch", name], { host });
  return result.code === 0;
}

export async function addWorktree(input: {
  repository: string;
  path: string;
  branch: string;
  base: string;
  host?: ProcessHost;
}): Promise<boolean> {
  const result = await runGit(input.repository, ["worktree", "add", "-b", input.branch, "--", input.path, input.base], {
    timeoutMs: 120_000,
    host: input.host,
  });
  return result.code === 0;
}

export function branchSlug(text: string): string {
  const slug = text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (slug.length <= 32) return slug || "session";
  const cut = slug.slice(0, 33);
  const lastHyphen = cut.lastIndexOf("-");
  return (lastHyphen > 12 ? cut.slice(0, lastHyphen) : slug.slice(0, 32)).replace(/-+$/g, "");
}
