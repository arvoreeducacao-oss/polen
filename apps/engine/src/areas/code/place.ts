import { homedir } from "node:os";
import { join } from "node:path";
import type { CodeRunsOn } from "@polen/shared";
import type { ExecutorHub } from "../../executor/hub.ts";
import { executorWorkspace, macWorktrees, type MacWorktrees } from "../../executor/workspace.ts";
import type { WorkspaceHost } from "../../workspace-host/index.ts";
import type { AreaContext } from "../context.ts";
import { isInside } from "./workspace.ts";

export type CodePlace = {
  host: WorkspaceHost;
  runsOn: CodeRunsOn;
  home: string;
  root: string | null;
  worktrees: string;
  scratch: string;
  macWorktrees?: MacWorktrees;
};

export type DesktopPlaces = {
  place: (deviceId: string, folderPath: string, conversationId?: string) => CodePlace | null;
  name: (deviceId: string) => string | null;
};

export function desktopPlaces(hub: ExecutorHub): DesktopPlaces {
  const desktop = (deviceId: string) => hub.desktops().find((item) => item.id === deviceId) ?? null;
  return {
    place: (deviceId, folderPath, conversationId) => {
      const shared = desktop(deviceId)?.folders.find((folder) => isInside(folder.path, folderPath));
      if (!shared) return null;
      return {
        host: executorWorkspace(hub, deviceId, shared.path, conversationId),
        runsOn: "desktop",
        home: shared.path,
        root: null,
        worktrees: shared.path,
        scratch: shared.path,
        macWorktrees: macWorktrees(hub, deviceId),
      };
    },
    name: (deviceId) => desktop(deviceId)?.name ?? null,
  };
}

export function codePlace(context: Pick<AreaContext, "config" | "workspace">): CodePlace | null {
  const host = context.workspace;
  if (host.kind === "local") {
    return {
      host,
      runsOn: "this_computer",
      home: homedir(),
      root: null,
      worktrees: join(context.config.dataDir, "code", "worktrees"),
      scratch: join(context.config.dataDir, "code", "scratch"),
    };
  }
  if (host.kind === "workbench") {
    const root = context.config.workRoot ?? "/work";
    return {
      host,
      runsOn: "cloud",
      home: root,
      root,
      worktrees: join(root, ".moss", "worktrees"),
      scratch: join(root, ".moss", "scratch"),
    };
  }
  return null;
}
