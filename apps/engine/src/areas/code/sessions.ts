import { mkdir } from "node:fs/promises";
import { basename, join } from "node:path";
import {
  isAuto,
  pickEngine,
  type AttachFolderBody,
  type CodeEngine,
  type CodeSession,
  type CodeSessionStatus,
  type CreateCodeSessionBody,
  type ModelSelection,
  type PermissionMode,
  type PullRequestChecks,
  type RelocateFolderBody,
  type SteerBody,
  type CompanyPolicies,
} from "@polen/shared";
import { ChatError, headline } from "../../chat/chat-service.ts";
import { nowIso } from "../../ids.ts";
import type { AreaContext } from "../context.ts";
import type { AgentConsole } from "./agent-console.ts";
import { CodeError } from "./errors.ts";
import { inspectFolder, type FolderInfo } from "./folders.ts";
import type { CodePlace, DesktopPlaces } from "./place.ts";
import { isInside } from "./workspace.ts";
import { addWorktree, branchSlug, commitOf, isValidBranchName, listBranches, runGit } from "./git.ts";
import type { CodeSessionRow } from "./schema.ts";
import type { CodeStore } from "./store.ts";
import { worktreePending } from "./worktree.ts";

function autoEngine(wanted: CodeEngine | null): CodeEngine | null {
  return wanted === null || wanted === "moss_agent" ? "moss_agent" : null;
}

export function companyAllowsCode(
  rules: CompanyPolicies["code"] | null,
  runsOn: CodePlace["runsOn"] | null,
  engine: CodeEngine | null,
): boolean {
  if (!rules) return true;
  if ((runsOn === "this_computer" || runsOn === "desktop") && !rules.where.computer) return false;
  if (runsOn === "cloud" && !rules.where.cloud) return false;
  return engine === null || rules.agents.includes(engine === "moss_agent" ? "moss" : engine);
}

export class CodeSessionService {
  private readonly context: AreaContext;
  private readonly store: CodeStore;
  private readonly console: AgentConsole;
  private readonly supportedEngines: () => Set<CodeEngine>;
  private readonly onRemoved: (id: string) => void;
  private readonly pullRequestChecks: (row: CodeSessionRow) => Promise<PullRequestChecks | null>;
  private readonly watching = new Map<string, () => void>();
  private readonly preparing = new Map<string, Promise<CodeSessionRow | null>>();
  private readonly place: CodePlace | null;
  private readonly desktop: DesktopPlaces | null;
  private readonly companyCode: () => Promise<CompanyPolicies["code"] | null>;
  private readonly removeScratch: (row: CodeSessionRow) => Promise<void>;

  constructor(options: {
    context: AreaContext;
    place: CodePlace | null;
    desktop?: DesktopPlaces | null;
    store: CodeStore;
    console: AgentConsole;
    supportedEngines: () => Set<CodeEngine>;
    onRemoved?: (id: string) => void;
    pullRequestChecks?: (row: CodeSessionRow) => Promise<PullRequestChecks | null>;
    companyCode?: () => Promise<CompanyPolicies["code"] | null>;
    removeScratch?: (row: CodeSessionRow) => Promise<void>;
  }) {
    this.context = options.context;
    this.place = options.place;
    this.desktop = options.desktop ?? null;
    this.store = options.store;
    this.console = options.console;
    this.supportedEngines = options.supportedEngines;
    this.onRemoved = options.onRemoved ?? (() => undefined);
    this.pullRequestChecks = options.pullRequestChecks ?? (async () => null);
    this.companyCode = options.companyCode ?? (async () => null);
    this.removeScratch = options.removeScratch ?? (async () => undefined);
  }

  placeFor(row: Pick<CodeSessionRow, "deviceId" | "folderPath" | "conversationId">): CodePlace | null {
    if (!row.deviceId) return this.place;
    return this.desktop?.place(row.deviceId, row.folderPath, row.conversationId) ?? null;
  }

  private placeForNew(body: {
    runsOn: CodeSession["runsOn"];
    deviceId?: string | undefined;
    folderPath: string;
  }): CodePlace {
    if (body.runsOn !== "desktop") {
      if (!this.place) throw new CodeError("local_only", 400);
      return this.place;
    }
    const place = body.deviceId ? this.desktop?.place(body.deviceId, body.folderPath) : null;
    if (!place) throw new CodeError("mac_unavailable", 400);
    return place;
  }

