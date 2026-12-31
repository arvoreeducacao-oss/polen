import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { IPty } from "node-pty";
import { z } from "zod";
import { stripAnsi, type PlanLogin, type PlanLoginFailure, type PlanLoginProvider } from "@polen/shared";
import { loadPty } from "../areas/code/terminals.ts";
import { findExecutable } from "../providers/cli/process.ts";

type PtyModule = NonNullable<Awaited<ReturnType<typeof loadPty>>>;

type Recipe = {
  command: string;
  args: string[];
  env?: Record<string, string>;
  hosts: string[];
  needsCode: boolean;
  deviceCode?: RegExp;
  prepare?: (home: string) => void;
  savedLogin?: (home: string) => boolean;
  success?: RegExp;
  failure?: RegExp;
};

const GeminiSettings = z.record(z.string(), z.unknown());

function chooseGoogleSignIn(home: string): void {
  const folder = join(home, ".gemini");
  const file = join(folder, "settings.json");
  let settings: Record<string, unknown> = {};
  if (existsSync(file)) {
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(file, "utf8"));
    } catch {
      return;
    }
    const parsed = GeminiSettings.safeParse(raw);
    if (!parsed.success) return;
    settings = parsed.data;
  }
  const security = GeminiSettings.safeParse(settings.security);
  const auth = GeminiSettings.safeParse(security.success ? security.data.auth : undefined);
  if ((auth.success && auth.data.selectedType) || settings.selectedAuthType) return;
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const nextSecurity = security.success ? security.data : {};
  const nextAuth = auth.success ? auth.data : {};
  writeFileSync(
    file,
    JSON.stringify(
      { ...settings, security: { ...nextSecurity, auth: { ...nextAuth, selectedType: "oauth-personal" } } },
      null,
      2,
    ),
    { mode: 0o600 },
  );
}

export const planLoginRecipes: Record<PlanLoginProvider, Recipe> = {
  claude_code: {
    command: "claude",
    args: ["auth", "login", "--claudeai"],
    hosts: ["claude.ai", "claude.com", "console.anthropic.com"],
    needsCode: true,
    success: /login successful/i,
    failure: /(oauth error|invalid code|login failed|authorization failed)/i,
  },
  codex: {
    command: "codex",
    args: ["login", "--device-auth"],
    hosts: ["auth.openai.com"],
    needsCode: false,
    deviceCode: /\b[A-Z0-9]{4,5}-[A-Z0-9]{4,5}\b/,
  },
  gemini_cli: {
    command: "gemini",
    args: [],
    env: { NO_BROWSER: "true" },
    hosts: ["accounts.google.com"],
    needsCode: true,
    prepare: chooseGoogleSignIn,
    savedLogin: (home) => existsSync(join(home, ".gemini", "oauth_creds.json")),
    failure: /(failed to login|invalid_grant|authentication failed)/i,
  },
};

const controlCharacter = new RegExp(
  `[${String.fromCharCode(0)}-${String.fromCharCode(31)}${String.fromCharCode(127)}]`,
);

