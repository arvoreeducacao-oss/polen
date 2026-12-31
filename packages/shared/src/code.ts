import { z } from "zod";
import type { ProviderId } from "./connections.ts";
import { Effort, ModelSelection } from "./models.ts";

export const CodeEngine = z.enum(["claude_code", "codex", "moss_agent"]);
export type CodeEngine = z.infer<typeof CodeEngine>;

export const CodeRunsOn = z.enum(["this_computer", "cloud", "desktop"]);
export type CodeRunsOn = z.infer<typeof CodeRunsOn>;

export const PermissionMode = z.enum(["ask", "edits", "auto"]);
export type PermissionMode = z.infer<typeof PermissionMode>;

export const CodeSessionStatus = z.enum(["running", "needs_you", "done", "stopped", "error", "idle"]);
export type CodeSessionStatus = z.infer<typeof CodeSessionStatus>;

export const PullRequestChecks = z.enum(["passing", "failing", "running", "merged", "closed"]);
export type PullRequestChecks = z.infer<typeof PullRequestChecks>;

export const PullRequestInfo = z.object({
  number: z.number().int(),
  url: z.string(),
  draft: z.boolean(),
  checks: PullRequestChecks.nullable().optional(),
});
export type PullRequestInfo = z.infer<typeof PullRequestInfo>;

export const startCodeWorkToolName = "start_code_work";

export const browserToolName = "browser";
export const browserActions = ["open", "read", "click", "type", "select", "press", "back"] as const;
export type BrowserAction = (typeof browserActions)[number];