  async codeAllowedHere(): Promise<boolean> {
    return this.place !== null && (await this.companyAllowsNow(this.place.runsOn, null));
  }

  private async companyAllowsNow(runsOn: CodePlace["runsOn"] | null, engine: CodeEngine | null): Promise<boolean> {
    let rules: CompanyPolicies["code"] | null;
    try {
      rules = await this.companyCode();
    } catch {
      rules = null;
    }
    return companyAllowsCode(rules, runsOn, engine);
  }

  private async companyAllows(runsOn: CodePlace["runsOn"] | null, engine: CodeEngine | null): Promise<void> {
    if (!(await this.companyAllowsNow(runsOn, engine))) throw new CodeError("company_blocked", 403);
  }

  async turnRefusal(conversationId: string, model: ModelSelection): Promise<"company_blocked" | null> {
    const row = await this.row(conversationId);
    if (!row) return null;
    const engine = await this.engineFor(model, row.engine);
    return (await this.companyAllowsNow(row.runsOn, engine)) ? null : "company_blocked";
  }

  async row(id: string): Promise<CodeSessionRow | null> {
    const conversation = await this.context.repository.getConversation(id);
    if (!conversation || conversation.kind !== "code") return null;
    return this.store.get(id);
  }

  async requireRow(id: string): Promise<CodeSessionRow> {
    const row = await this.row(id);
    if (!row) throw new CodeError("not_found", 404);
    return row;
  }

  async engineOf(conversationId: string): Promise<CodeEngine | null> {
    const conversation = await this.context.repository.getConversation(conversationId);
    if (!conversation?.model) return null;
    if (isAuto(conversation.model)) return "moss_agent";
    const connection = await this.context.connections.get(conversation.model.connectionId);
    if (!connection) return null;
    const row = await this.store.get(conversationId);
    if (row?.scratch) return "moss_agent";
    return pickEngine(connection, row?.engine ?? null) ?? pickEngine(connection);
  }

  async create(body: CreateCodeSessionBody): Promise<CodeSession> {
    const place = this.placeForNew(body);
    if (place.runsOn === "this_computer" && body.runsOn === "cloud") throw new CodeError("cloud_unavailable", 400);
    if (!body.text.trim() && body.attachmentIds.length === 0) throw new CodeError("empty", 400);
    const option = await this.context.connections.findModel(body.model.connectionId, body.model.modelId);
    const connection = await this.context.connections.get(body.model.connectionId);
    if (!option || !connection) throw new CodeError("no_connection", 400);
    const engine = pickEngine(connection, body.engine ?? null);
    if (!engine || !this.supportedEngines().has(engine)) throw new CodeError("engine_unsupported", 400);
    await this.companyAllows(place.runsOn, engine);

    const folder = await inspectFolder(body.folderPath, { workspace: place.host, home: place.home, root: place.root });
    const conversation = await this.context.repository.createConversation({
      kind: "code",
      projectId: body.projectId ?? null,
      model: body.model,
      effort: body.effort ?? null,
    });
    const now = nowIso();
    let row: CodeSessionRow = {
      conversationId: conversation.id,
      folderPath: folder.path,
      workPath: folder.path,
      isGit: false,
      worktree: false,
      baseBranch: null,
      baseCommit: null,
      branch: null,
      runsOn: place.runsOn,
      permissionMode: body.permissionMode,
      planFirst: body.planFirst,
      prNumber: null,
      prUrl: null,
      prDraft: null,
      turnStartedAt: null,
      turnFinishedAt: null,
      engine,
      scratch: false,
      deviceId: place.runsOn === "desktop" ? (body.deviceId ?? null) : null,
      createdAt: now,
      updatedAt: now,
    };

    try {
      if (folder.isGit && folder.repositoryRoot) {
        row = await this.prepareFolder(
          row,
          folder.repositoryRoot,
          { baseBranch: body.baseBranch, title: body.text },
          place,
        );
      }
    } catch (error) {
      await this.context.repository.deleteConversation(conversation.id);
      throw error;
    }

    await this.store.insert(row);
    await this.store.touchFolder(folder.path, folder.name);
    const title = headline(body.text);
    if (title) await this.context.repository.updateConversation(conversation.id, { title });
    try {
      await this.context.chat.send(conversation.id, {
        text: body.text,
        attachmentIds: body.attachmentIds,
        model: body.model,
        effort: body.effort,
        tools: { webSearch: false, research: false },
      });
    } catch (error) {
      if (error instanceof ChatError && error.code === "company_blocked") throw new CodeError("company_blocked", 403);
      if (error instanceof ChatError) throw new CodeError(error.code === "busy" ? "busy" : "no_connection", 400);
      throw error;
    }
    return this.describe(row);
  }