export function findLoginLink(screen: string, hosts: string[]): string | null {
  const candidates = screen.match(/https:\/\/[^\s"'<>]+/g) ?? [];
  for (const raw of candidates.reverse()) {
    const trimmed = (raw.split(controlCharacter)[0] ?? "").replace(/[).,;]+$/, "");
    try {
      const url = new URL(trimmed);
      if (hosts.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`))) return url.toString();
    } catch {
      continue;
    }
  }
  return null;
}

type Run = {
  pty: IPty;
  output: string;
  afterCode: string | null;
  finished: boolean;
  timers: NodeJS.Timeout[];
};

const outputLimit = 64_000;

export class PlanLoginError extends Error {
  readonly code: "not_waiting";
  constructor(code: "not_waiting") {
    super(code);
    this.code = code;
  }
}

export class PlanLoginService {
  private readonly env: () => NodeJS.ProcessEnv;
  private readonly folder: string;
  private readonly verify: (provider: PlanLoginProvider) => Promise<{ signedIn: boolean; account: string | null }>;
  private readonly onSignedIn: (provider: PlanLoginProvider) => Promise<void>;
  private readonly pty: () => Promise<PtyModule | null>;
  private readonly linkTimeoutMs: number;
  private readonly totalTimeoutMs: number;
  private readonly settleMs: number;
  private readonly runs = new Map<PlanLoginProvider, Run>();
  private readonly states = new Map<PlanLoginProvider, PlanLogin>();

  constructor(options: {
    env: () => NodeJS.ProcessEnv;
    folder: string;
    verify: (provider: PlanLoginProvider) => Promise<{ signedIn: boolean; account: string | null }>;
    onSignedIn: (provider: PlanLoginProvider) => Promise<void>;
    pty?: () => Promise<PtyModule | null>;
    linkTimeoutMs?: number;
    totalTimeoutMs?: number;
    settleMs?: number;
  }) {
    this.env = options.env;
    this.folder = options.folder;
    this.verify = options.verify;
    this.onSignedIn = options.onSignedIn;
    this.pty = options.pty ?? loadPty;
    this.linkTimeoutMs = options.linkTimeoutMs ?? 60_000;
    this.totalTimeoutMs = options.totalTimeoutMs ?? 15 * 60_000;
    this.settleMs = options.settleMs ?? 3_000;
  }

  state(provider: PlanLoginProvider): PlanLogin {
    return this.states.get(provider) ?? { provider, status: "idle" };
  }

  list(): PlanLogin[] {
    return (Object.keys(planLoginRecipes) as PlanLoginProvider[]).map((provider) => this.state(provider));
  }

  async start(provider: PlanLoginProvider): Promise<PlanLogin> {
    this.stop(provider);
    this.states.set(provider, { provider, status: "starting" });
    const recipe = planLoginRecipes[provider];
    const env = this.env();
    const home = env.HOME ?? homedir();
    const executable = findExecutable(recipe.command, env);
    if (!executable) return this.fail(provider, "cli_missing");
    const pty = await this.pty();
    if (!pty) return this.fail(provider, "terminal_unavailable");
    try {
      recipe.prepare?.(home);
    } catch {
      return this.fail(provider, "exited");
    }
    mkdirSync(this.folder, { recursive: true, mode: 0o700 });
    let instance: IPty;
    try {
      instance = pty.spawn(executable, recipe.args, {
        name: "xterm-256color",
        cols: 1000,
        rows: 40,
        cwd: this.folder,
        env: { ...env, ...recipe.env, TERM: "xterm-256color" },
      });
    } catch {
      return this.fail(provider, "exited");
    }
    const run: Run = { pty: instance, output: "", afterCode: null, finished: false, timers: [] };
    this.runs.set(provider, run);
    instance.onData((data) => {
      if (this.runs.get(provider) !== run) return;
      run.output = (run.output + data).slice(-outputLimit);
      if (run.afterCode !== null) run.afterCode = (run.afterCode + data).slice(-outputLimit);
      this.read(provider, run);
    });
    instance.onExit(({ exitCode }) => {
      if (this.runs.get(provider) !== run || run.finished) return;
      if (exitCode === 0) void this.complete(provider, run);
      else this.fail(provider, run.afterCode !== null ? "rejected" : "exited");
    });
    run.timers.push(
      setTimeout(() => {
        if (this.runs.get(provider) === run && this.state(provider).status === "starting") {
          this.fail(provider, "no_link");
        }
      }, this.linkTimeoutMs),
      setTimeout(() => {
        if (this.runs.get(provider) === run && !run.finished) this.fail(provider, "timed_out");
      }, this.totalTimeoutMs),
    );
    if (recipe.savedLogin) {
      const saved = recipe.savedLogin;
      const poll = setInterval(() => {
        if (run.afterCode !== null && saved(home)) void this.complete(provider, run);
      }, 500);
      run.timers.push(poll);
    }
    return this.state(provider);
  }

  submitCode(provider: PlanLoginProvider, code: string): PlanLogin {
    const run = this.runs.get(provider);
    const state = this.state(provider);
    if (!run || state.status !== "waiting" || !state.needsCode) throw new PlanLoginError("not_waiting");
    run.afterCode = "";
    run.pty.write(`${code}\r`);
    this.states.set(provider, { provider, status: "checking" });
    return this.state(provider);
  }

  cancel(provider: PlanLoginProvider): PlanLogin {
    this.stop(provider);
    this.states.set(provider, { provider, status: "idle" });
    return this.state(provider);
  }

  signingIn(): boolean {
    return this.runs.size > 0 || [...this.states.values()].some((state) => state.status === "checking");
  }

  close(): void {
    for (const provider of [...this.runs.keys()]) this.stop(provider);
  }

  private read(provider: PlanLoginProvider, run: Run): void {
    const recipe = planLoginRecipes[provider];
    const screen = stripAnsi(run.output);
    if (this.state(provider).status === "starting") {
      const url = findLoginLink(screen, recipe.hosts);
      const code = recipe.deviceCode ? (screen.match(recipe.deviceCode)?.[0] ?? null) : null;
      if (url && (!recipe.deviceCode || code)) {
        this.states.set(provider, {
          provider,
          status: "waiting",
          url,
          code,
          needsCode: recipe.needsCode,
          expiresAt: new Date(Date.now() + this.totalTimeoutMs).toISOString(),
        });
      }
    }
    if (run.afterCode === null) return;
    const answer = stripAnsi(run.afterCode);
    if (recipe.success?.test(answer)) {
      run.timers.push(setTimeout(() => void this.complete(provider, run), this.settleMs));
      return;
    }
    if (recipe.failure?.test(answer)) this.fail(provider, "rejected");
  }

  private async complete(provider: PlanLoginProvider, run: Run): Promise<void> {
    if (run.finished || this.runs.get(provider) !== run) return;
    run.finished = true;
    this.states.set(provider, { provider, status: "checking" });
    this.stop(provider);
    const result = await this.verify(provider).catch(() => ({ signedIn: false, account: null }));
    if (!result.signedIn) {
      this.states.set(provider, { provider, status: "failed", reason: "still_signed_out" });
      return;
    }
    this.states.set(provider, { provider, status: "done", account: result.account });
    await this.onSignedIn(provider).catch(() => undefined);
  }

  private fail(provider: PlanLoginProvider, reason: PlanLoginFailure): PlanLogin {
    const run = this.runs.get(provider);
    if (run) run.finished = true;
    this.stop(provider);
    this.states.set(provider, { provider, status: "failed", reason });
    return this.state(provider);
  }

  private stop(provider: PlanLoginProvider): void {
    const run = this.runs.get(provider);
    if (!run) return;
    this.runs.delete(provider);
    for (const timer of run.timers) clearTimeout(timer);
    run.output = "";
    run.afterCode = null;
    try {
      run.pty.kill();
    } catch {
      return;
    }
  }
}
