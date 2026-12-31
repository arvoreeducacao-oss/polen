import { localProcesses, type CommandResult, type ProcessHost, type ShellRequest } from "../../workspace-host/index.ts";

export { type CommandResult } from "../../workspace-host/index.ts";

export function runCommand(input: ShellRequest, host: ProcessHost = localProcesses): Promise<CommandResult> {
  return host.runShell(input);
}
