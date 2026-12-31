import { dirname, join } from "node:path";
import { z } from "zod";
import {
  attachedImageNote,
  lineDiffCounts,
  toolImage,
  toolImageNote,
  type PermissionMode,
  type ToolImage,
} from "@polen/shared";
import type { ToolHandler } from "../../chat/turn-runner.ts";
import { WorkspaceFileError, localWorkspace, type WorkspaceHost } from "../../workspace-host/index.ts";
import type { AgentConsole } from "./agent-console.ts";
import { filesUnder, matchesGlob, readText, skippedDirectories } from "./files.ts";
import { gateConsent, type CodeGate } from "./gate.ts";
import { runCommand } from "./shell.ts";
import { OutsideWorkspaceError, agentEnv, relativeInside } from "./workspace.ts";
import { commandChangesFiles } from "./worktree.ts";
import { brand } from "@polen/shared/brand";

export type ToolSession = {
  id: string;
  workPath: string;
  folderName: string;
  isGit: boolean;
  permissionMode: PermissionMode;
  host?: WorkspaceHost;
};

export type ToolDeps = {
  session: (conversationId: string) => Promise<ToolSession | null>;
  prepareChange?: (conversationId: string) => Promise<ToolSession | null>;
  gate: CodeGate;
  console: AgentConsole;
  environment?: (command?: string) => NodeJS.ProcessEnv;
  workspace?: WorkspaceHost;
};

export type ToolResult = { output: string; isError: boolean; images?: ToolImage[] };

const pictureFile = /\.(png|jpe?g|gif|webp)$/i;

const BashInput = z.object({
  command: z.string().min(1).max(20_000),
  timeout_seconds: z.number().int().min(1).max(600).optional(),
});
const ReadInput = z.object({
  path: z.string().min(1).max(4096),
  offset: z.number().int().min(1).optional(),
  limit: z.number().int().min(1).max(5000).optional(),
});
const WriteInput = z.object({ path: z.string().min(1).max(4096), content: z.string().max(2_000_000) });
const EditInput = z.object({
  path: z.string().min(1).max(4096),
  old_string: z.string().min(1).max(500_000),
  new_string: z.string().max(500_000),
  replace_all: z.boolean().optional(),
});
const ListInput = z.object({
  path: z.string().max(4096).optional(),
  depth: z.number().int().min(1).max(4).optional(),
});
const SearchInput = z.object({
  pattern: z.string().min(1).max(1000),
  path: z.string().max(4096).optional(),
  glob: z.string().max(500).optional(),
  ignore_case: z.boolean().optional(),
});

function commandInputChangesFiles(input: unknown): boolean {
  const parsed = BashInput.safeParse(input);
  return !parsed.success || commandChangesFiles(parsed.data.command);
}

export const noBranchOfItsOwn = `${brand.name} could not give this conversation a branch of its own, so it cannot change files.`;

export const denied: ToolResult = {
  output: "The person denied this. Do not try the same thing again; ask them what they want instead.",
  isError: true,
};

export function protectedPath(relativePath: string): boolean {
  return relativePath.split("/").some((segment) => segment === ".git");
}

export function invalid(error: z.ZodError): ToolResult {
  return {
    output: `Invalid input: ${error.issues.map((issue) => `${issue.path.join(".")} ${issue.message}`).join("; ")}`,
    isError: true,
  };
}

export async function guarded(run: () => Promise<ToolResult>): Promise<ToolResult> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof OutsideWorkspaceError) {
      return { output: "That path is outside the session folder. Work only inside it.", isError: true };
    }
    if (error instanceof WorkspaceFileError) {
      if (error.code === "outside_root") {
        return { output: "That path is outside the session folder. Work only inside it.", isError: true };
      }
      if (error.code === "not_found") return { output: "No such file or folder.", isError: true };
      if (error.code === "not_a_file") return { output: "That is a folder, not a file.", isError: true };
      if (error.code === "not_a_directory") return { output: "That is a file, not a folder.", isError: true };
      if (error.code === "too_large") return { output: "The file is too large. Use search_files.", isError: true };
      return { output: "The tool failed.", isError: true };
    }
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return { output: "No such file or folder.", isError: true };
    if (code === "EISDIR") return { output: "That is a folder, not a file.", isError: true };
    if (code === "EACCES") return { output: "Permission denied by the system.", isError: true };
    return { output: "The tool failed.", isError: true };
  }
}

