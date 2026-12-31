import type { ApprovalKind, PermissionMode } from "@polen/shared";
import { parseCommand, type ParsedCommand, type Segment, type Word } from "./shell-words.ts";

export type CommandRisk = "read" | "change" | "delete" | "network" | "push" | "escape";

export type StandingGrant = "packages" | "code" | `site:${string}`;

const readPrograms = new Set([
  "ls",
  "pwd",
  "cat",
  "head",
  "tail",
  "wc",
  "grep",
  "egrep",
  "fgrep",
  "rg",
  "tree",
  "echo",
  "printf",
  "which",
  "type",
  "file",
  "stat",
  "diff",
  "cmp",
  "comm",
  "sort",
  "uniq",
  "cut",
  "tr",
  "nl",
  "tac",
  "column",
  "jq",
  "seq",
  "true",
  "false",
  "test",
  "[",
  "[[",
  ":",
  "date",
  "sleep",
  "printenv",
  "uname",
  "whoami",
  "id",
  "basename",
  "dirname",
  "realpath",
  "readlink",
  "du",
  "df",
  "md5",
  "md5sum",
  "shasum",
  "sha1sum",
  "sha256sum",
  "cd",
  "pushd",
  "popd",
  "exit",
  "return",
  "wait",
  "read",
  "shift",
]);

const networkPrograms = new Set([
  "curl",
  "wget",
  "ssh",
  "scp",
  "sftp",
  "rsync",
  "nc",
  "ncat",
  "netcat",
  "socat",
  "telnet",
  "ftp",
  "http",
  "https",
  "ping",
  "dig",
  "nslookup",
  "host",
  "gh",
  "aws",
  "gcloud",
  "az",
  "kubectl",
  "helm",
  "terraform",
  "docker",
  "podman",
  "fly",
  "flyctl",
  "heroku",
  "vercel",
  "netlify",
  "wrangler",
  "firebase",
  "supabase",
  "ngrok",
  "cloudflared",
]);

const deletePrograms = new Set(["rm", "rmdir", "unlink", "shred", "trash", "srm"]);

const escapePrograms = new Set([
  "sudo",
  "su",
  "doas",
  "pkexec",
  "runuser",
  "sg",
  "newgrp",
  "chown",
  "chgrp",
  "chmod",
  "chflags",
  "osascript",
  "launchctl",
  "crontab",
  "at",
  "batch",
  "security",
  "pbpaste",
  "open",
  "alias",
  "trap",
  "enable",
  "hash",
  "fc",
  "eval",
  "exec",
  "source",
  ".",
  "watch",
  "script",
  "flock",
  "parallel",
  "expect",
  "unbuffer",
  "chroot",
  "sandbox-exec",
  "unshare",
  "nsenter",
  "firejail",
  "systemd-run",
  "strace",
  "ltrace",
  "dtruss",
  "dtrace",
  "valgrind",
  "gdb",
  "lldb",
  "xcrun",
  "arch",
  "taskset",
  "chrt",
  "ionice",
  "tmux",
  "screen",
]);

const interpreters = new Set([
  "node",
  "nodejs",
  "python",
  "pypy",
  "ruby",
  "perl",
  "php",
  "lua",
  "luajit",
  "rscript",
  "tclsh",
  "bash",
  "sh",
  "zsh",
  "fish",
  "dash",
  "ksh",
  "mksh",
  "csh",
  "tcsh",
  "pwsh",
  "powershell",
]);
const inlineCodeOptions = new Set(["--eval", "--print", "--command", "--exec"]);
const inlineCodeLetters = /[ceEpr]/;
const interpreterValuedOptions = new Set([
  "-W",
  "-X",
  "-o",
  "-O",
  "-I",
  "-C",
  "--require",
  "--import",
  "--loader",
  "--experimental-loader",
  "--conditions",
  "--input-type",
  "--title",
]);

const packageManagers = new Set([
  "npm",
  "pnpm",
  "yarn",
  "bun",
  "deno",
  "pip",
  "pip3",
  "uv",
  "poetry",
  "cargo",
  "gem",
  "bundle",
  "composer",
  "brew",
  "apt",
  "apt-get",
]);
const packageRunners = new Set(["npx", "pnpx", "bunx", "uvx", "pipx", "corepack", "go"]);
const fetchingSubcommands = new Set([
  "install",
  "i",
  "add",
  "ci",
  "update",
  "upgrade",
  "get",
  "fetch",
  "sync",
  "dlx",
  "exec",
  "x",
  "create",
  "init",
  "outdated",
  "audit",
  "view",
  "info",
  "search",
]);
const publishingSubcommands = new Set([
  "publish",
  "unpublish",
  "deploy",
  "release",
  "login",
  "adduser",
  "owner",
  "dist-tag",
  "token",
]);

const shellKeywords = new Set([
  "!",
  "if",
  "then",
  "else",
  "elif",
  "fi",
  "do",
  "done",
  "while",
  "until",
  "esac",
  "coproc",
]);
const declarationKeywords = new Set(["for", "select", "case", "in", "function"]);
const exporters = new Set(["export", "declare", "typeset", "local", "readonly"]);

