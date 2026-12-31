import { mkdir, realpath, rm } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import { z } from "zod";
import {
  ExecutorConsent,
  executorOps,
  type ExecutorAnswer,
  type ExecutorQuestion,
  type ExecutorStepAction,
} from "@polen/shared";
import { FsRequest, RunRequest, TerminalOpen, touchesGitFolder } from "@polen/workbench/protocol";
import { gitEnv, runGit } from "../areas/code/git.ts";
import { classifyCommand, commandPrograms, variableRisk } from "../areas/code/policy.ts";
import { parseCommand, type Word } from "../areas/code/shell-words.ts";
import { looksSecret } from "../areas/code/workspace.ts";
import { newId } from "../ids.ts";
import { localProcesses } from "../workspace-host/local.ts";
import type { MacBench } from "./bench.ts";
import { ExecutorRefused, type ExecutorCall, type ExecutorHandler } from "./client.ts";
import type { ExecutorFolders } from "./folders.ts";

export type ExecutorPrompt = (question: ExecutorQuestion, signal?: AbortSignal) => Promise<ExecutorAnswer>;

export type ExecutorExtensionStep = (
  actions: { reopen: () => Promise<boolean> },
  signal: AbortSignal,
) => Promise<ExecutorStepAction>;

const maxOutputLimit = 10 * 1024 * 1024;

const RunInput = z.object({
  request: z.unknown(),
  consent: ExecutorConsent.optional(),
  outputLimit: z.number().int().min(1000).max(maxOutputLimit).default(60_000),
});
type RunInput = z.output<typeof RunInput>;

const TerminalInput = z.object({ open: z.unknown(), consent: ExecutorConsent.optional() });
const TerminalStart = TerminalOpen.omit({ type: true });
const Size = z.number().int().min(1).max(1000);
const TerminalFeed = z.discriminatedUnion("type", [
  z.object({ type: z.literal("input"), data: z.string().max(1_000_000) }),
  z.object({ type: z.literal("resize"), cols: Size, rows: Size }),
]);

const WorkPath = z.string().min(1).max(4096).startsWith("/");
const WorktreeInput = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("add"),
    repository: WorkPath,
    branch: z.string().regex(/^(?:polen|moss)\/[A-Za-z0-9._-][A-Za-z0-9._/-]{0,200}$/),
    base: z.string().regex(/^[0-9a-f]{40,64}$/),
  }),
  z.object({ action: z.literal("remove"), repository: WorkPath, path: WorkPath }),
]);

function withoutGitVariables(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !name.toUpperCase().startsWith("GIT_")));
}

const fileChanges = new Set(["write", "mkdir", "remove"]);

const plainWord = /^[A-Za-z0-9_\-./=:@%+,]+$/;

