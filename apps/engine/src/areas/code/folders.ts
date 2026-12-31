import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import type { CodeFolder, FolderSuggestion, ProjectFolder, SetProjectFolderBody } from "@polen/shared";
import { localWorkspace, type WorkspaceHost } from "../../workspace-host/index.ts";
import { currentBranch, listBranches, repositoryRoot } from "./git.ts";
import { CodeError } from "./errors.ts";
import type { CodePlace } from "./place.ts";
import type { CodeStore } from "./store.ts";
import { expandHome, isInside } from "./workspace.ts";

export type FolderInfo = {
  path: string;
  name: string;
  isGit: boolean;
  repositoryRoot: string | null;
  branch: string | null;
};

export async function inspectFolder(
  input: string,
  options: { workspace?: WorkspaceHost; home?: string; root?: string | null } = {},
): Promise<FolderInfo> {
  const workspace = options.workspace ?? localWorkspace;
  const expanded = expandHome(input.trim(), options.home);
  if (!isAbsolute(expanded)) throw new CodeError("folder_missing", 400);
  let real: string;
  try {
    real = await workspace.files.realpath(resolve(expanded));
  } catch {
    throw new CodeError("folder_missing", 400);
  }
  if (options.root && (real === options.root || !isInside(options.root, real))) {
    throw new CodeError("folder_missing", 400);
  }
  const info = await workspace.files.stat(real).catch(() => null);
  if (!info) throw new CodeError("folder_missing", 400);
  if (info.type !== "directory") throw new CodeError("folder_not_directory", 400);
  const usable =
    workspace.kind === "local"
      ? await access(real, constants.R_OK | constants.W_OK | constants.X_OK).then(
          () => true,
          () => false,
        )
      : await workspace.files.readdir(real).then(
          () => true,
          () => false,
        );
  if (!usable) throw new CodeError("folder_unreadable", 400);
  const root = await repositoryRoot(real, workspace.processes);
  return {
    path: real,
    name: basename(real) || real,
    isGit: root !== null,
    repositoryRoot: root ? await workspace.files.realpath(root) : null,
    branch: root ? await currentBranch(real, workspace.processes) : null,
  };
}

export class FolderService {
  private readonly store: CodeStore;
  private readonly place: CodePlace | null;

  constructor(options: { store: CodeStore; place: CodePlace | null }) {
    this.store = options.store;
    this.place = options.place;
  }

  private requirePlace(): CodePlace {
    if (!this.place) throw new CodeError("local_only", 400);
    return this.place;
  }

  inspect(path: string): Promise<FolderInfo> {
    const place = this.requirePlace();
    return inspectFolder(path, { workspace: place.host, home: place.home, root: place.root });
  }

  async list(): Promise<CodeFolder[]> {
    this.requirePlace();
    const rows = await this.store.folders();
    const folders = await Promise.all(
      rows.map(async (row): Promise<CodeFolder | null> => {
        const info = await this.inspect(row.path).catch(() => null);
        if (!info) return null;
        return { path: info.path, name: info.name, isGit: info.isGit, branch: info.branch, lastUsedAt: row.lastUsedAt };
      }),
    );
    return folders.filter((folder): folder is CodeFolder => folder !== null);
  }

  async add(path: string): Promise<CodeFolder> {
    const place = this.requirePlace();
    if (place.root) await this.createInCloud(place, path);
    const info = await this.inspect(path);
    await this.store.touchFolder(info.path, info.name);
    const [row] = (await this.store.folders()).filter((folder) => folder.path === info.path);
    return {
      path: info.path,
      name: info.name,
      isGit: info.isGit,
      branch: info.branch,
      lastUsedAt: row?.lastUsedAt ?? "",
    };
  }

  private async createInCloud(place: CodePlace, input: string): Promise<void> {
    const root = place.root;
    if (!root) return;
    const target = resolve(expandHome(input.trim(), place.home));
    if (!isAbsolute(target) || target === root || !isInside(root, target) || isInside(place.worktrees, target)) {
      throw new CodeError("folder_missing", 400);
    }
    if (await place.host.files.stat(target).catch(() => null)) return;
    try {
      await place.host.files.mkdir(target, { recursive: true });
    } catch {
      throw new CodeError("folder_missing", 400);
    }
  }

  async projectFolder(projectId: string): Promise<ProjectFolder | null> {
    this.requirePlace();
    const row = await this.store.projectFolder(projectId);
    if (!row) return null;
    const info = await this.inspect(row.folderPath).catch(() => null);
    return {
      path: info?.path ?? row.folderPath,
      name: info?.name ?? (basename(row.folderPath) || row.folderPath),
      isGit: info?.isGit ?? false,
      branch: info?.branch ?? null,
      missing: info === null,
      startsChats: row.startsChats,
    };
  }

  async linkProjectFolder(projectId: string, body: SetProjectFolderBody): Promise<ProjectFolder | null> {
    const info = await this.inspect(body.folderPath);
    await this.store.touchFolder(info.path, info.name);
    await this.store.setProjectFolder(projectId, info.path, body.startsChats);
    return this.projectFolder(projectId);
  }

  async updateProjectFolder(projectId: string, startsChats: boolean): Promise<ProjectFolder | null> {
    this.requirePlace();
    if (!(await this.store.projectFolder(projectId))) throw new CodeError("not_found", 404);
    await this.store.updateProjectFolder(projectId, startsChats);
    return this.projectFolder(projectId);
  }

  async unlinkProjectFolder(projectId: string): Promise<void> {
    this.requirePlace();
    await this.store.removeProjectFolder(projectId);
  }

  async remove(path: string): Promise<void> {
    this.requirePlace();
    await this.store.removeFolder(path);
  }

  async branches(path: string): Promise<{ branches: string[]; current: string | null }> {
    const place = this.requirePlace();
    const info = await this.inspect(path);
    if (!info.isGit) return { branches: [], current: null };
    return { branches: await listBranches(info.path, place.host.processes), current: info.branch };
  }

  async suggest(prefix: string): Promise<FolderSuggestion[]> {
    const place = this.requirePlace();
    const raw = prefix.trim() || (place.root ? `${place.root}/` : "~/");
    const expanded = expandHome(raw, place.home);
    if (!isAbsolute(expanded)) return [];
    const endsWithSlash = raw.endsWith("/");
    const parent = endsWithSlash ? expanded : dirname(expanded);
    if (place.root && parent !== place.root && !isInside(place.root, parent)) return [];
    const start = endsWithSlash ? "" : basename(expanded).toLowerCase();
    const entries = await place.host.files.readdir(parent).catch(() => []);
    return entries
      .filter((entry) => entry.type === "directory")
      .filter((entry) => (start.startsWith(".") ? true : !entry.name.startsWith(".")))
      .filter((entry) => entry.name.toLowerCase().startsWith(start))
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, 20)
      .map((entry) => ({ name: entry.name, path: join(parent, entry.name) }));
  }
}