const safeVariables = new Set([
  "NODE_ENV",
  "PORT",
  "HOST",
  "CI",
  "DEBUG",
  "FORCE_COLOR",
  "NO_COLOR",
  "TZ",
  "LANG",
  "LANGUAGE",
  "TERM",
  "COLUMNS",
  "LINES",
  "VERBOSE",
  "LOG_LEVEL",
  "RUST_LOG",
  "RUST_BACKTRACE",
  "PYTHONUNBUFFERED",
  "PYTHONDONTWRITEBYTECODE",
  "NEXT_TELEMETRY_DISABLED",
]);
const riskyVariablePrefix = /^(LD_|DYLD_|GIT_|SSH_|XDG_|LESS|NPM_CONFIG_|BASH_|ZSH)/i;
const riskyVariableSuffix =
  /(PATH|LIB|OPT|OPTS|OPTIONS|FLAGS|EDITOR|VISUAL|PAGER|ASKPASS|COMMAND|SHELL|PROXY|HOME|PRELOAD|WRAPPER|STARTUP|BREAKPOINT)$/i;
const riskyVariables = new Set([
  "IFS",
  "PS4",
  "ENV",
  "PROMPT_COMMAND",
  "BROWSER",
  "SHELLOPTS",
  "BASHOPTS",
  "CC",
  "CXX",
  "CPP",
  "LD",
  "AR",
  "AS",
  "MAKE",
]);

type WrapperSpec = {
  feeds: boolean;
  flags: ReadonlySet<string>;
  valued: ReadonlySet<string>;
  positionals: number;
  numeric: boolean;
  assignments: boolean;
  lookup: ReadonlySet<string>;
  opaque: ReadonlySet<string>;
};

type WrapperOptions = {
  flags?: string[];
  valued?: string[];
  lookup?: string[];
  opaque?: string[];
  positionals?: number;
  numeric?: boolean;
  assignments?: boolean;
  feeds?: boolean;
};

function wrapper(options: WrapperOptions): WrapperSpec {
  return {
    feeds: options.feeds ?? false,
    flags: new Set(options.flags ?? []),
    valued: new Set(options.valued ?? []),
    positionals: options.positionals ?? 0,
    numeric: options.numeric ?? false,
    assignments: options.assignments ?? false,
    lookup: new Set(options.lookup ?? []),
    opaque: new Set(options.opaque ?? []),
  };
}

const timeoutWrapper = wrapper({
  flags: ["--foreground", "--preserve-status", "-v", "--verbose"],
  valued: ["-s", "-k", "--signal", "--kill-after"],
  positionals: 1,
});

const wrappers = new Map<string, WrapperSpec>([
  [
    "env",
    wrapper({
      flags: ["-i", "-0", "-v", "--ignore-environment", "--null", "--debug"],
      valued: ["-u", "--unset", "-C", "--chdir"],
      opaque: ["-S", "--split-string", "-P"],
      assignments: true,
    }),
  ],
  ["nice", wrapper({ valued: ["-n", "--adjustment"], numeric: true })],
  ["nohup", wrapper({})],
  [
    "time",
    wrapper({
      flags: ["-p", "-l", "-h", "-v", "-a", "-q", "--verbose", "--portability", "--append", "--quiet"],
      valued: ["-o", "-f", "--output", "--format"],
    }),
  ],
  ["timeout", timeoutWrapper],
  ["gtimeout", timeoutWrapper],
  ["command", wrapper({ flags: ["-p"], lookup: ["-v", "-V"] })],
  ["builtin", wrapper({})],
  ["stdbuf", wrapper({ valued: ["-i", "-o", "-e", "--input", "--output", "--error"] })],
  ["caffeinate", wrapper({ flags: ["-d", "-i", "-m", "-s", "-u"], valued: ["-t", "-w"] })],
  ["setsid", wrapper({ flags: ["-f", "-w", "-c", "--fork", "--wait", "--ctty"] })],
  [
    "xargs",
    wrapper({
      flags: ["-0", "--null", "-r", "--no-run-if-empty", "-t", "--verbose", "-x", "--exit", "-p", "--interactive"],
      valued: [
        "-n",
        "--max-args",
        "-L",
        "--max-lines",
        "-P",
        "--max-procs",
        "-s",
        "--max-chars",
        "-d",
        "--delimiter",
        "-E",
        "-I",
        "-a",
        "--arg-file",
      ],
      feeds: true,
    }),
  ],
]);

const fedReadPrograms = new Set([
  "grep",
  "egrep",
  "fgrep",
  "cat",
  "head",
  "tail",
  "wc",
  "ls",
  "stat",
  "du",
  "diff",
  "cmp",
  "nl",
  "echo",
  "printf",
  "basename",
  "dirname",
  "realpath",
  "readlink",
  "md5",
  "md5sum",
  "shasum",
  "sha1sum",
  "sha256sum",
]);

