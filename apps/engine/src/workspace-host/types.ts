export type CommandConsent = "person" | "mode" | "engine";

export type CommandResult = { exitCode: number | null; output: string; timedOut: boolean; truncated: boolean };

export type ShellRequest = {
  command: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
  signal: AbortSignal;
  onOutput?: (chunk: string) => void;
  consent?: CommandConsent;
};

export type ExecRequest = {
  file: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  stdin?: string;
  timeoutMs: number;
  maxBuffer: number;
  consent?: CommandConsent;
};

export type ExecResult = { code: number; stdout: string; stderr: string };

export type PtyRequest = {
  file: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  cols: number;
  rows: number;
  consent?: CommandConsent;
};

export type PtyProcess = {
  onData: (listener: (data: string) => void) => unknown;
  onExit: (listener: (event: { exitCode: number | null }) => void) => unknown;
  write: (data: string) => void;
  resize: (cols: number, rows: number) => void;
  kill: () => void;
};

export type ProcessHost = {
  runShell: (request: ShellRequest) => Promise<CommandResult>;
  execFile: (request: ExecRequest) => Promise<ExecResult>;
  ptyAvailable: () => Promise<boolean>;
  spawnPty: (request: PtyRequest) => Promise<PtyProcess>;
};

export type EntryType = "file" | "directory" | "symlink" | "other";
export type DirEntry = { name: string; type: EntryType };
export type FileInfo = { type: EntryType; size: number; mtimeMs: number };

export type FileFailure =
  | "invalid"
  | "outside_root"
  | "not_found"
  | "too_large"
  | "not_a_file"
  | "not_a_directory"
  | "exists"
  | "failed"
  | "unavailable";

export class WorkspaceFileError extends Error {
  readonly code: FileFailure;
  constructor(code: FileFailure) {
    super(`workspace_${code}`);
    this.name = "WorkspaceFileError";
    this.code = code;
  }
}

export class WorkspaceUnavailableError extends Error {
  constructor() {
    super("workspace_unavailable");
    this.name = "WorkspaceUnavailableError";
  }
}

export type FileHost = {
  readFile: (path: string, options?: { maxBytes?: number }) => Promise<Buffer>;
  readPart?: (path: string, start: number, length: number) => Promise<Buffer>;
  writeFile: (path: string, data: Buffer | string, options?: { mode?: number }) => Promise<void>;
  readdir: (path: string) => Promise<DirEntry[]>;
  stat: (path: string) => Promise<FileInfo | null>;
  realpath: (path: string) => Promise<string>;
  mkdir: (path: string, options?: { recursive?: boolean }) => Promise<void>;
  rm: (path: string, options?: { recursive?: boolean; force?: boolean }) => Promise<void>;
};

export type WorkspaceHost = {
  kind: "local" | "workbench" | "desktop" | "unavailable";
  processes: ProcessHost;
  files: FileHost;
  within: (root: string) => WorkspaceHost;
};