export const CodeSession = z.object({
  id: z.string(),
  title: z.string(),
  folderPath: z.string(),
  folderName: z.string(),
  workPath: z.string(),
  folderMissing: z.boolean(),
  isGit: z.boolean(),
  scratch: z.boolean(),
  baseBranch: z.string().nullable(),
  baseCommit: z.string().nullable(),
  branch: z.string().nullable(),
  runsOn: CodeRunsOn,
  device: z.object({ id: z.string(), name: z.string().nullable() }).nullable().optional(),
  permissionMode: PermissionMode,
  planFirst: z.boolean(),
  engine: CodeEngine.nullable(),
  model: ModelSelection.nullable(),
  modelLabel: z.string().nullable(),
  status: CodeSessionStatus,
  pullRequest: PullRequestInfo.nullable(),
  turnStartedAt: z.string().nullable(),
  turnFinishedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type CodeSession = z.infer<typeof CodeSession>;

export const CodeFolder = z.object({
  path: z.string(),
  name: z.string(),
  isGit: z.boolean(),
  branch: z.string().nullable(),
  lastUsedAt: z.string(),
});
export type CodeFolder = z.infer<typeof CodeFolder>;

export const FolderPathBody = z.object({ path: z.string().trim().min(1).max(4096) });

export const SaveSessionFileBody = z.object({ path: z.string().min(1).max(4096) });
export type SaveSessionFileBody = z.infer<typeof SaveSessionFileBody>;

export const SavedSessionFile = z.object({ id: z.string(), name: z.string(), mime: z.string(), size: z.number() });
export type SavedSessionFile = z.infer<typeof SavedSessionFile>;

export const MoveToProjectBody = z.object({
  projectId: z
    .string()
    .min(1)
    .max(128)
    .regex(/^[A-Za-z0-9_-]+$/),
  name: z.string().trim().min(1).max(120),
  path: z.string().trim().min(1).max(4096).optional(),
});
export type MoveToProjectBody = z.infer<typeof MoveToProjectBody>;

export const ProjectFolder = z.object({
  path: z.string(),
  name: z.string(),
  isGit: z.boolean(),
  branch: z.string().nullable(),
  missing: z.boolean(),
  startsChats: z.boolean(),
});
export type ProjectFolder = z.infer<typeof ProjectFolder>;

export const SetProjectFolderBody = z.object({
  folderPath: z.string().trim().min(1).max(4096),
  startsChats: z.boolean().default(true),
});
export type SetProjectFolderBody = z.infer<typeof SetProjectFolderBody>;

export const UpdateProjectFolderBody = z.object({ startsChats: z.boolean() });
export type UpdateProjectFolderBody = z.infer<typeof UpdateProjectFolderBody>;

export const FolderSuggestion = z.object({ name: z.string(), path: z.string() });
export type FolderSuggestion = z.infer<typeof FolderSuggestion>;

export const CreateCodeSessionBody = z.object({
  folderPath: z.string().trim().min(1).max(4096),
  baseBranch: z.string().trim().min(1).max(255).optional(),
  runsOn: CodeRunsOn.default("this_computer"),
  deviceId: z
    .string()
    .regex(/^dev_[a-z0-9]{16}$/)
    .optional(),
  model: ModelSelection,
  effort: Effort.optional(),
  permissionMode: PermissionMode.default("ask"),
  planFirst: z.boolean().default(false),
  text: z.string().max(200_000),
  attachmentIds: z.array(z.string()).max(20).default([]),
  projectId: z.string().trim().min(1).max(64).optional(),
  engine: CodeEngine.optional(),
});
export type CreateCodeSessionBody = z.infer<typeof CreateCodeSessionBody>;

export const AttachFolderBody = z.object({
  folderPath: z.string().trim().min(1).max(4096),
  baseBranch: z.string().trim().min(1).max(255).optional(),
  runsOn: CodeRunsOn.default("this_computer"),
  deviceId: z
    .string()
    .regex(/^dev_[a-z0-9]{16}$/)
    .optional(),
  permissionMode: PermissionMode.default("ask"),
  planFirst: z.boolean().default(false),
});
export type AttachFolderBody = z.infer<typeof AttachFolderBody>;

export const RelocateFolderBody = z.object({
  folderPath: z.string().trim().min(1).max(4096),
});
export type RelocateFolderBody = z.infer<typeof RelocateFolderBody>;

export const UpdateCodeSessionBody = z.object({
  permissionMode: PermissionMode.optional(),
  engine: CodeEngine.optional(),
});
export type UpdateCodeSessionBody = z.infer<typeof UpdateCodeSessionBody>;

export const SteerBody = z.object({
  text: z.string().max(200_000),
  attachmentIds: z.array(z.string()).max(20).default([]),
  model: ModelSelection.optional(),
  effort: Effort.optional(),
  engine: CodeEngine.optional(),
});
export type SteerBody = z.infer<typeof SteerBody>;

export const FileEntryType = z.enum(["file", "directory", "symlink"]);

export const FileEntry = z.object({
  name: z.string(),
  path: z.string(),
  type: FileEntryType,
  size: z.number().int().nullable(),
});
export type FileEntry = z.infer<typeof FileEntry>;

export const FileContent = z.object({
  path: z.string(),
  size: z.number().int(),
  binary: z.boolean(),
  truncated: z.boolean(),
  text: z.string().nullable(),
});
export type FileContent = z.infer<typeof FileContent>;

export const codeErrorCodes = [
  "not_found",
  "mac_unavailable",
  "folder_missing",
  "folder_not_directory",
  "folder_unreadable",
  "local_only",
  "cloud_unavailable",
  "engine_unsupported",
  "branch_missing",
  "worktree_failed",
  "worktree_dirty",
  "already_attached",
  "folder_present",
  "folder_mismatch",
  "outside_workspace",
  "busy",
  "empty",
  "no_connection",
  "company_blocked",
  "incognito",
  "too_large",
  "destination_taken",
] as const;
export const CodeErrorCode = z.enum(codeErrorCodes);
export type CodeErrorCode = z.infer<typeof CodeErrorCode>;

export function engineForProvider(provider: ProviderId): CodeEngine | null {
  if (provider === "claude_code") return "claude_code";
  if (provider === "codex") return "codex";
  if (provider === "gemini_cli") return null;
  return "moss_agent";
}

export const codeEngineOrder: CodeEngine[] = ["claude_code", "codex", "moss_agent"];

export type EngineSource = { provider: ProviderId; kind?: string; engines?: CodeEngine[] };

export function enginesForConnection(connection: EngineSource): CodeEngine[] {
  if (connection.kind === "company") return codeEngineOrder.filter((engine) => connection.engines?.includes(engine));
  const engine = engineForProvider(connection.provider);
  return engine ? [engine] : [];
}

export function pickEngine(connection: EngineSource, wanted?: CodeEngine | null): CodeEngine | null {
  const engines = enginesForConnection(connection);
  if (wanted) return engines.includes(wanted) ? wanted : null;
  return engines[0] ?? null;
}

export function lineDiffCounts(before: string, after: string): { additions: number; deletions: number } {
  const a = splitLines(before);
  const b = splitLines(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }
  const middleA = a.slice(start, endA);
  const middleB = b.slice(start, endB);
  if (middleA.length === 0 || middleB.length === 0 || middleA.length * middleB.length > 4_000_000) {
    return { additions: middleB.length, deletions: middleA.length };
  }
  let previous = new Array<number>(middleB.length + 1).fill(0);
  for (let i = 1; i <= middleA.length; i += 1) {
    const current = new Array<number>(middleB.length + 1).fill(0);
    for (let j = 1; j <= middleB.length; j += 1) {
      current[j] =
        middleA[i - 1] === middleB[j - 1]
          ? (previous[j - 1] ?? 0) + 1
          : Math.max(previous[j] ?? 0, current[j - 1] ?? 0);
    }
    previous = current;
  }
  const common = previous[middleB.length] ?? 0;
  return { additions: middleB.length - common, deletions: middleA.length - common };
}

function splitLines(text: string): string[] {
  if (text === "") return [];
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

const escape = String.fromCharCode(27);
const bell = String.fromCharCode(7);
const ansiPattern = new RegExp(
  `${escape}(?:\\[[0-?]*[ -/]*[@-~]|\\][^${bell}${escape}]*(?:${bell}|${escape}\\\\)|[@-Z\\\\-_])`,
  "g",
);

export function stripAnsi(text: string): string {
  return text.replace(ansiPattern, "");
}

export const DiffLine = z.object({
  kind: z.enum(["context", "add", "del"]),
  oldNumber: z.number().int().nullable(),
  newNumber: z.number().int().nullable(),
  text: z.string(),
});
export type DiffLine = z.infer<typeof DiffLine>;

export const DiffHunk = z.object({ header: z.string(), lines: z.array(DiffLine) });
export type DiffHunk = z.infer<typeof DiffHunk>;

export const DiffFile = z.object({
  path: z.string(),
  oldPath: z.string().nullable(),
  status: z.enum(["added", "modified", "deleted", "renamed"]),
  additions: z.number().int(),
  deletions: z.number().int(),
  binary: z.boolean(),
  truncated: z.boolean(),
  hunks: z.array(DiffHunk),
});
export type DiffFile = z.infer<typeof DiffFile>;

export const SessionDiff = z.object({
  available: z.boolean(),
  reason: z.enum(["not_git", "no_base"]).nullable(),
  baseBranch: z.string().nullable(),
  branch: z.string().nullable(),
  files: z.array(DiffFile),
  uncommitted: z.number().int(),
  ahead: z.number().int(),
});
export type SessionDiff = z.infer<typeof SessionDiff>;

export const GitJobStage = z.enum(["waiting_approval", "committing", "pushing", "creating", "done", "error"]);
export type GitJobStage = z.infer<typeof GitJobStage>;

export const gitJobErrors = [
  "denied",
  "nothing_to_commit",
  "nothing_to_publish",
  "git_identity_missing",
  "commit_failed",
  "no_remote",
  "push_failed",
  "gh_missing",
  "gh_signed_out",
  "github_signed_out",
  "remote_not_github",
  "push_unavailable",
  "head_moved",
  "branch_diverged",
  "base_branch",
  "off_branch",
  "pr_failed",
  "not_git",
  "busy",
] as const;
export const GitJobError = z.enum(gitJobErrors);
export type GitJobError = z.infer<typeof GitJobError>;

export const GitJob = z.object({
  kind: z.enum(["commit", "push", "pull_request"]),
  stage: GitJobStage,
  error: GitJobError.nullable(),
  approvalId: z.string().nullable(),
  commit: z.string().nullable(),
  pullRequest: PullRequestInfo.nullable(),
  startedAt: z.string(),
});
export type GitJob = z.infer<typeof GitJob>;

export const GitHubStatus = z.object({
  available: z.boolean(),
  connected: z.boolean(),
  login: z.string().nullable(),
  waiting: z.boolean(),
});
export type GitHubStatus = z.infer<typeof GitHubStatus>;

export const GitHubDevice = z.object({
  userCode: z.string(),
  verificationUri: z.string(),
  expiresAt: z.string(),
});
export type GitHubDevice = z.infer<typeof GitHubDevice>;

export const CommitBody = z.object({ message: z.string().trim().min(1).max(5000) });

export const PullRequestBody = z.object({
  title: z.string().trim().min(1).max(256),
  body: z.string().max(60_000).default(""),
  draft: z.boolean().default(true),
});
export type PullRequestBody = z.infer<typeof PullRequestBody>;

export const PublishInfo = z.object({
  repository: z.string().nullable(),
  baseBranch: z.string().nullable(),
  branch: z.string().nullable(),
  suggestedTitle: z.string(),
  suggestedBody: z.string(),
});
export type PublishInfo = z.infer<typeof PublishInfo>;

export const TerminalKind = z.enum(["agent", "shell", "dev_server"]);
export type TerminalKind = z.infer<typeof TerminalKind>;

export const TerminalInfo = z.object({
  id: z.string(),
  kind: TerminalKind,
  title: z.string(),
  command: z.string().nullable(),
  running: z.boolean(),
  exitCode: z.number().int().nullable(),
  url: z.string().nullable(),
});
export type TerminalInfo = z.infer<typeof TerminalInfo>;

export const TerminalClientMessage = z.discriminatedUnion("type", [
  z.object({ type: z.literal("input"), data: z.string().max(100_000) }),
  z.object({
    type: z.literal("resize"),
    cols: z.number().int().min(2).max(1000),
    rows: z.number().int().min(2).max(500),
  }),
]);
export type TerminalClientMessage = z.infer<typeof TerminalClientMessage>;

export const TerminalServerMessage = z.discriminatedUnion("type", [
  z.object({ type: z.literal("output"), data: z.string() }),
  z.object({ type: z.literal("exit"), code: z.number().int().nullable() }),
]);
export type TerminalServerMessage = z.infer<typeof TerminalServerMessage>;

export function isLocalPreviewUrl(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return (
    (url.protocol === "http:" || url.protocol === "https:") &&
    ["localhost", "127.0.0.1", "[::1]", "0.0.0.0"].includes(url.hostname)
  );
}