const gitFlagOptions = new Set([
  "--no-pager",
  "-p",
  "--paginate",
  "-P",
  "--bare",
  "--no-replace-objects",
  "--literal-pathspecs",
  "--glob-pathspecs",
  "--noglob-pathspecs",
  "--icase-pathspecs",
  "--no-optional-locks",
  "--no-lazy-fetch",
  "--no-advice",
  "--version",
  "-v",
  "--help",
  "-h",
  "--html-path",
  "--man-path",
  "--info-path",
  "--exec-path",
]);
const gitValuedOptions = new Set(["-C", "--git-dir", "--work-tree", "--namespace", "--super-prefix", "--list-cmds"]);
const gitReadSubcommands = new Set([
  "status",
  "diff",
  "log",
  "show",
  "rev-parse",
  "ls-files",
  "ls-tree",
  "blame",
  "describe",
  "shortlog",
  "show-ref",
  "show-branch",
  "for-each-ref",
  "cat-file",
  "merge-base",
  "rev-list",
  "name-rev",
  "cherry",
  "check-ignore",
  "check-attr",
  "count-objects",
  "var",
  "version",
  "whatchanged",
  "range-diff",
  "diff-files",
  "diff-index",
  "diff-tree",
  "fsck",
  "verify-commit",
  "verify-tag",
]);
const gitChangeSubcommands = new Set([
  "add",
  "am",
  "apply",
  "archive",
  "bundle",
  "cherry-pick",
  "commit",
  "format-patch",
  "gc",
  "init",
  "maintenance",
  "merge",
  "mv",
  "notes",
  "repack",
  "replace",
  "revert",
  "sparse-checkout",
  "symbolic-ref",
  "update-index",
]);
const gitRunningOptions = [
  "--output",
  "--ext-diff",
  "--textconv",
  "--filters",
  "--open-files-in-pager",
  "--upload-pack",
  "--exec",
  "--web",
];
const gitOptionsSharingAPrefix = new Set(["--text", "--filter"]);
const gitDirectoryOptions = new Set(["-C", "--git-dir", "--work-tree"]);
const gitGrepValuedLetters = "ABCefm";
const sortValuedLetters = "kStT";
const findPatternTests = new Set([
  "-name",
  "-iname",
  "-path",
  "-ipath",
  "-wholename",
  "-iwholename",
  "-regex",
  "-iregex",
  "-lname",
  "-ilname",
]);
const uniqValuedOptions = new Set(["-f", "-s", "-w", "--skip-fields", "--skip-chars", "--check-chars"]);
const gitConfigReads = new Set(["--get", "--get-all", "--get-regexp", "--get-urlmatch", "--list", "-l", "get", "list"]);

const scopedPrograms = new Set([
  "npm",
  "pnpm",
  "yarn",
  "bun",
  "deno",
  "cargo",
  "uv",
  "make",
  "node",
  "python",
  "python3",
  "ruby",
  "sh",
  "bash",
  "zsh",
]);

const devicePaths = new Set([
  "/dev/null",
  "/dev/stdin",
  "/dev/stdout",
  "/dev/stderr",
  "/dev/tty",
  "/dev/zero",
  "/dev/random",
  "/dev/urandom",
]);

const order: CommandRisk[] = ["read", "change", "delete", "network", "push", "escape"];

function worst(a: CommandRisk, b: CommandRisk): CommandRisk {
  return order.indexOf(a) >= order.indexOf(b) ? a : b;
}

function programName(text: string): string {
  return (text.split("/").pop() || text).toLowerCase();
}

function isAssignment(word: Word): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*\+?=/.test(word.text);
}

function assignedName(text: string): string {
  return text.slice(0, text.search(/\+?=/));
}

function isRiskyVariable(name: string): boolean {
  return riskyVariables.has(name.toUpperCase()) || riskyVariablePrefix.test(name) || riskyVariableSuffix.test(name);
}

export function variableRisk(name: string): CommandRisk {
  if (safeVariables.has(name.toUpperCase()) || /^LC_[A-Z]+$/i.test(name)) return "read";
  return isRiskyVariable(name) ? "escape" : "change";
}

function optionName(text: string): string {
  return text.includes("=") ? text.slice(0, text.indexOf("=")) : text;
}

function abbreviates(text: string, option: string): boolean {
  const name = optionName(text);
  return name.length > 2 && name.startsWith("--") && option.startsWith(name);
}

function clusterHas(text: string, letter: string, valuedLetters: string): boolean {
  if (!/^-[^-]/.test(text)) return false;
  for (const char of text.slice(1)) {
    if (char === letter) return true;
    if (valuedLetters.includes(char)) return false;
  }
  return false;
}

function operands(args: Word[], valued: ReadonlySet<string>): Word[] {
  const found: Word[] = [];
  let options = true;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (options && arg.text === "--") {
      options = false;
      continue;
    }
    if (options && arg.text.startsWith("-") && arg.text !== "-") {
      if (valued.has(arg.text)) index += 1;
      continue;
    }
    found.push(arg);
  }
  return found;
}

function positionals(args: Word[]): string[] {
  return args.filter((arg) => !arg.text.startsWith("-")).map((arg) => arg.text.toLowerCase());
}

type Unwrapped = { risk: CommandRisk; assignments: string[]; inner: number | null };

