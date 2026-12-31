import { chmodSync, mkdirSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import { join } from "node:path";
import { WorkbenchClient } from "@polen/workbench";
import { createWorkbenchServer } from "@polen/workbench/server";

export class MacBench {
  private readonly folder: string;
  private readonly env: () => NodeJS.ProcessEnv;
  private server: Server | null = null;
  private starting: Promise<WorkbenchClient> | null = null;

  constructor(options: { folder: string; env: () => NodeJS.ProcessEnv }) {
    this.folder = options.folder;
    this.env = options.env;
  }

  client(): Promise<WorkbenchClient> {
    this.starting ??= this.start().catch((error: unknown) => {
      this.starting = null;
      throw error;
    });
    return this.starting;
  }

  close(): void {
    this.server?.close();
    this.server = null;
    this.starting = null;
  }

  private async start(): Promise<WorkbenchClient> {
    mkdirSync(this.folder, { recursive: true, mode: 0o700 });
    chmodSync(this.folder, 0o700);
    const socketPath = join(this.folder, "bench.sock");
    rmSync(socketPath, { force: true });
    const server = createWorkbenchServer({ root: "/", env: this.env(), protectGitFolders: true });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(socketPath, () => {
        server.off("error", reject);
        resolve();
      });
    });
    chmodSync(socketPath, 0o600);
    this.server = server;
    return new WorkbenchClient({ socketPath });
  }
}
