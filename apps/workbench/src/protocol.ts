import { z } from "zod";

const EnvName = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/);
const Env = z.record(EnvName, z.string().max(100_000)).default({});
const Size = z.number().int().min(1).max(1000);
const Root = z.string().min(1).max(4096).startsWith("/").optional();

export const RunRequest = z
  .object({
    command: z.string().min(1).max(100_000).optional(),
    argv: z.array(z.string().max(100_000)).min(1).max(1000).optional(),
    cwd: z.string().min(1).max(4096),
    root: Root,
    env: Env,
    stdin: z.string().max(10_000_000).optional(),
    timeoutMs: z
      .number()
      .int()
      .min(1000)
      .max(60 * 60 * 1000)
      .default(120_000),
  })
  .refine((request) => (request.command === undefined) !== (request.argv === undefined));
export type RunRequest = z.input<typeof RunRequest>;

export const RunFailure = z.enum(["invalid", "outside_root", "spawn_failed"]);
export type RunFailure = z.infer<typeof RunFailure>;

export const OutputStream = z.enum(["stdout", "stderr"]);
export type OutputStream = z.infer<typeof OutputStream>;

export const RunEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("output"), data: z.string(), stream: OutputStream.default("stdout") }),
  z.object({
    type: z.literal("exit"),
    code: z.number().int().nullable(),
    timedOut: z.boolean(),
    truncated: z.boolean(),
  }),
  z.object({ type: z.literal("error"), reason: RunFailure }),
]);
export type RunEvent = z.infer<typeof RunEvent>;

export const TerminalOpen = z.object({
  type: z.literal("open"),
  file: z.string().min(1).max(4096),
  args: z.array(z.string().max(100_000)).max(1000).default([]),
  cwd: z.string().min(1).max(4096),
  root: Root,
  cols: Size,
  rows: Size,
  env: Env,
});
export type TerminalOpen = z.input<typeof TerminalOpen>;

export const TerminalClientMessage = z.discriminatedUnion("type", [
  TerminalOpen,
  z.object({ type: z.literal("input"), data: z.string().max(1_000_000) }),
  z.object({ type: z.literal("resize"), cols: Size, rows: Size }),
]);
export type TerminalClientMessage = z.input<typeof TerminalClientMessage>;

export const TerminalFailure = z.enum(["invalid", "outside_root", "spawn_failed", "unavailable"]);

export const TerminalServerMessage = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ready") }),
  z.object({ type: z.literal("output"), data: z.string() }),
  z.object({ type: z.literal("exit"), code: z.number().int().nullable() }),
  z.object({ type: z.literal("error"), reason: TerminalFailure }),
]);
export type TerminalServerMessage = z.infer<typeof TerminalServerMessage>;

const WorkPath = z.string().min(1).max(4096).startsWith("/");
export const fileLimit = 10 * 1024 * 1024;
export const largeFileLimit = 30 * 1024 * 1024;

const ignoredInFileNames = /[\u200c-\u200f\u202a-\u202e\u206a-\u206f\ufeff]/g;

export function touchesGitFolder(path: string): boolean {
  return path
    .split("/")
    .some((segment) => segment.normalize("NFC").replace(ignoredInFileNames, "").toLowerCase() === ".git");
}

export const FsRequest = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("read"),
    path: WorkPath,
    root: Root,
    maxBytes: z.number().int().min(1).max(largeFileLimit).default(fileLimit),
    start: z.number().int().min(0).optional(),
  }),
  z.object({
    op: z.literal("write"),
    path: WorkPath,
    root: Root,
    data: z.base64().max(Math.ceil(fileLimit / 3) * 4),
    mode: z.number().int().min(0).max(0o777).optional(),
  }),
  z.object({ op: z.literal("list"), path: WorkPath, root: Root }),
  z.object({ op: z.literal("stat"), path: WorkPath, root: Root }),
  z.object({ op: z.literal("realpath"), path: WorkPath, root: Root }),
  z.object({ op: z.literal("mkdir"), path: WorkPath, root: Root, recursive: z.boolean().default(false) }),
  z.object({
    op: z.literal("remove"),
    path: WorkPath,
    root: Root,
    recursive: z.boolean().default(false),
    force: z.boolean().default(false),
  }),
]);
export type FsRequest = z.input<typeof FsRequest>;
export type FsOperation = z.output<typeof FsRequest>;

export const FsFailure = z.enum([
  "invalid",
  "outside_root",
  "not_found",
  "too_large",
  "not_a_file",
  "not_a_directory",
  "exists",
  "failed",
]);
export type FsFailure = z.infer<typeof FsFailure>;

export const EntryType = z.enum(["file", "directory", "symlink", "other"]);
export type EntryType = z.infer<typeof EntryType>;

export const DirEntry = z.object({ name: z.string(), type: EntryType });
export type DirEntry = z.infer<typeof DirEntry>;

export const FileInfo = z.object({ type: EntryType, size: z.number(), mtimeMs: z.number() });
export type FileInfo = z.infer<typeof FileInfo>;

export const FsResponse = z.union([
  z.object({ ok: z.literal(false), error: FsFailure }),
  z.object({
    ok: z.literal(true),
    data: z.base64().optional(),
    entries: z.array(DirEntry).optional(),
    info: FileInfo.nullable().optional(),
    path: z.string().optional(),
  }),
]);
export type FsResponse = z.infer<typeof FsResponse>;

export const runPath = "/run";
export const fsPath = "/fs";
export const terminalPath = "/terminal";
export const healthPath = "/health";
export const workbenchProtocol = 6;
export const workbenchProtocolHeader = "x-polen-workbench-protocol";