function unwrap(spec: WrapperSpec, args: Word[]): Unwrapped {
  const assignments: string[] = [];
  let remaining = spec.positionals;
  let options = true;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    const text = arg.text;
    if (spec.assignments && isAssignment(arg)) {
      assignments.push(assignedName(text));
      continue;
    }
    if (arg.dynamic) return { risk: "escape", assignments, inner: null };
    if (options && text === "--") {
      options = false;
      continue;
    }
    if (options && text.startsWith("-") && text !== "-") {
      const name = optionName(text);
      if (spec.opaque.has(name) || spec.opaque.has(text.slice(0, 2)))
        return { risk: "escape", assignments, inner: null };
      if (spec.lookup.has(text)) return { risk: "read", assignments, inner: null };
      if (spec.flags.has(text)) continue;
      if (spec.valued.has(name)) {
        if (!text.includes("=")) index += 1;
        continue;
      }
      if (!text.startsWith("--") && spec.valued.has(text.slice(0, 2))) continue;
      if (spec.numeric && /^-\d+$/.test(text)) continue;
      return { risk: "escape", assignments, inner: null };
    }
    if (remaining > 0) {
      remaining -= 1;
      continue;
    }
    return { risk: "read", assignments, inner: index };
  }
  return { risk: "read", assignments, inner: null };
}

type ResolvedCommand = {
  risk: CommandRisk;
  program: string | null;
  args: Word[];
  programIndexes: Set<number>;
  assignments: string[];
  prefixed: boolean;
  fed: boolean;
};

function resolveCommand(words: Word[]): ResolvedCommand {
  const programIndexes = new Set<number>();
  const assignments: string[] = [];
  let risk: CommandRisk = "read";
  let prefixed = false;
  let fed = false;
  let index = 0;
  const result = (program: string | null, args: Word[]): ResolvedCommand => ({
    risk,
    program,
    args,
    programIndexes,
    assignments,
    prefixed: prefixed || program !== null,
    fed,
  });
  while (index < words.length) {
    const word = words[index]!;
    if (!word.quoted && shellKeywords.has(word.text)) {
      index += 1;
      continue;
    }
    if (isAssignment(word)) {
      assignments.push(assignedName(word.text));
      index += 1;
      continue;
    }
    programIndexes.add(index);
    if (word.dynamic) {
      risk = "escape";
      return result(null, []);
    }
    const program = programName(word.text);
    if (!word.quoted && declarationKeywords.has(program)) return result(null, []);
    const spec = wrappers.get(program);
    if (!spec) return result(program, words.slice(index + 1));
    const unwrapped = unwrap(spec, words.slice(index + 1));
    risk = worst(risk, unwrapped.risk);
    assignments.push(...unwrapped.assignments);
    prefixed = true;
    if (unwrapped.inner === null) {
      if (fed) risk = "escape";
      return result(null, []);
    }
    if (spec.feeds) fed = true;
    index += 1 + unwrapped.inner;
  }
  return result(null, []);
}

function interpreterRisk(base: string, args: Word[], segment: Segment): CommandRisk {
  const shell = !["node", "nodejs", "python", "pypy", "ruby", "perl", "php", "lua", "luajit", "rscript"].includes(base);
  let fromInput = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    const text = arg.text;
    if (arg.dynamic) return "escape";
    if (text === "-") return "escape";
    if (!text.startsWith("-")) {
      if (fromInput) return segment.hasInput ? "escape" : "change";
      return "change";
    }
    if (inlineCodeOptions.has(optionName(text).toLowerCase())) return "escape";
    if (!text.startsWith("--") && inlineCodeLetters.test(text.slice(1))) return "escape";
    if (base === "python" && text === "-m") {
      const module = args[index + 1];
      if (!module || module.dynamic) return "escape";
      return worst("change", programRisk(programName(module.text), args.slice(index + 2), segment));
    }
    if (shell && !text.startsWith("--") && text.slice(1).includes("s")) fromInput = true;
    if (interpreterValuedOptions.has(text)) index += 1;
  }
  return segment.hasInput || fromInput ? "escape" : "change";
}

type GitCommand = { globals: Word[]; sub: string; rest: Word[] };

function gitCommand(args: Word[]): GitCommand | null {
  let index = 0;
  while (index < args.length) {
    const text = args[index]!.text;
    if (!text.startsWith("-")) break;
    if (gitFlagOptions.has(text)) {
      index += 1;
      continue;
    }
    if (gitValuedOptions.has(optionName(text))) {
      index += text.includes("=") ? 1 : 2;
      continue;
    }
    return null;
  }
  const globals = args.slice(0, index);
  const sub = args[index];
  if (!sub) return { globals, sub: "", rest: [] };
  if (sub.dynamic) return null;
  return { globals, sub: sub.text.toLowerCase(), rest: args.slice(index + 1) };
}

function gitRunsOrRedirects(command: GitCommand): boolean {
  if (command.globals.some((arg) => gitDirectoryOptions.has(optionName(arg.text)))) return true;
  return command.rest.some((arg) => {
    if (arg.text.startsWith("-O")) return true;
    if (command.sub === "grep" && clusterHas(arg.text, "O", gitGrepValuedLetters)) return true;
    if (gitOptionsSharingAPrefix.has(optionName(arg.text))) return false;
    return gitRunningOptions.some((option) => abbreviates(arg.text, option));
  });
}