export function commandText(argv: readonly string[]): string {
  return argv.map((word) => (plainWord.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`)).join(" ");
}

const engineGitReads = new Set([
  "cat-file",
  "check-ref-format",
  "diff",
  "for-each-ref",
  "log",
  "ls-files",
  "merge-base",
  "rev-list",
  "rev-parse",
  "show",
  "status",
  "symbolic-ref",
]);

function engineReadsGitHub(argv: readonly string[]): boolean {
  if (argv.length === 3 && argv[1] === "auth" && argv[2] === "status") return true;
  return (
    argv.length === 6 &&
    argv[1] === "pr" &&
    argv[2] === "view" &&
    /^\d{1,9}$/.test(argv[3] ?? "") &&
    argv[4] === "--json" &&
    argv[5] === "state,statusCheckRollup"
  );
}

const macGitSettings = [
  "core.fsmonitor=false",
  "core.hooksPath=/dev/null",
  "core.sshCommand=",
  "diff.external=",
  "core.pager=cat",
  "safe.bareRepository=explicit",
] as const;

const macGitOptions = macGitSettings.flatMap((setting) => ["-c", setting]);
const engineGitSettings = new Set<string>(["core.quotepath=off", ...macGitSettings]);
const diffingGitReads = new Set(["diff", "log", "show"]);

const refusedGitOptions = [
  "output",
  "ext-diff",
  "textconv",
  "filters",
  "exec",
  "upload-pack",
  "config",
  "git-dir",
  "work-tree",
  "no-index",
];

function refusedGitOption(arg: string): boolean {
  if (!arg.startsWith("--") || arg === "--") return false;
  const name = arg.slice(2).split("=", 1)[0] ?? "";
  return refusedGitOptions.some((option) => name.startsWith(option) || option.startsWith(name));
}

function leavesFolder(value: string): boolean {
  return value.startsWith("/") || value.startsWith("~") || value.split("/").includes("..");
}

function reachesOutside(arg: string): boolean {
  if (leavesFolder(arg)) return true;
  if (arg.startsWith("--")) return arg.includes("=") && leavesFolder(arg.slice(arg.indexOf("=") + 1));
  return arg.startsWith("-") && /[/~]|\.\./.test(arg);
}

function gitSubcommandAt(argv: readonly string[]): number {
  let index = 1;
  while (argv[index] === "-c" && engineGitSettings.has(argv[index + 1] ?? "")) index += 2;
  return index;
}

export function engineReadsGit(argv: readonly string[]): boolean {
  if (argv[0] === "gh") return engineReadsGitHub(argv);
  if (argv[0] !== "git") return false;
  const [subcommand, ...args] = argv.slice(gitSubcommandAt(argv));
  if (!subcommand || !engineGitReads.has(subcommand)) return false;
  if (subcommand === "symbolic-ref" && args.filter((arg) => !arg.startsWith("-")).length !== 1) return false;
  return !args.some((arg) => refusedGitOption(arg) || reachesOutside(arg));
}

export function engineGitCommand(argv: readonly string[]): string[] {
  const at = gitSubcommandAt(argv);
  const subcommand = argv[at] ?? "";
  return [
    "git",
    ...macGitOptions,
    ...argv.slice(1, at + 1),
    ...(diffingGitReads.has(subcommand) ? ["--no-ext-diff", "--no-textconv"] : []),
    ...argv.slice(at + 1),
  ];
}

const expandsTilde = /^~|[=:]~/;

function literal(word: Word): boolean {
  return !word.dynamic && !expandsTilde.test(word.text);
}

function readsByItself(command: string): boolean {
  const verdict = classifyCommand(command);
  if (verdict.risk !== "read" || verdict.outside) return false;
  const parsed = parseCommand(command);
  const literalWords =
    !parsed.ambiguous &&
    parsed.segments.every((segment) => [...segment.words, ...segment.inputs, ...segment.outputs].every(literal));
  return (
    literalWords && commandPrograms(command).every((program) => !program.word.includes("/") && program.name !== "git")
  );
}

export function macAllows(
  command: string,
  consent: ExecutorConsent | undefined,
  argv: readonly string[] | null = null,
): boolean {
  if (consent === "engine") return argv !== null && engineReadsGit(argv);
  return readsByItself(command);
}

const harmlessVariable =
  /^(LANG|LC_[A-Z]+|TZ|TERM|COLORTERM|NO_COLOR|FORCE_COLOR|CI|GIT_TERMINAL_PROMPT|GIT_OPTIONAL_LOCKS)$/;

const toolchainVariable =
  /^(NODE_|NPM_|YARN_|BUN_|DENO_|PIP_|UV_|PYTHON|PERL|RUBY|GEM_|BUNDLE_|CARGO_|RUST|GO|JAVA|_JAVA|MAVEN_|GRADLE_|COMPOSER_|SSL_|CURL_|REQUESTS_|ZDOTDIR$)/i;

function passesAfterYes(name: string): boolean {
  const risk = variableRisk(name);
  if (risk === "escape" || looksSecret(name)) return false;
  return risk === "read" || !toolchainVariable.test(name);
}

export function variablesFor(env: Record<string, string>, approvedOnMac: boolean): Record<string, string> {
  return Object.fromEntries(
    Object.entries(env).filter(([name]) => harmlessVariable.test(name) || (approvedOnMac && passesAfterYes(name))),
  );
}

type Command = { request: z.output<typeof RunRequest>; text: string; options: RunInput };

function commandOf(input: unknown): Command | null {
  const parsed = RunInput.safeParse(input);
  if (!parsed.success) return null;
  const request = RunRequest.safeParse(parsed.data.request);
  if (!request.success) return null;
  const text = request.data.command ?? commandText(request.data.argv ?? []);
  const argv = request.data.argv;
  const engineRead = parsed.data.consent === "engine" && argv?.[0] === "git" && engineReadsGit(argv);
  return {
    request: engineRead ? { ...request.data, argv: engineGitCommand(argv) } : request.data,
    text,
    options: parsed.data,
  };
}

export function macHandlers(options: {
  folders: ExecutorFolders;
  bench: MacBench;
  prompt?: ExecutorPrompt | null;
  env?: () => NodeJS.ProcessEnv;
}): Map<string, ExecutorHandler> {
  const git = (cwd: string, args: string[]) =>
    runGit(cwd, [...macGitOptions, ...args], {
      host: localProcesses,
      env: gitEnv(withoutGitVariables(options.env?.() ?? process.env)),
      timeoutMs: 120_000,
    });

  const scoped = async (root: string | undefined): Promise<string> => {
    if (root === undefined) throw new ExecutorRefused("invalid");
    const real = await options.folders.rootFor(root);
    if (!real) throw new ExecutorRefused("outside_folders");
    return real;
  };

  const askOnMac = async (question: ExecutorQuestion, call: ExecutorCall): Promise<void> => {
    if (!options.prompt) throw new ExecutorRefused("denied_on_mac");
    call.emit({ type: "mac_asking" });
    const answer = await options.prompt(question, call.signal).catch((): ExecutorAnswer => "deny");
    call.emit({ type: "mac_answered" });
    if (call.signal.aborted) throw new ExecutorRefused("cancelled");
    if (answer === "deny") throw new ExecutorRefused("denied_on_mac");
  };

  const files: ExecutorHandler = {
    summary: (input) => {
      const parsed = FsRequest.safeParse(input);
      return parsed.success ? `${parsed.data.op} ${parsed.data.path}` : null;
    },
    run: async (input, call) => {
      const parsed = FsRequest.safeParse(input);
      if (!parsed.success) throw new ExecutorRefused("invalid");
      const root = await scoped(parsed.data.root);
      if (fileChanges.has(parsed.data.op) && (touchesGitFolder(root) || touchesGitFolder(resolve(parsed.data.path)))) {
        throw new ExecutorRefused("outside_folders");
      }
      if (parsed.data.op === "remove") {
        if (resolve(parsed.data.path) === root) throw new ExecutorRefused("outside_folders");
        await askOnMac(
          { kind: "remove", folder: basename(root), command: relative(root, resolve(parsed.data.path)) },
          call,
        );
      }
      return (await options.bench.client()).files({ ...parsed.data, root });
    },
  };

  const run: ExecutorHandler = {
    summary: (input) => {
      const command = commandOf(input);
      return command ? `${command.options.consent ?? "no consent"}: ${command.text}` : null;
    },
    run: async (input, call) => {
      const command = commandOf(input);
      if (!command) throw new ExecutorRefused("invalid");
      const root = await scoped(command.request.root);
      const needsYes = !macAllows(command.text, command.options.consent, command.request.argv ?? null);
      if (needsYes) await askOnMac({ kind: "command", folder: basename(root), command: command.text }, call);
      if (call.signal.aborted) throw new ExecutorRefused("cancelled");
      return (await options.bench.client()).run({
        ...command.request,
        env: variablesFor(command.request.env, needsYes),
        root,
        signal: call.signal,
        onOutput: (data) => call.emit({ type: "output", data }),
        outputLimit: command.options.outputLimit,
      });
    },
  };

  const terminal: ExecutorHandler = {
    summary: (input) => {
      const parsed = TerminalInput.safeParse(input);
      const open = TerminalStart.safeParse(parsed.data?.open);
      if (!open.success) return null;
      const program = commandText([open.data.file, ...open.data.args]);
      return `${parsed.data?.consent ?? "no consent"}: terminal ${program} in ${open.data.cwd}`;
    },
    run: async (input, call) => {
      const parsed = TerminalInput.safeParse(input);
      if (!parsed.success) throw new ExecutorRefused("invalid");
      const open = TerminalStart.safeParse(parsed.data.open);
      if (!open.success) throw new ExecutorRefused("invalid");
      const root = await scoped(open.data.root);
      const program = commandText([open.data.file, ...open.data.args]);
      await askOnMac({ kind: "terminal", folder: basename(root), command: program }, call);
      if (call.signal.aborted) throw new ExecutorRefused("cancelled");
      const env = variablesFor(open.data.env, true);
      const session = await (await options.bench.client()).terminal({ ...open.data, env, root }).catch(() => {
        throw new ExecutorRefused("failed");
      });
      call.emit({ type: "ready" });
      return new Promise<{ exitCode: number | null }>((done) => {
        session.onData((data) => call.emit({ type: "output", data }));
        session.onExit(({ exitCode }) => done({ exitCode }));
        call.onFeed((data) => {
          const message = TerminalFeed.safeParse(data);
          if (!message.success) return;
          if (message.data.type === "input") session.write(message.data.data);
          else session.resize(message.data.cols, message.data.rows);
        });
        call.signal.addEventListener("abort", () => session.kill(), { once: true });
      });
    },
  };

  const worktree: ExecutorHandler = {
    summary: (input) => {
      const parsed = WorktreeInput.safeParse(input);
      if (!parsed.success) return null;
      return parsed.data.action === "add"
        ? `add worktree ${parsed.data.branch} of ${parsed.data.repository}`
        : `remove worktree ${parsed.data.path}`;
    },
    run: async (input) => {
      const parsed = WorktreeInput.safeParse(input);
      if (!parsed.success) throw new ExecutorRefused("invalid");
      const area = await options.folders.worktreeArea().catch(() => null);
      const repository = await scoped(parsed.data.repository);
      if (parsed.data.action === "add") {
        const configured = await options.folders.worktreeLocation();
        if (!configured) throw new ExecutorRefused("unsupported");
        await mkdir(configured, { recursive: true, mode: 0o700 });
        const path = join(await realpath(configured), newId("wt"));
        const added = await git(repository, [
          "worktree",
          "add",
          "-b",
          parsed.data.branch,
          "--",
          path,
          parsed.data.base,
        ]);
        if (added.code !== 0) throw new ExecutorRefused("failed");
        return { path };
      }
      const target = resolve(parsed.data.path);
      if (!area || dirname(target) !== area || !/^wt_[a-z0-9]{16}$/.test(basename(target))) {
        throw new ExecutorRefused("outside_folders");
      }
      const removed = await git(repository, ["worktree", "remove", "--force", "--", target]);
      if (removed.code !== 0) await rm(target, { recursive: true, force: true });
      await git(repository, ["worktree", "prune"]);
      return {};
    },
  };

  const health: ExecutorHandler = {
    run: async () => ({ terminals: await localProcesses.ptyAvailable() }),
  };

  return new Map([
    [executorOps.files, files],
    [executorOps.run, run],
    [executorOps.terminal, terminal],
    [executorOps.health, health],
    [executorOps.worktree, worktree],
  ]);
}
