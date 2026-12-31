import { AnalysisRuntime, AnalysisSandboxReply } from "@polen/shared";
import pyodideManifest from "pyodide/package.json";
import { pythonWorkerMain } from "./python-worker.ts";

export const pyodideIndexUrl = `https://cdn.jsdelivr.net/pyodide/v${pyodideManifest.version}/full/`;
export const sandboxFrameUrl = "/api/analysis/sandbox";
export const sandboxRuntimeUrl = "/api/analysis/runtime";
export const startupTimeoutMs = 20_000;
const idleMs = 5 * 60_000;

export type SandboxFile = { name: string; bytes: ArrayBuffer };

export type SandboxOutcome =
  | Extract<AnalysisSandboxReply, { type: "result" }>
  | { type: "failed"; reason: "runtime_unavailable" | "runtime_slow" | "crashed" | "timeout" };

type Startup = "started" | "unavailable" | "late";

export function sandboxWorkerSource(indexUrl: string = pyodideIndexUrl): string {
  return `(${pythonWorkerMain.toString()})(${JSON.stringify(indexUrl)});`;
}

async function pythonIndexUrl(): Promise<string> {
  try {
    const response = await fetch(sandboxRuntimeUrl, { credentials: "same-origin" });
    const runtime = AnalysisRuntime.safeParse(await response.json());
    return (runtime.success && runtime.data.indexUrl) || pyodideIndexUrl;
  } catch {
    return pyodideIndexUrl;
  }
}

export function sandboxFileNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((name) => {
    const clean =
      Array.from(name, (char) => (char === "/" || char === "\\" || char.charCodeAt(0) < 32 ? "_" : char))
        .join("")
        .slice(0, 120) || "file";
    let candidate = clean;
    for (let copy = 2; used.has(candidate); copy += 1) candidate = `${copy}-${clean}`;
    used.add(candidate);
    return candidate;
  });
}

function withDeadline(startup: Promise<Startup>, ms: number): Promise<Startup> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve("late"), ms);
    void startup.then((value) => {
      clearTimeout(timer);
      resolve(value);
    });
  });
}

export class PythonSandbox {
  private frame: HTMLIFrameElement | null = null;
  private startup: Promise<Startup> | null = null;
  private workerAlive = false;
  private stopListening: (() => void) | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private idle: ReturnType<typeof setTimeout> | null = null;

  run(code: string, files: SandboxFile[], timeoutMs: number): Promise<SandboxOutcome> {
    const task = this.queue.then(() => this.execute(code, files, timeoutMs));
    this.queue = task.catch(() => undefined);
    return task;
  }

  dispose(): void {
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    this.stopListening?.();
    this.stopListening = null;
    this.frame?.remove();
    this.frame = null;
    this.startup = null;
    this.workerAlive = false;
  }

  private boot(): Promise<Startup> {
    return new Promise((resolve) => {
      const frame = document.createElement("iframe");
      frame.sandbox.add("allow-scripts");
      frame.setAttribute("aria-hidden", "true");
      frame.tabIndex = -1;
      frame.style.display = "none";
      const onMessage = (event: MessageEvent) => {
        if (event.source !== frame.contentWindow) return;
        const reply = AnalysisSandboxReply.safeParse(event.data);
        if (!reply.success) return;
        if (reply.data.type === "ready") this.workerAlive = true;
        else if (reply.data.type === "started") resolve("started");
        else if (reply.data.type === "failed") resolve("unavailable");
      };
      window.addEventListener("message", onMessage);
      this.stopListening = () => window.removeEventListener("message", onMessage);
      const indexUrl = pythonIndexUrl();
      frame.addEventListener(
        "load",
        () => {
          void indexUrl.then((url) =>
            frame.contentWindow?.postMessage({ type: "boot", worker: sandboxWorkerSource(url) }, "*"),
          );
        },
        { once: true },
      );
      frame.src = sandboxFrameUrl;
      document.body.appendChild(frame);
      this.frame = frame;
    });
  }

  private keepUntilIdle(): void {
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => this.dispose(), idleMs);
  }

  private async execute(code: string, files: SandboxFile[], timeoutMs: number): Promise<SandboxOutcome> {
    if (this.idle) clearTimeout(this.idle);
    const begun = Date.now();
    this.startup ??= this.boot();
    const startup = await withDeadline(this.startup, startupTimeoutMs);
    const frame = this.frame;
    if (startup !== "started" || !frame) {
      if (startup === "late" && this.workerAlive) {
        this.keepUntilIdle();
        return { type: "failed", reason: "runtime_slow" };
      }
      this.dispose();
      return { type: "failed", reason: "runtime_unavailable" };
    }
    const outcome = await new Promise<SandboxOutcome>((resolve) => {
      const finish = (result: SandboxOutcome) => {
        clearTimeout(timer);
        window.removeEventListener("message", onMessage);
        resolve(result);
      };
      const timer = setTimeout(
        () => finish({ type: "failed", reason: "timeout" }),
        Math.max(0, timeoutMs - (Date.now() - begun)),
      );
      const onMessage = (event: MessageEvent) => {
        if (event.source !== frame.contentWindow) return;
        const reply = AnalysisSandboxReply.safeParse(event.data);
        if (!reply.success) {
          finish({ type: "failed", reason: "crashed" });
          return;
        }
        if (reply.data.type === "result" || reply.data.type === "failed") finish(reply.data);
      };
      window.addEventListener("message", onMessage);
      frame.contentWindow?.postMessage(
        { code, files },
        "*",
        files.map((file) => file.bytes),
      );
    });
    if (outcome.type === "failed") this.dispose();
    else this.keepUntilIdle();
    return outcome;
  }
}