function gitRisk(args: Word[]): CommandRisk {
  const command = gitCommand(args);
  if (!command || gitRunsOrRedirects(command)) return "escape";
  const texts = command.rest.map((arg) => arg.text);
  const has = (...options: string[]) => options.some((option) => texts.includes(option));
  const startsWith = (...prefixes: string[]) =>
    texts.some((text) => prefixes.some((prefix) => text.startsWith(prefix)));
  const words = positionals(command.rest);
  const first = words[0] ?? "";
  switch (command.sub) {
    case "":
      return "read";
    case "push":
      return "push";
    case "fetch":
    case "pull":
    case "clone":
    case "ls-remote":
    case "lfs":
      return "network";
    case "submodule":
      return first === "foreach" ? "escape" : "network";
    case "remote":
      if (["update", "prune", "show", "set-head"].includes(first)) return "network";
      return words.length === 0 || first === "get-url" ? "read" : "change";
    case "clean":
    case "rm":
    case "prune":
      return "delete";
    case "reset":
      return has("--hard", "--merge", "--keep") ? "delete" : "change";
    case "checkout":
      if (has("--", ".", "-f", "--force")) return "delete";
      return words.length >= 2 && !has("-b", "-B", "--orphan") ? "delete" : "change";
    case "restore":
      return has("--staged", "-S") && !has("--worktree", "-W") ? "change" : "delete";
    case "switch":
      return has("--discard-changes", "-f", "--force") ? "delete" : "change";
    case "stash":
      if (first === "drop" || first === "clear") return "delete";
      return first === "list" || first === "show" ? "read" : "change";
    case "branch":
      if (has("-D", "-d", "--delete")) return "delete";
      return words.length === 0 &&
        !has("-m", "-M", "-c", "-C", "--move", "--copy", "-u", "--unset-upstream") &&
        !startsWith("--set-upstream-to", "--edit-description")
        ? "read"
        : "change";
    case "tag":
      return words.length === 0 || has("-l", "--list") ? "read" : "change";
    case "worktree":
      if (first === "remove" || first === "prune") return "delete";
      return first === "list" ? "read" : "change";
    case "reflog":
      return first === "expire" || first === "delete" ? "delete" : "read";
    case "update-ref":
      return has("-d") ? "delete" : "change";
    case "config":
      return texts.some((text) => gitConfigReads.has(text)) ? "read" : "escape";
    case "rebase":
      return has("-x", "--exec") || startsWith("--exec=") || texts.some((text) => /^-[a-z]*x/.test(text))
        ? "escape"
        : "change";
    case "bisect":
      return first === "run" ? "escape" : "change";
    case "grep":
      return "read";
    case "help":
      return has("-w") ? "escape" : "read";
    default:
      if (gitReadSubcommands.has(command.sub)) return "read";
      return gitChangeSubcommands.has(command.sub) ? "change" : "escape";
  }
}

function packageRisk(program: string, args: Word[]): CommandRisk {
  const words = positionals(args);
  if (words.some((word) => publishingSubcommands.has(word))) return "push";
  if (packageRunners.has(program)) return "network";
  if (program === "yarn" && words.length === 0) return "network";
  if (words.some((word) => fetchingSubcommands.has(word))) return "network";
  return "change";
}