  private async prepareFolder(
    row: CodeSessionRow,
    repository: string,
    body: { baseBranch?: string; title: string },
    place: CodePlace,
  ): Promise<CodeSessionRow> {
    const host = place.host.processes;
    const headBranch =
      (await runGit(repository, ["symbolic-ref", "--quiet", "--short", "HEAD"], { host })).stdout.trim() || null;
    if (body.baseBranch && body.baseBranch !== headBranch) {
      return this.prepareWorktree(row, repository, body, place);
    }
    return { ...row, folderPath: repository, workPath: repository, isGit: true, baseBranch: headBranch };
  }

  async prepareChange(id: string): Promise<CodeSessionRow | null> {
    const row = await this.row(id);
    const place = row ? this.placeFor(row) : null;
    if (!row || !place || !worktreePending(row)) return row;
    const running = this.preparing.get(id);
    if (running) return running;
    const job = this.moveToWorktree(row, place).finally(() => this.preparing.delete(id));
    this.preparing.set(id, job);
    return job;
  }

  private async moveToWorktree(row: CodeSessionRow, place: CodePlace): Promise<CodeSessionRow> {
    const conversation = await this.context.repository.getConversation(row.conversationId);
    const title = conversation?.title?.trim() || `session ${row.conversationId.slice(-6)}`;
    const moved = await this.prepareWorktree(row, row.folderPath, { title }, place);
    if (!moved.worktree) return row;
    const { folderPath, workPath, isGit, worktree, baseBranch, baseCommit, branch } = moved;
    await this.store.update(row.conversationId, {
      folderPath,
      workPath,
      isGit,
      worktree,
      baseBranch,
      baseCommit,
      branch,
    });
    return moved;
  }

  private async prepareWorktree(
    row: CodeSessionRow,
    repository: string,
    body: { baseBranch?: string; title: string },
    place: CodePlace,
  ): Promise<CodeSessionRow> {
    const host = place.host.processes;
    const branches = await listBranches(repository, host);
    const headBranch =
      (await runGit(repository, ["symbolic-ref", "--quiet", "--short", "HEAD"], { host })).stdout.trim() || null;
    const base = body.baseBranch ?? headBranch;
    if (body.baseBranch && !branches.includes(body.baseBranch)) throw new CodeError("branch_missing", 400);
    const baseCommit = await commitOf(repository, base ?? "HEAD", host);
    if (!baseCommit) {
      return { ...row, workPath: repository, isGit: true, baseBranch: base, baseCommit: null };
    }
    const slug = branchSlug(headline(body.title));
    let branch = `moss/${slug}`;
    for (let attempt = 2; branches.includes(branch) && attempt < 100; attempt += 1) branch = `moss/${slug}-${attempt}`;
    if (!(await isValidBranchName(repository, branch, host))) {
      branch = `moss/session-${row.conversationId.slice(-6)}`;
    }
    const path = await this.addWorktree(place, { repository, branch, base: baseCommit, id: row.conversationId });
    if (!path) throw new CodeError("worktree_failed", 400);
    return {
      ...row,
      folderPath: repository,
      workPath: path,
      isGit: true,
      worktree: true,
      baseBranch: base,
      baseCommit,
      branch,
    };
  }

  private async addWorktree(
    place: CodePlace,
    input: { repository: string; branch: string; base: string; id: string },
  ): Promise<string | null> {
    if (place.macWorktrees) return place.macWorktrees.add(input);
    if (place.host.kind === "local") await mkdir(place.worktrees, { recursive: true, mode: 0o700 });
    else await place.host.files.mkdir(place.worktrees, { recursive: true });
    const path = join(place.worktrees, input.id);
    const added = await addWorktree({ ...input, path, host: place.host.processes });
    return added ? path : null;
  }

