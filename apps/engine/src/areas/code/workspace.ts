import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";
import { WorkspaceFileError, localFiles, type FileHost } from "../../workspace-host/index.ts";

export class OutsideWorkspaceError extends Error {
  constructor() {
    super("outside_workspace");
    this.name = "OutsideWorkspaceError";
  }
}

export function expandHome(input: string, home: string = homedir()): string {
  if (input === "~") return home;
  if (input.startsWith("~/")) return join(home, input.slice(2));
  return input;
}

export function isInside(root: string, candidate: string): boolean {
  return candidate === root || candidate.startsWith(root.endsWith(sep) ? root : root + sep);
}

async function realpathOfDeepestExisting(target: string, files: FileHost): Promise<string> {
  const missing: string[] = [];
  let current = target;
  while (true) {
    try {
      const real = await files.realpath(current);
      return missing.length > 0 ? join(real, ...missing.reverse()) : real;
    } catch (error) {
      if (error instanceof WorkspaceFileError && error.code === "outside_root") throw new OutsideWorkspaceError();
      if (!(error instanceof WorkspaceFileError) || error.code !== "not_found") throw error;
      const parent = dirname(current);
      if (parent === current) throw error;
      missing.push(basename(current));
      current = parent;
    }
  }
}

export async function resolveInside(root: string, input: string, files: FileHost = localFiles): Promise<string> {
  if (input.includes("\0")) throw new OutsideWorkspaceError();
  const realRoot = await files.realpath(root);
  const expanded = expandHome(input.trim() || ".");
  const candidate = isAbsolute(expanded) ? resolve(expanded) : resolve(realRoot, expanded);
  const real = await realpathOfDeepestExisting(candidate, files);
  if (!isInside(realRoot, real)) throw new OutsideWorkspaceError();
  return real;
}

export async function relativeInside(
  root: string,
  input: string,
  files: FileHost = localFiles,
): Promise<{ absolute: string; relative: string }> {
  const absolute = await resolveInside(root, input, files);
  const realRoot = await files.realpath(root);
  return { absolute, relative: relative(realRoot, absolute).split(sep).join(posix.sep) };
}

const secretName =
  /(^|_)(API_?KEY|KEY|TOKEN|SECRET|PASSWORD|PASSWD|PASS|CREDENTIALS?|PRIVATE|AUTH|SESSION|COOKIE|DSN)(_|$)/i;
const secretPrefixes = [
  "POLEN_",
  "MOSS_",
  "ANTHROPIC_",
  "OPENAI_",
  "OPENROUTER_",
  "GEMINI_",
  "GOOGLE_",
  "MISTRAL_",
  "AI_GATEWAY_",
  "AWS_",
  "AZURE_",
  "CLAUDE_CODE_",
  "CODEX_",
  "NPM_CONFIG__AUTH",
];

export function looksSecret(name: string): boolean {
  const upper = name.toUpperCase();
  return secretPrefixes.some((prefix) => upper.startsWith(prefix)) || secretName.test(upper);
}

export function agentEnv(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(source)) {
    if (value === undefined || looksSecret(name)) continue;
    env[name] = value;
  }
  return env;
}