export function agentTools(deps: ToolDeps): ToolHandler[] {
  const environment = deps.environment ?? (() => agentEnv());
  const workspace = deps.workspace ?? localWorkspace;
  const textOf = async (host: WorkspaceHost, path: string) => (await host.files.readFile(path)).toString("utf8");
  const withSession = (
    run: (session: ToolSession, input: unknown, signal: AbortSignal, host: WorkspaceHost) => Promise<ToolResult>,
    changes: (input: unknown) => boolean = () => false,
  ): ToolHandler["run"] => {
    return async (input, context) => {
      const prepare = changes(input) ? deps.prepareChange : undefined;
      const session = prepare
        ? await prepare(context.conversationId).catch(() => undefined)
        : await deps.session(context.conversationId);
      if (session === undefined) return { output: noBranchOfItsOwn, isError: true };
      if (!session) return { output: "This conversation has no code session.", isError: true };
      return guarded(() => run(session, input, context.signal, (session.host ?? workspace).within(session.workPath)));
    };
  };
  const always = () => true;

  const bash: ToolHandler = {
    definition: {
      name: "bash",
      description:
        "Run a shell command in the session folder and get its output and exit code. Use it for tests, builds, git status and diff, and project scripts. Each command starts in the session folder; state such as cd does not carry over. The person may be asked to approve it.",
      inputSchema: {
        properties: {
          command: { type: "string", description: "The command to run with sh." },
          timeout_seconds: {
            type: "integer",
            description: "Stop the command after this many seconds (default 120, max 600).",
          },
        },
        required: ["command"],
      },
    },
    run: withSession(async (session, raw, signal, host) => {
      const parsed = BashInput.safeParse(raw);
      if (!parsed.success) return invalid(parsed.error);
      const { command } = parsed.data;
      const gate = await deps.gate.authorize({
        conversationId: session.id,
        permissionMode: session.permissionMode,
        request: { type: "command", command },
        topic: "command",
        detail: command,
        source: session.folderName,
        signal,
      });
      if (!gate.allowed) {
        deps.console.command(session.id, command);
        deps.console.note(session.id, "denied", "bad");
        return gate.refusal ? { output: gate.refusal, isError: true } : denied;
      }
      deps.console.command(session.id, command);
      const result = await runCommand(
        {
          command,
          cwd: session.workPath,
          env: environment(command),
          timeoutMs: (parsed.data.timeout_seconds ?? 120) * 1000,
          signal,
          consent: gateConsent(gate),
          onOutput: (chunk) => deps.console.output(session.id, chunk),
        },
        host.processes,
      );
      if (result.timedOut) deps.console.note(session.id, "timed out", "bad");
      else if (result.exitCode !== 0) deps.console.note(session.id, `exit ${result.exitCode ?? "?"}`, "bad");
      const header = result.timedOut
        ? `The command timed out and was stopped.`
        : `Exit code: ${result.exitCode ?? "unknown"}`;
      const tail = result.truncated ? "\n[output truncated]" : "";
      return { output: `${header}\n${result.output}${tail}`, isError: result.timedOut || result.exitCode !== 0 };
    }, commandInputChangesFiles),
  };

  const read: ToolHandler = {
    definition: {
      name: "read_file",
      description:
        "Read a file in the session folder. A text file comes back as numbered lines: use offset and limit for long ones. A picture (PNG, JPEG, GIF or WebP) comes back as the picture itself, so you can look at what you made.",
      inputSchema: {
        properties: {
          path: { type: "string", description: "Path relative to the session folder." },
          offset: { type: "integer", description: "First line to read, starting at 1." },
          limit: { type: "integer", description: "How many lines to read (default 2000)." },
        },
        required: ["path"],
      },
    },
    run: withSession(async (session, raw, _signal, host) => {
      const parsed = ReadInput.safeParse(raw);
      if (!parsed.success) return invalid(parsed.error);
      const { absolute, relative } = await relativeInside(session.workPath, parsed.data.path, host.files);
      const info = await host.files.stat(absolute);
      if (!info) return { output: "No such file or folder.", isError: true };
      if (info.type === "directory") return { output: "That is a folder. Use list_files.", isError: true };
      if (info.size > 5_000_000) return { output: "The file is too large to read. Use search_files.", isError: true };
      if (pictureFile.test(relative)) {
        const image = toolImage((await host.files.readFile(absolute)).toString("base64"));
        if (typeof image === "string") return { output: `${relative}\n${toolImageNote(image)}`, isError: true };
        return { output: `${relative}\n${attachedImageNote}`, isError: false, images: [image] };
      }
      const file = await readText(host.files, absolute, 5_000_000);
      if (file.binary || file.text === null) return { output: `${relative} is a binary file.`, isError: true };
      const lines = file.text.split("\n");
      const start = (parsed.data.offset ?? 1) - 1;
      const slice = lines.slice(start, start + (parsed.data.limit ?? 2000));
      const numbered = slice
        .map(
          (line, index) =>
            `${String(start + index + 1).padStart(6)}\t${line.length > 2000 ? `${line.slice(0, 2000)}…` : line}`,
        )
        .join("\n");
      const more = start + slice.length < lines.length ? `\n[${lines.length - start - slice.length} more lines]` : "";
      return { output: `${relative}\n${numbered}${more}`, isError: false };
    }),
  };

  const authorizeWrite = async (session: ToolSession, relative: string, signal: AbortSignal, detail: string) =>
    deps.gate.authorize({
      conversationId: session.id,
      permissionMode: session.permissionMode,
      request: { type: "write", path: relative },
      topic: "file_write",
      detail,
      source: session.folderName,
      signal,
    });

  const write: ToolHandler = {
    definition: {
      name: "write_file",
      description:
        "Create a file or replace all of its content, inside the session folder. Prefer edit_file for changes to an existing file.",
      inputSchema: {
        properties: {
          path: { type: "string", description: "Path relative to the session folder." },
          content: { type: "string", description: "The whole new content of the file." },
        },
        required: ["path", "content"],
      },
    },
    run: withSession(async (session, raw, signal, host) => {
      const parsed = WriteInput.safeParse(raw);
      if (!parsed.success) return invalid(parsed.error);
      const { absolute, relative } = await relativeInside(session.workPath, parsed.data.path, host.files);
      if (protectedPath(relative)) return { output: "Files inside .git cannot be changed.", isError: true };
      const before = await textOf(host, absolute).catch(() => null);
      const gate = await authorizeWrite(session, relative, signal, relative);
      if (!gate.allowed) return denied;
      await host.files.mkdir(dirname(absolute), { recursive: true });
      await host.files.writeFile(absolute, parsed.data.content);
      const counts = lineDiffCounts(before ?? "", parsed.data.content);
      const verb = before === null ? "Created" : "Wrote";
      return { output: `${verb} ${relative} (+${counts.additions} -${counts.deletions})`, isError: false };
    }, always),
  };

  const edit: ToolHandler = {
    definition: {
      name: "edit_file",
      description:
        "Replace an exact piece of text in a file inside the session folder. old_string must appear exactly once unless replace_all is true. Read the file first.",
      inputSchema: {
        properties: {
          path: { type: "string", description: "Path relative to the session folder." },
          old_string: { type: "string", description: "The exact text to replace, with enough context to be unique." },
          new_string: { type: "string", description: "The text to put in its place." },
          replace_all: { type: "boolean", description: "Replace every occurrence." },
        },
        required: ["path", "old_string", "new_string"],
      },
    },
    run: withSession(async (session, raw, signal, host) => {
      const parsed = EditInput.safeParse(raw);
      if (!parsed.success) return invalid(parsed.error);
      const { absolute, relative } = await relativeInside(session.workPath, parsed.data.path, host.files);
      if (protectedPath(relative)) return { output: "Files inside .git cannot be changed.", isError: true };
      const before = await textOf(host, absolute);
      const occurrences = before.split(parsed.data.old_string).length - 1;
      if (occurrences === 0) return { output: "old_string was not found in the file.", isError: true };
      if (occurrences > 1 && !parsed.data.replace_all) {
        return {
          output: `old_string appears ${occurrences} times. Add more context or set replace_all.`,
          isError: true,
        };
      }
      const after = parsed.data.replace_all
        ? before.split(parsed.data.old_string).join(parsed.data.new_string)
        : before.replace(parsed.data.old_string, () => parsed.data.new_string);
      const gate = await authorizeWrite(session, relative, signal, relative);
      if (!gate.allowed) return denied;
      await host.files.writeFile(absolute, after);
      const counts = lineDiffCounts(before, after);
      return { output: `Edited ${relative} (+${counts.additions} -${counts.deletions})`, isError: false };
    }, always),
  };

  const list: ToolHandler = {
    definition: {
      name: "list_files",
      description:
        "List files and folders inside the session folder, a few levels deep. Skips .git, node_modules and build output.",
      inputSchema: {
        properties: {
          path: { type: "string", description: "Folder relative to the session folder (default: the root)." },
          depth: { type: "integer", description: "How many levels to show (1 to 4, default 2)." },
        },
      },
    },
    run: withSession(async (session, raw, _signal, host) => {
      const parsed = ListInput.safeParse(raw ?? {});
      if (!parsed.success) return invalid(parsed.error);
      const { absolute, relative } = await relativeInside(session.workPath, parsed.data.path ?? ".", host.files);
      const lines: string[] = [];
      const limit = 500;
      const walk = async (directory: string, prefix: string, depth: number): Promise<void> => {
        const entries = (await host.files.readdir(directory)).sort((a, b) => a.name.localeCompare(b.name));
        for (const entry of entries) {
          if (lines.length >= limit) return;
          if (entry.name === ".git") continue;
          if (entry.type === "directory") {
            lines.push(`${prefix}${entry.name}/`);
            if (depth > 1 && !skippedDirectories.has(entry.name)) {
              await walk(join(directory, entry.name), `${prefix}  `, depth - 1);
            }
          } else {
            lines.push(`${prefix}${entry.name}`);
          }
        }
      };
      await walk(absolute, "", parsed.data.depth ?? 2);
      const more = lines.length >= limit ? "\n[list cut at 500 entries]" : "";
      return { output: `${relative || "."}\n${lines.join("\n")}${more}`, isError: false };
    }),
  };

  const search: ToolHandler = {
    definition: {
      name: "search_files",
      description:
        "Search file contents inside the session folder with a regular expression. Returns matching lines as path:line: text.",
      inputSchema: {
        properties: {
          pattern: { type: "string", description: "JavaScript regular expression." },
          path: {
            type: "string",
            description: "Folder to search, relative to the session folder (default: the root).",
          },
          glob: { type: "string", description: "Only files matching this glob, such as *.ts or src/**/*.tsx." },
          ignore_case: { type: "boolean" },
        },
        required: ["pattern"],
      },
    },
    run: withSession(async (session, raw, _signal, host) => {
      const parsed = SearchInput.safeParse(raw);
      if (!parsed.success) return invalid(parsed.error);
      let regex: RegExp;
      try {
        regex = new RegExp(parsed.data.pattern, parsed.data.ignore_case ? "i" : "");
      } catch {
        return { output: "The pattern is not a valid regular expression.", isError: true };
      }
      const { absolute } = await relativeInside(session.workPath, parsed.data.path ?? ".", host.files);
      const root = (await relativeInside(session.workPath, ".", host.files)).absolute;
      const candidates = await filesUnder(root, absolute, { isGit: session.isGit, limit: 20_000, workspace: host });
      const matches: string[] = [];
      for (const file of candidates) {
        if (matches.length >= 200) break;
        if (parsed.data.glob && !matchesGlob(file, parsed.data.glob)) continue;
        const full = join(root, file);
        const info = await host.files.stat(full).catch(() => null);
        if (info?.type !== "file" || info.size > 1_000_000) continue;
        const content = await readText(host.files, full, 1_000_000).catch(() => null);
        if (!content || content.binary || content.truncated || content.text === null) continue;
        const lines = content.text.split("\n");
        for (const [index, line] of lines.entries()) {
          if (regex.test(line)) {
            matches.push(`${file}:${index + 1}: ${line.length > 300 ? `${line.slice(0, 300)}…` : line}`);
            if (matches.length >= 200) break;
          }
        }
      }
      if (matches.length === 0) return { output: "No matches.", isError: false };
      return {
        output: matches.join("\n") + (matches.length >= 200 ? "\n[stopped at 200 matches]" : ""),
        isError: false,
      };
    }),
  };

  return [bash, read, write, edit, list, search];
}