  async attach(conversationId: string, body: AttachFolderBody): Promise<CodeSession> {
    const place = this.placeForNew(body);
    const conversation = await this.context.repository.getConversation(conversationId);
    if (!conversation) throw new CodeError("not_found", 404);
    if (conversation.kind === "code" || (await this.store.get(conversationId))) {
      throw new CodeError("already_attached", 409);
    }
    if (this.context.runner.isRunning(conversationId)) throw new CodeError("busy", 409);
    await this.companyAllows(place.runsOn, null);
    const folder = await inspectFolder(body.folderPath, { workspace: place.host, home: place.home, root: place.root });
    const now = nowIso();
    let row: CodeSessionRow = {
      conversationId,
      folderPath: folder.path,
      workPath: folder.path,
      isGit: false,
      worktree: false,
      baseBranch: null,
      baseCommit: null,
      branch: null,
      runsOn: place.runsOn,
      permissionMode: body.permissionMode,
      planFirst: body.planFirst,
      prNumber: null,
      prUrl: null,
      prDraft: null,
      turnStartedAt: null,
      turnFinishedAt: null,
      engine: null,
      scratch: false,
      deviceId: place.runsOn === "desktop" ? (body.deviceId ?? null) : null,
      createdAt: now,
      updatedAt: now,
    };
    if (folder.isGit && folder.repositoryRoot) {
      const title = conversation.title?.trim() || `session ${conversationId.slice(-6)}`;
      row = await this.prepareFolder(row, folder.repositoryRoot, { baseBranch: body.baseBranch, title }, place);
    }
    await this.store.insert(row);
    await this.store.touchFolder(folder.path, folder.name);
    await this.context.repository.updateConversation(conversationId, { kind: "code" });
    return this.describe(row);
  }

  async detach(id: string): Promise<void> {
    const row = await this.requireRow(id);
    if (this.context.runner.isRunning(id)) throw new CodeError("busy", 409);
    const place = this.placeFor(row);
    if (row.worktree && row.deviceId && !place) throw new CodeError("mac_unavailable", 409);
    if (row.worktree && place) {
      if (await this.folderMissing(row)) {
        if (place.macWorktrees) await this.removeWorktree(row, place);
        else await runGit(row.folderPath, ["worktree", "prune"], { host: place.host.processes }).catch(() => null);
      } else {
        const status = await runGit(row.workPath, ["status", "--porcelain"], {
          host: place.host.within(row.workPath).processes,
        });
        if (status.code !== 0 || status.stdout.trim()) throw new CodeError("worktree_dirty", 409);
        await this.removeWorktree(row, place);
      }
    }
    this.watching.get(id)?.();
    await this.store.remove(id);
    this.console.forget(id);
    this.onRemoved(id);
    await this.context.repository.updateConversation(id, { kind: "chat" });
  }

  async relocate(id: string, body: RelocateFolderBody): Promise<CodeSession> {
    const row = await this.requireRow(id);
    const place = row.deviceId ? this.desktop?.place(row.deviceId, body.folderPath) : this.place;
    if (!place) throw new CodeError(row.deviceId ? "mac_unavailable" : "local_only", 400);
    if (row.deviceId && row.worktree) throw new CodeError("folder_mismatch", 400);
    if (this.context.runner.isRunning(id)) throw new CodeError("busy", 409);
    if (!(await this.folderMissing(row))) throw new CodeError("folder_present", 409);
    const folder = await inspectFolder(body.folderPath, { workspace: place.host, home: place.home, root: place.root });
    const patch = row.worktree ? await this.relinkWorktree(row, folder, place) : this.movedFolder(row, folder);
    await this.store.update(id, patch);
    await this.store.touchFolder(folder.path, folder.name);
    this.console.forget(id);
    return this.describe({ ...row, ...patch });
  }

  private movedFolder(row: CodeSessionRow, folder: FolderInfo): Pick<CodeSessionRow, "folderPath" | "workPath"> {
    if (row.isGit !== folder.isGit) throw new CodeError("folder_mismatch", 400);
    if (row.isGit && folder.repositoryRoot) return { folderPath: folder.path, workPath: folder.repositoryRoot };
    return { folderPath: folder.path, workPath: folder.path };
  }

