import { chmodSync, chownSync, existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";
import type { AgentUser } from "./server.ts";

const Id = z.coerce.number().int().min(1).max(2_147_483_647);

const StartupEnv = z.object({
  POLEN_WORKBENCH_SOCKET: z.string().startsWith("/").default("/run/polen-workbench/workbench.sock"),
  POLEN_WORK_ROOT: z.string().startsWith("/").default("/work"),
  POLEN_AGENT_UID: Id.optional(),
  POLEN_AGENT_GID: Id.optional(),
  POLEN_SOCKET_GID: Id.optional(),
  HOME: z.string().optional(),
});

export type StartupPlan = {
  socketPath: string;
  root: string;
  agent: AgentUser | null;
  socketGid: number | null;
  home: string | null;
};

export class StartupError extends Error {}

export function startupPlan(env: NodeJS.ProcessEnv, uid: number | null): StartupPlan {
  const parsed = StartupEnv.parse(env);
  const privileged = uid === 0;
  const agent =
    parsed.POLEN_AGENT_UID !== undefined && parsed.POLEN_AGENT_GID !== undefined
      ? { uid: parsed.POLEN_AGENT_UID, gid: parsed.POLEN_AGENT_GID }
      : null;
  if (privileged && !agent) throw new StartupError("Running as root needs POLEN_AGENT_UID and POLEN_AGENT_GID");
  if (privileged && parsed.POLEN_SOCKET_GID === undefined)
    throw new StartupError("Running as root needs POLEN_SOCKET_GID");
  return {
    socketPath: parsed.POLEN_WORKBENCH_SOCKET,
    root: parsed.POLEN_WORK_ROOT,
    agent: privileged ? agent : null,
    socketGid: privileged ? (parsed.POLEN_SOCKET_GID ?? null) : null,
    home: parsed.HOME?.startsWith(`${parsed.POLEN_WORK_ROOT}/`) ? parsed.HOME : null,
  };
}

export function prepareFolders(plan: StartupPlan): void {
  mkdirSync(plan.root, { recursive: true });
  if (plan.home) mkdirSync(plan.home, { recursive: true });
  if (plan.agent) {
    for (const folder of [plan.root, plan.home]) {
      if (!folder) continue;
      const info = statSync(folder);
      if (info.uid !== plan.agent.uid || info.gid !== plan.agent.gid) chownSync(folder, plan.agent.uid, plan.agent.gid);
    }
  }
  const socketFolder = dirname(plan.socketPath);
  mkdirSync(socketFolder, { recursive: true });
  if (plan.socketGid !== null) {
    chownSync(socketFolder, 0, plan.socketGid);
    chmodSync(socketFolder, 0o750);
  }
  if (existsSync(plan.socketPath)) rmSync(plan.socketPath);
}

export function protectSocket(plan: StartupPlan): void {
  if (plan.socketGid !== null) chownSync(plan.socketPath, 0, plan.socketGid);
  chmodSync(plan.socketPath, 0o660);
}
