import { WorkbenchClient } from "@polen/workbench";
import type { EngineConfig } from "../config.ts";
import { localWorkspace } from "./local.ts";
import { unavailableWorkspace, workbenchWorkspace } from "./workbench.ts";
import type { WorkspaceHost } from "./types.ts";

export { fileReadLimit, localFiles, localProcesses, localWorkspace } from "./local.ts";
export { loadPty } from "./pty.ts";
export { remoteEnv, unavailableWorkspace, workbenchWorkspace } from "./workbench.ts";
export * from "./types.ts";

export function commandsAfter(ready: () => Promise<void>, host: WorkspaceHost): WorkspaceHost {
  return {
    ...host,
    processes: {
      ...host.processes,
      runShell: async (request) => {
        await ready();
        return host.processes.runShell(request);
      },
    },
    within: (root) => commandsAfter(ready, host.within(root)),
  };
}

export function workspaceFor(config: EngineConfig): WorkspaceHost {
  if (config.mode === "local") return localWorkspace;
  const socketPath = config.server?.workbenchSocket;
  return socketPath ? workbenchWorkspace(new WorkbenchClient({ socketPath })) : unavailableWorkspace;
}