  private async relinkWorktree(
    row: CodeSessionRow,
    folder: FolderInfo,
    place: CodePlace,
  ): Promise<Pick<CodeSessionRow, "folderPath" | "workPath">> {
    const repository = folder.repositoryRoot;
    if (!repository || !row.baseCommit || !row.branch) throw new CodeError("folder_mismatch", 400);
    const host = place.host.processes;
    if (!(await commitOf(repository, row.baseCommit, host))) throw new CodeError("folder_mismatch", 400);
    const kept = await place.host.files.stat(row.workPath).catch(() => null);
    if (kept?.type === "directory") {
      await runGit(repository, ["worktree", "repair", "--", row.workPath], { host });
    } else {
      await runGit(repository, ["worktree", "prune"], { host });
      if (place.host.kind === "local") await mkdir(place.worktrees, { recursive: true, mode: 0o700 });
      else await place.host.files.mkdir(place.worktrees, { recursive: true });
      const branches = await listBranches(repository, host);
      const added = branches.includes(row.branch)
        ? (await runGit(repository, ["worktree", "add", "--", row.workPath, row.branch], { host, timeoutMs: 120_000 }))
            .code === 0
        : await addWorktree({ repository, path: row.workPath, branch: row.branch, base: row.baseCommit, host });
      if (!added) throw new CodeError("worktree_failed", 400);
    }
    const linked = await runGit(row.workPath, ["rev-parse", "--is-inside-work-tree"], {
      host: place.host.within(row.workPath).processes,
    });
    if (linked.code !== 0 || linked.stdout.trim() !== "true") throw new CodeError("worktree_failed", 400);
    return { folderPath: repository, workPath: row.workPath };
  }

  async list(limit: number): Promise<CodeSession[]> {
    const rows = await this.store.list(limit);
    const sessions = await Promise.all(
      rows.map(async (row) => {
        const conversation = await this.context.repository.getConversation(row.conversationId);
        return conversation ? this.describe(row) : null;
      }),
    );
    return sessions.filter((session): session is CodeSession => session !== null);
  }

  async get(id: string): Promise<CodeSession> {
    return this.describe(await this.requireRow(id));
  }

  async update(id: string, patch: { permissionMode?: PermissionMode; engine?: CodeEngine }): Promise<CodeSession> {
    await this.requireRow(id);
    if (patch.permissionMode) await this.store.update(id, { permissionMode: patch.permissionMode });
    if (patch.engine) await this.store.update(id, { engine: await this.allowedEngine(id, null, patch.engine) });
    return this.get(id);
  }

  private async engineFor(model: ModelSelection, preferred: CodeEngine | null): Promise<CodeEngine | null> {
    if (isAuto(model)) return "moss_agent";
    const connection = await this.context.connections.get(model.connectionId);
    return connection ? (pickEngine(connection, preferred) ?? pickEngine(connection)) : null;
  }

  private async connectionEngine(
    selection: ModelSelection | null,
    wanted: CodeEngine | null,
  ): Promise<CodeEngine | null> {
    const connection = selection ? await this.context.connections.get(selection.connectionId) : null;
    return connection ? pickEngine(connection, wanted) : null;
  }

  private async allowedEngine(
    id: string,
    model: ModelSelection | null,
    wanted: CodeEngine | null,
  ): Promise<CodeEngine> {
    const selection = model ?? (await this.context.repository.getConversation(id))?.model ?? null;
    const engine = selection && isAuto(selection) ? autoEngine(wanted) : await this.connectionEngine(selection, wanted);
    if (!engine || !this.supportedEngines().has(engine)) throw new CodeError("engine_unsupported", 400);
    await this.companyAllows(null, engine);
    return engine;
  }

