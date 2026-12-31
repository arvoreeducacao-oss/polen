import { fork, type ChildProcess } from "node:child_process";
import { rmSync } from "node:fs";
import type { DoorMessage } from "./messages.ts";
import { EngineMessage, engineSocketVariable } from "./messages.ts";

const stopLimitMs = 10_000;

export type LoadedEngine = { workbench: boolean };

export type EngineProcess = {
  readonly socketPath: string;
  load(): Promise<LoadedEngine>;
  open(options: { resumed: boolean }): Promise<void>;
  busy(): Promise<string[]>;
  closeWhenIdle(): Promise<string[]>;
  stop(): Promise<void>;
  onLost(listener: () => void): void;
};

export class ForkedEngine implements EngineProcess {
  readonly socketPath: string;
  private readonly script: string;
  private readonly env: NodeJS.ProcessEnv;
  private child: ChildProcess | null = null;
  private loading: Promise<LoadedEngine> | null = null;
  private leaving = false;
  private lost: () => void = () => undefined;

  constructor(options: { script: string; socketPath: string; env: NodeJS.ProcessEnv }) {
    this.script = options.script;
    this.socketPath = options.socketPath;
    this.env = options.env;
  }

  onLost(listener: () => void): void {
    this.lost = listener;
  }

  load(): Promise<LoadedEngine> {
    this.loading ??= this.start();
    return this.loading;
  }

  async open(options: { resumed: boolean }): Promise<void> {
    await this.load();
    const answer = await this.ask({ type: "open", resumed: options.resumed }, ["opened", "open_failed"]);
    if (answer.type !== "opened") throw new Error("engine_open_failed");
  }

  async busy(): Promise<string[]> {
    const answer = await this.ask({ type: "busy" }, ["busy"]);
    return answer.type === "busy" ? answer.reasons : ["unknown"];
  }

  async closeWhenIdle(): Promise<string[]> {
    const child = this.child;
    if (!child) return [];
    this.leaving = true;
    const gone = new Promise<void>((resolve) => child.once("exit", () => resolve()));
    const answer = await this.ask({ type: "close_when_idle" }, ["closing"]);
    const reasons = answer.type === "closing" ? answer.reasons : ["unknown"];
    if (reasons.length > 0) {
      this.leaving = false;
      return reasons;
    }
    const timer = setTimeout(() => child.kill("SIGKILL"), stopLimitMs);
    await gone;
    clearTimeout(timer);
    return [];
  }

  async stop(): Promise<void> {
    const child = this.child;
    if (!child) return;
    this.leaving = true;
    const gone = new Promise<void>((resolve) => child.once("exit", () => resolve()));
    child.kill("SIGTERM");
    const timer = setTimeout(() => child.kill("SIGKILL"), stopLimitMs);
    await gone;
    clearTimeout(timer);
  }

  private async start(): Promise<LoadedEngine> {
    rmSync(this.socketPath, { force: true });
    this.leaving = false;
    const child = fork(this.script, [], {
      env: { ...this.env, [engineSocketVariable]: this.socketPath },
      stdio: ["ignore", "inherit", "inherit", "ipc"],
    });
    this.child = child;
    child.once("exit", () => {
      this.child = null;
      this.loading = null;
      if (!this.leaving) this.lost();
    });
    const loaded = await this.waitFor(child, ["loaded"]);
    return { workbench: loaded.type === "loaded" && loaded.workbench };
  }

  private ask(message: DoorMessage, types: EngineMessage["type"][]): Promise<EngineMessage> {
    const child = this.child;
    if (!child?.connected) return Promise.reject(new Error("engine_gone"));
    const answer = this.waitFor(child, types);
    child.send(message);
    return answer;
  }

  private waitFor(child: ChildProcess, types: EngineMessage["type"][]): Promise<EngineMessage> {
    return new Promise((resolve, reject) => {
      const onMessage = (raw: unknown) => {
        const parsed = EngineMessage.safeParse(raw);
        if (!parsed.success || !types.includes(parsed.data.type)) return;
        finish();
        resolve(parsed.data);
      };
      const onExit = () => {
        finish();
        reject(new Error("engine_gone"));
      };
      const finish = () => {
        child.off("message", onMessage);
        child.off("exit", onExit);
      };
      child.on("message", onMessage);
      child.once("exit", onExit);
    });
  }
}