function looksRemote(text: string): boolean {
  const value = text.startsWith("-") && text.includes("=") ? text.slice(text.indexOf("=") + 1) : text;
  return (/^[a-z][a-z0-9+.-]*:\/\//i.test(value) && !/^file:/i.test(value)) || /^[\w.-]+@[\w.-]+:/.test(value);
}

function programRisk(program: string, args: Word[], segment: Segment): CommandRisk {
  const texts = args.map((arg) => arg.text);
  if (escapePrograms.has(program)) return "escape";
  if (exporters.has(program)) {
    if (program === "export" && texts.includes("-f")) return "escape";
    return args.reduce<CommandRisk>((risk, arg) => {
      if (isAssignment(arg)) return worst(risk, variableRisk(assignedName(arg.text)));
      if (arg.text.startsWith("-")) return risk;
      return worst(risk, variableRisk(arg.text));
    }, "read");
  }
  const base = program.replace(/[\d.]+$/, "");
  if (interpreters.has(base)) return interpreterRisk(base, args, segment);
  if (program === "bun" || program === "deno") {
    if (texts.some((text) => ["-e", "--eval", "-p", "--print"].includes(optionName(text)))) return "escape";
    if (positionals(args)[0] === "eval") return "escape";
  }
  if (deletePrograms.has(program)) return "delete";
  if (program === "git") return gitRisk(args);
  if (networkPrograms.has(program)) return program === "gh" && texts[0] === "pr" ? "push" : "network";
  if (packageManagers.has(program) || packageRunners.has(program)) return packageRisk(program, args);
  if (program === "find") {
    if (texts.some((text) => ["-exec", "-execdir", "-ok", "-okdir"].includes(text))) return "escape";
    if (texts.includes("-delete")) return "delete";
    return texts.some((text) => text.startsWith("-fprint") || text === "-fls") ? "change" : "read";
  }
  if (program === "rg" && texts.some((text) => optionName(text) === "--pre")) return "escape";
  if (program === "sort") {
    if (texts.some((text) => abbreviates(text, "--compress-program"))) return "escape";
    if (texts.some((text) => abbreviates(text, "--output") || clusterHas(text, "o", sortValuedLetters)))
      return "change";
  }
  if (program === "tree" && texts.some((text) => abbreviates(text, "--output") || /^-[^-]*[oR]/.test(text)))
    return "change";
  if (program === "uniq" && operands(args, uniqValuedOptions).length > 1) return "change";
  if (program === "mv") return "delete";
  if (readPrograms.has(program)) return "read";
  return texts.some(looksRemote) ? "network" : "change";
}

function isDevice(text: string): boolean {
  return devicePaths.has(text) || /^\/dev\/fd\/\d+$/.test(text);
}

function pointsOutside(text: string): boolean {
  const candidates = text.includes("=") ? [text, text.slice(text.indexOf("=") + 1)] : [text];
  return candidates.some(
    (candidate) =>
      !isDevice(candidate) &&
      (candidate.startsWith("/") ||
        candidate.startsWith("~") ||
        candidate === ".." ||
        candidate.startsWith("../") ||
        candidate.includes("/../") ||
        candidate.endsWith("/..") ||
        candidate.includes("$HOME") ||
        candidate.includes("${HOME}")),
  );
}

function namesGitDirectory(text: string): boolean {
  return text.split(/[\\/=]/).includes(".git");
}

function pathArguments(program: string, args: Word[]): Word[] {
  if (program !== "find") return args;
  return args.filter((_, index) => index === 0 || !findPatternTests.has(args[index - 1]!.text));
}

const gitMessageSubcommands = new Set(["commit", "tag", "merge", "notes", "stash"]);

function gitMessageValues(args: Word[]): Set<Word> {
  const values = new Set<Word>();
  const command = gitCommand(args);
  if (!command || !gitMessageSubcommands.has(command.sub)) return values;
  for (let index = 0; index < command.rest.length; index += 1) {
    const text = command.rest[index]!.text;
    if (text === "--") break;
    if (text === "--message" || /^-[A-Za-z]*m$/.test(text)) {
      const value = command.rest[index + 1];
      if (value) values.add(value);
      index += 1;
    } else if (text.startsWith("--message=") || /^-m./s.test(text)) {
      values.add(command.rest[index]!);
    }
  }
  return values;
}

function globReachesParent(word: Word): boolean {
  if (word.pattern.includes("[")) return true;
  return word.pattern.split("/").some((part) => part.startsWith(".") && /[*?]/.test(part));
}

function expandsOutside(word: Word): boolean {
  if (isDevice(word.text)) return false;
  return word.expands || globReachesParent(word);
}

function touchesGitDirectory(text: string, pathsOnly: boolean): boolean {
  if (pathsOnly && (text.startsWith("-") || /[*?[]/.test(text))) return false;
  return namesGitDirectory(text);
}

function leavesFolder(command: ResolvedCommand): boolean {
  if (command.program !== "cd" && command.program !== "pushd") return false;
  const target = command.args.find((arg) => arg.text === "-" || !arg.text.startsWith("-"));
  return !target || target.text === "-" || target.dynamic;
}

function scopeOf(program: string, args: Word[]): string {
  if (program === "git") {
    const command = gitCommand(args);
    return command?.sub ? `git ${command.sub}` : "git";
  }
  if (!scopedPrograms.has(program)) return program;
  const sub = args.find((arg) => !arg.text.startsWith("-"));
  return sub ? `${program} ${sub.text}` : program;
}

const nodePackageManagers = new Set(["npm", "pnpm", "yarn", "bun"]);
const nodeInstallSubcommands = new Set(["install", "i", "add", "ci"]);
const codeInterpreters = new Set(["node", "nodejs", "python", "pypy", "ruby", "perl", "php"]);
const siteFetchers = new Set(["curl", "wget"]);
const siteFetcherRerouting = new Set([
  "-x",
  "--proxy",
  "--preproxy",
  "--connect-to",
  "--resolve",
  "-K",
  "--config",
  "-:",
  "--next",
  "-i",
  "--input-file",
  "-e",
  "--execute",
  "--unix-socket",
  "--abstract-unix-socket",
]);

function installsPackages(program: string, args: Word[]): boolean {
  if (args.some((arg) => arg.dynamic)) return false;
  const words = positionals(args);
  if (nodePackageManagers.has(program)) {
    if (program === "yarn" && words.length === 0) return true;
    return nodeInstallSubcommands.has(words[0] ?? "");
  }
  if (program === "pip" || program === "pip3") return words[0] === "install";
  if (program === "uv")
    return (words[0] === "pip" && words[1] === "install") || words[0] === "add" || words[0] === "sync";
  const base = program.replace(/[\d.]+$/, "");
  if (base === "python" && args[0]?.text === "-m" && args[1]) {
    return installsPackages(programName(args[1].text), args.slice(2));
  }
  return false;
}

function runsInlineCode(program: string, args: Word[]): boolean {
  const base = program.replace(/[\d.]+$/, "");
  if (!codeInterpreters.has(base)) return false;
  return !args.some((arg) => arg.dynamic || arg.text === "-m");
}

function fetchedSite(program: string, args: Word[]): string | null {
  if (!siteFetchers.has(program)) return null;
  if (args.some((arg) => arg.dynamic || siteFetcherRerouting.has(optionName(arg.text)))) return null;
  const hosts = new Set<string>();
  for (const arg of args) {
    if (!looksRemote(arg.text)) continue;
    let url: URL;
    try {
      url = new URL(arg.text);
    } catch {
      return null;
    }
    if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) return null;
    hosts.add(url.host.toLowerCase());
  }
  return hosts.size === 1 ? ([...hosts][0] ?? null) : null;
}

function standingFor(program: string, args: Word[], level: CommandRisk): StandingGrant | null {
  if (level === "network" && installsPackages(program, args)) return "packages";
  if (level === "escape" && runsInlineCode(program, args)) return "code";
  if (level === "network") {
    const site = fetchedSite(program, args);
    if (site) return `site:${site}`;
  }
  return null;
}

type SegmentVerdict = {
  risk: CommandRisk;
  outside: boolean;
  writes: boolean;
  scope: string;
  standing: StandingGrant | null;
  standingResidual: CommandRisk;
};

function judgeSegment(segment: Segment): SegmentVerdict {
  const command = resolveCommand(segment.words);
  let risk = command.risk;
  for (const name of command.assignments) {
    const level = variableRisk(name);
    risk = worst(risk, command.prefixed ? level : level === "escape" ? "escape" : "read");
  }
  let standing: StandingGrant | null = null;
  let standingResidual: CommandRisk = risk;
  if (command.program !== null) {
    const ownLevel = programRisk(command.program, command.args, segment);
    const programLevel = command.fed
      ? fedReadPrograms.has(command.program)
        ? worst(ownLevel, "change")
        : "escape"
      : ownLevel;
    if (!command.fed && (programLevel === "network" || programLevel === "escape")) {
      standing = standingFor(command.program, command.args, programLevel);
    }
    risk = worst(risk, programLevel);
    const pathsOnly = programLevel === "read";
    const checked = pathsOnly ? pathArguments(command.program, command.args) : command.args;
    if (checked.some((arg) => touchesGitDirectory(arg.text, pathsOnly))) {
      risk = "escape";
      standingResidual = "escape";
    }
  }
  const outputs = segment.outputs.filter((target) => !isDevice(target.text));
  const inputs = segment.inputs.filter((target) => !isDevice(target.text));
  const writes = outputs.length > 0;
  if (writes) {
    risk = worst(risk, "change");
    standingResidual = worst(standingResidual, "change");
  }
  if (outputs.some((target) => namesGitDirectory(target.text))) {
    risk = "escape";
    standingResidual = "escape";
  }
  const lastProgram = Math.max(-1, ...command.programIndexes);
  const onlyAssigns = command.program === null || exporters.has(command.program);
  const messageValues = command.program === "git" ? gitMessageValues(command.args) : new Set<Word>();
  const isArgument = (word: Word, index: number) =>
    !command.programIndexes.has(index) &&
    !messageValues.has(word) &&
    !(isAssignment(word) && (onlyAssigns || index < lastProgram));
  const outside =
    segment.words.some((word, index) =>
      command.programIndexes.has(index)
        ? !word.text.startsWith("/") && pointsOutside(word.text)
        : pointsOutside(word.text) || (isArgument(word, index) && expandsOutside(word)),
    ) ||
    [...inputs, ...outputs].some((target) => target.dynamic || pointsOutside(target.text)) ||
    leavesFolder(command);
  const programScope = command.program === null ? "shell" : scopeOf(command.program, command.args);
  const scope = command.fed ? `xargs ${programScope}` : programScope;
  const standingHolds = standing !== null && order.indexOf(standingResidual) <= order.indexOf("change");
  return {
    risk,
    outside,
    writes,
    scope,
    standing: standingHolds ? standing : null,
    standingResidual: standingHolds ? standingResidual : risk,
  };
}

const unparsedVerdict: SegmentVerdict = {
  risk: "escape",
  outside: false,
  writes: false,
  scope: "shell",
  standing: null,
  standingResidual: "escape",
};

const arithmeticComparisons = new Set(["-eq", "-ne", "-lt", "-le", "-gt", "-ge"]);
const substitutionInSubscript = /\[[^\]]*(?:\$\(|`|\$\[)/;
const integerLiteral = /^-?\d+$/;

function comparesNamesArithmetically(segment: Segment): boolean {
  return segment.words.some((word, index) => {
    if (word.quoted || !arithmeticComparisons.has(word.text)) return false;
    return [segment.words[index - 1], segment.words[index + 1]].some(
      (operand) => !operand || !integerLiteral.test(operand.text),
    );
  });
}

function evaluatesNames(parsed: ParsedCommand): boolean {
  const words = parsed.segments.flatMap((segment) => [...segment.words, ...segment.inputs, ...segment.outputs]);
  if (words.some((word) => substitutionInSubscript.test(word.text))) return true;
  const conditional = words.some((word) => !word.quoted && (word.text === "[[" || word.text === "]]"));
  return conditional && parsed.segments.some(comparesNamesArithmetically);
}

function judgeCommand(command: string): SegmentVerdict[] {
  const parsed = parseCommand(command);
  const verdicts = parsed.segments.map(judgeSegment);
  return parsed.ambiguous || evaluatesNames(parsed) ? [...verdicts, unparsedVerdict] : verdicts;
}

export function splitCommand(command: string): string[][] {
  return parseCommand(command).segments.map((segment) => segment.words.map((word) => word.text));
}

export function classifyCommand(command: string): { risk: CommandRisk; outside: boolean; redirects: boolean } {
  const verdicts = judgeCommand(command);
  return {
    risk: verdicts.reduce<CommandRisk>((risk, verdict) => worst(risk, verdict.risk), "read"),
    outside: verdicts.some((verdict) => verdict.outside),
    redirects: verdicts.some((verdict) => verdict.writes),
  };
}

export function commandPrograms(command: string): { word: string; name: string }[] {
  return parseCommand(command).segments.flatMap((segment) =>
    [...resolveCommand(segment.words).programIndexes].map((index) => {
      const word = segment.words[index]!.text;
      return { word, name: programName(word) };
    }),
  );
}

export function commandScope(command: string): string {
  const scopes = judgeCommand(command)
    .filter((verdict) => verdict.risk !== "read")
    .map((verdict) => verdict.scope);
  const unique = [...new Set(scopes)];
  return unique.length > 0 ? unique.join(" && ") : "read";
}

export type GateRequest =
  | { type: "command"; command: string }
  | { type: "write"; path: string }
  | { type: "delete"; path: string }
  | { type: "network"; target: string }
  | { type: "publish"; what: string };

export type CommandStanding = { grants: StandingGrant[]; residual: CommandRisk };

export function commandStanding(command: string): CommandStanding | null {
  const grants = new Set<StandingGrant>();
  let residual: CommandRisk = "read";
  for (const verdict of judgeCommand(command)) {
    if (verdict.outside) return null;
    if (verdict.risk === "network" || verdict.risk === "escape") {
      if (!verdict.standing) return null;
      grants.add(verdict.standing);
      residual = worst(residual, verdict.standingResidual);
      continue;
    }
    if (verdict.risk === "delete" || verdict.risk === "push") return null;
    residual = worst(residual, verdict.risk);
  }
  const list = [...grants].sort();
  if (list.length === 0) return null;
  if (list.some((grant) => grant.startsWith("site:")) && list.length > 1) return null;
  return { grants: list, residual };
}

export type GateDecision =
  | { action: "allow" }
  | {
      action: "ask";
      kind: ApprovalKind;
      scopeKey: string;
      grants?: StandingGrant[];
    };

function decideOrdinary(mode: PermissionMode, risk: CommandRisk, command: string): GateDecision {
  if (mode === "auto" || (risk === "read" && mode === "edits")) return { action: "allow" };
  if (risk === "read" && mode === "ask") {
    return { action: "ask", kind: "command", scopeKey: "read" };
  }
  return { action: "ask", kind: "command", scopeKey: commandScope(command) };
}

export function decide(
  mode: PermissionMode,
  request: GateRequest,
  granted: (grant: StandingGrant) => boolean = () => false,
): GateDecision {
  switch (request.type) {
    case "write":
      if (mode === "edits" || mode === "auto") return { action: "allow" };
      return { action: "ask", kind: "file_write", scopeKey: "write" };
    case "delete":
      return { action: "ask", kind: "file_write", scopeKey: `delete:${request.path}` };
    case "network":
      return { action: "ask", kind: "network", scopeKey: `network:${request.target}` };
    case "publish":
      return { action: "ask", kind: "publish", scopeKey: `publish:${request.what}` };
    case "command": {
      const { risk, outside } = classifyCommand(request.command);
      const standing = risk === "network" || risk === "escape" ? commandStanding(request.command) : null;
      if (standing) {
        if (standing.grants.every(granted)) return decideOrdinary(mode, standing.residual, request.command);
        return {
          action: "ask",
          kind: risk === "network" ? "network" : "command",
          grants: standing.grants,
          scopeKey: `${standing.grants.join("+")}|${commandScope(request.command)}`,
        };
      }
      if (risk === "delete" || risk === "push" || risk === "escape") {
        return {
          action: "ask",
          kind: risk === "push" ? "publish" : "command",
          scopeKey: request.command,
        };
      }
      if (risk === "network") {
        return { action: "ask", kind: "network", scopeKey: request.command };
      }
      if (outside) return { action: "ask", kind: "command", scopeKey: request.command };
      return decideOrdinary(mode, risk, request.command);
    }
  }
}

export type ShellPublishing = "git_push" | "pull_request";

function segmentPublishing(segment: Segment): ShellPublishing | null {
  const command = resolveCommand(segment.words);
  if (command.program === "git") return gitCommand(command.args)?.sub === "push" ? "git_push" : null;
  if (command.program === "gh") {
    const words = positionals(command.args);
    const pr = words.indexOf("pr");
    return pr >= 0 && ["create", "new"].includes(words[pr + 1] ?? "") ? "pull_request" : null;
  }
  return null;
}

export function shellPublishing(command: string): ShellPublishing | null {
  for (const segment of parseCommand(command).segments) {
    const found = segmentPublishing(segment);
    if (found) return found;
  }
  return null;
}