  async steer(id: string, body: SteerBody): Promise<void> {
    const row = await this.requireRow(id);
    if (!body.text.trim() && body.attachmentIds.length === 0) throw new CodeError("empty", 400);
    if (await this.folderMissing(row)) throw new CodeError("folder_missing", 409);
    const engine = body.model ? await this.allowedEngine(id, body.model, body.engine ?? null) : await this.engineOf(id);
    await this.companyAllows(row.runsOn, engine);
    if (body.model) await this.store.update(id, { engine });
    if (this.context.runner.isRunning(id)) {
      this.context.runner.stop(id);
      const deadline = Date.now() + 15_000;
      while (this.context.runner.isRunning(id) && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      if (this.context.runner.isRunning(id)) throw new CodeError("busy", 409);
    }
    try {
      await this.context.chat.send(id, {
        text: body.text,
        attachmentIds: body.attachmentIds,
        model: body.model,
        effort: body.effort,
        tools: { webSearch: false, research: false },
      });
    } catch (error) {
      if (error instanceof ChatError) {
        if (error.code === "company_blocked") throw new CodeError("company_blocked", 403);
        if (error.code === "busy") throw new CodeError("busy", 409);
        if (error.code === "empty") throw new CodeError("empty", 400);
        throw new CodeError("no_connection", 400);
      }
      throw error;
    }
  }

  async remove(id: string): Promise<void> {
    const row = await this.requireRow(id);
    this.context.runner.stop(id);
    const place = this.placeFor(row);
    if (row.worktree && place) await this.removeWorktree(row, place);
    await this.removeScratch(row);
    await this.context.repository.deleteConversation(id);
    await this.store.remove(id);
    this.console.forget(id);
    this.onRemoved(id);
  }

  private async removeWorktree(row: CodeSessionRow, place: CodePlace): Promise<void> {
    if (place.macWorktrees) {
      await place.macWorktrees.remove({ repository: row.folderPath, path: row.workPath });
      return;
    }
    const host = place.host.processes;
    const removed = await runGit(row.folderPath, ["worktree", "remove", "--force", "--", row.workPath], { host });
    if (removed.code !== 0 && isInside(place.worktrees, row.workPath) && row.workPath !== place.worktrees) {
      await place.host.files.rm(row.workPath, { recursive: true, force: true });
    }
    await runGit(row.folderPath, ["worktree", "prune"], { host });
  }

  async turnStarted(id: string): Promise<void> {
    await this.store.update(id, { turnStartedAt: nowIso(), turnFinishedAt: null });
    this.watching.get(id)?.();
    const unsubscribe = this.context.hub.subscribe(id, (event) => {
      if (event.type !== "done") return;
      this.watching.get(id)?.();
      void this.store.update(id, { turnFinishedAt: nowIso() });
    });
    this.watching.set(id, () => {
      unsubscribe();
      this.watching.delete(id);
    });
  }

  close(): void {
    for (const stop of [...this.watching.values()]) stop();
  }

  async status(id: string): Promise<CodeSessionStatus> {
    if (this.context.runner.isRunning(id)) {
      const pending = await this.context.approvals.listPending();
      return pending.some((approval) => approval.conversationId === id) ? "needs_you" : "running";
    }
    const messages = await this.context.repository.listMessages(id);
    const last = [...messages].reverse().find((message) => message.role === "assistant");
    if (!last) return "idle";
    if (last.status === "error") return "error";
    if (last.status === "stopped") return "stopped";
    return "done";
  }

  private async folderMissing(row: CodeSessionRow): Promise<boolean> {
    const place = this.placeFor(row);
    if (!place) return false;
    const paths = row.worktree ? [row.workPath, row.folderPath] : [row.workPath];
    const found = await Promise.all(
      paths.map((path) =>
        (place.macWorktrees ? place.host.within(path) : place.host).files.stat(path).catch(() => null),
      ),
    );
    return found.some((info) => info?.type !== "directory");
  }

  async describe(row: CodeSessionRow): Promise<CodeSession> {
    const conversation = await this.context.repository.getConversation(row.conversationId);
    const model = conversation?.model ?? null;
    const option = model ? await this.context.connections.findModel(model.connectionId, model.modelId) : null;
    return {
      id: row.conversationId,
      title: conversation?.title ?? "",
      folderPath: row.folderPath,
      folderName: basename(row.folderPath) || row.folderPath,
      workPath: row.workPath,
      folderMissing: await this.folderMissing(row),
      isGit: row.isGit,
      scratch: row.scratch,
      baseBranch: row.baseBranch,
      baseCommit: row.baseCommit,
      branch: row.branch,
      runsOn: row.runsOn,
      device: row.deviceId ? { id: row.deviceId, name: this.desktop?.name(row.deviceId) ?? null } : null,
      permissionMode: row.permissionMode,
      planFirst: row.planFirst,
      engine: model ? await this.engineFor(model, row.engine) : null,
      model,
      modelLabel: option?.label ?? null,
      status: await this.status(row.conversationId),
      pullRequest:
        row.prNumber !== null && row.prUrl
          ? {
              number: row.prNumber,
              url: row.prUrl,
              draft: Boolean(row.prDraft),
              checks: await this.pullRequestChecks(row).catch(() => null),
            }
          : null,
      turnStartedAt: row.turnStartedAt,
      turnFinishedAt: row.turnFinishedAt,
      createdAt: row.createdAt,
      updatedAt: conversation && conversation.updatedAt > row.updatedAt ? conversation.updatedAt : row.updatedAt,
    };
  }
}
