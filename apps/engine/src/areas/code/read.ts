import { translate } from "@polen/shared/i18n";
import type { ApprovalService } from "../../approvals/service.ts";
import { localWorkspace, type WorkspaceHost } from "../../workspace-host/index.ts";
import { commitOf, currentBranch, repositoryRoot, runGit } from "./git.ts";
import type { GitHubAccount } from "./github/account.ts";
import { githubRepository, parseGitHubRepository } from "./github/api.ts";
import type { ReadTickets } from "./github/tickets.ts";
import type { CodeSessionRow } from "./schema.ts";
import { OutsideWorkspaceError, isInside, relativeInside } from "./workspace.ts";

export type GitReadError =
  | "denied"
  | "github_signed_out"
  | "read_unavailable"
  | "remote_not_github"
  | "no_remote"
  | "not_git"
  | "outside_workspace"
  | "destination_exists"
  | "invalid_repository"
  | "remote_changed"
  | "clone_failed"
  | "fetch_failed"
  | "detached_head"
  | "off_branch"
  | "base_branch"
  | "no_default_branch";

export type GitCloneRequest = {
  repository: string;
  directory?: string;
  branch?: string;
  depth?: number;
};

export type GitFetchRequest = {
  directory?: string;
  remote?: string;
  ref?: string;
  prune?: boolean;
  tags?: boolean;
  depth?: number;
};

export type GitPublishTargetRequest = {
  directory: string;
  branch?: string;
};

export type GitPublishTargetResult =
  { ok: true; session: CodeSessionRow } | { ok: false; error: GitReadError; detail?: string };

export type GitCloneResult =
  | { ok: true; repository: string; directory: string; branch: string | null }
  | { ok: false; error: GitReadError; detail?: string };

export type GitFetchResult =
  | { ok: true; repository: string | null; directory: string; remote: string }
  | { ok: false; error: GitReadError; detail?: string };

export type CloudGitRead = {
  account: GitHubAccount;
  tickets: ReadTickets;
  proxyOrigin: string;
  ready: () => boolean;
};

export type GitReaderOptions = {
  approvals: ApprovalService;
  workspace?: WorkspaceHost;
  hostFor?: (session: CodeSessionRow) => WorkspaceHost;
  cloud?: CloudGitRead;
};

const safeGitFlags = [
  "-c",
  "core.hooksPath=/dev/null",
  "-c",
  "protocol.file.allow=never",
  "-c",
  "protocol.ext.allow=never",
  "-c",
  "submodule.recurse=false",
  "-c",
  "core.fsmonitor=false",
];

const cloudTransportFlags = [
  "-c",
  "credential.helper=",
  "-c",
  "http.followRedirects=false",
  "-c",
  "http.proxy=",
  "-c",
  "protocol.allow=never",
  "-c",
  "protocol.http.allow=always",
];

const protectedBranches = new Set(["main", "master"]);

function redactTicket(text: string, ticket: string | null, proxyOrigin: string | null): string {
  let output = text;
  if (ticket) output = output.split(ticket).join("[redacted]");
  if (proxyOrigin) output = output.split(proxyOrigin).join("https://github.com");
  return output;
}

function cloneDetail(repository: string, directory: string, branch?: string): string {
  const parts = [`Clone ${repository} into ${directory}`];
  if (branch) parts.push(`branch ${branch}`);
  return parts.join(" · ");
}

function fetchDetail(target: string, directory: string, remote: string, ref?: string): string {
  const location = directory === "." ? remote : `${directory} (${remote})`;
  const parts = [`Fetch ${target} in ${location}`];
  if (ref) parts.push(ref);
  return parts.join(" · ");
}

export class GitReader {
  private readonly approvals: ApprovalService;
  private readonly workspace: WorkspaceHost;
  private readonly hostFor: (session: CodeSessionRow) => WorkspaceHost;
  private readonly cloud: CloudGitRead | null;

  constructor(options: GitReaderOptions) {
    this.approvals = options.approvals;
    this.workspace = options.workspace ?? localWorkspace;
    this.hostFor = options.hostFor ?? (() => this.workspace);
    this.cloud = options.cloud ?? null;
  }

  async clone(session: CodeSessionRow, request: GitCloneRequest, signal: AbortSignal): Promise<GitCloneResult> {
    const repository = parseGitHubRepository(request.repository);
    if (!repository) return { ok: false, error: "invalid_repository" };
    const defaultDirectory = repository.split("/")[1] ?? "";
    const requestedDirectory = request.directory?.trim() || defaultDirectory;
    const host = this.hostFor(session).within(session.workPath);
    const resolved = await this.resolveCloneTarget(session.workPath, requestedDirectory, host);
    if (!resolved.ok) return resolved;

    const cloud = session.deviceId ? null : this.cloud;
    if (cloud) {
      if (!cloud.ready()) return { ok: false, error: "read_unavailable" };
      if (!(await cloud.account.token())) return { ok: false, error: "github_signed_out" };
    }

    const decision = await this.approvals.request(
      {
        conversationId: session.conversationId,
        messageId: null,
        kind: "network",
        title: translate("en", "code.approval.gitClone", { repository }),
        message: { key: "code.approval.gitClone", params: { repository } },
        detail: cloneDetail(repository, resolved.relative, request.branch),
        source: "code.git_clone",
        scopeKey: `github_read:${repository.toLowerCase()}`,
        label: repository,
      },
      signal,
    );
    if (decision === "deny") return { ok: false, error: "denied" };

    const rechecked = await this.resolveCloneTarget(session.workPath, requestedDirectory, host);
    if (!rechecked.ok) return rechecked;
    if (cloud) {
      if (!cloud.ready()) return { ok: false, error: "read_unavailable" };
      if (!(await cloud.account.token())) return { ok: false, error: "github_signed_out" };
    }

    const remoteUrl = `https://github.com/${repository}.git`;
    const ticket = cloud ? cloud.tickets.mint({ conversationId: session.conversationId, repository }) : null;
    const args = [...safeGitFlags];
    if (cloud && ticket) {
      args.push(
        ...cloudTransportFlags,
        "-c",
        `url.${cloud.proxyOrigin}/r/${ticket}/${repository}.git.insteadOf=${remoteUrl}`,
      );
    }
    args.push("clone", "--no-recurse-submodules");
    if (request.branch) args.push("--branch", request.branch);
    if (request.depth !== undefined) args.push("--depth", String(request.depth));
    args.push("--", remoteUrl, rechecked.relative);

    try {
      const result = await runGit(session.workPath, args, { timeoutMs: 600_000, host: host.processes });
      if (result.code !== 0) {
        const raw = (result.stderr || result.stdout).trim();
        const detail = redactTicket(raw, ticket, cloud?.proxyOrigin ?? null).slice(0, 400);
        return detail ? { ok: false, error: "clone_failed", detail } : { ok: false, error: "clone_failed" };
      }
    } finally {
      if (cloud && ticket) cloud.tickets.burn(ticket);
    }

    const branch = await currentBranch(rechecked.absolute, host.processes).catch(() => null);
    return { ok: true, repository, directory: rechecked.relative, branch };
  }

  async fetch(session: CodeSessionRow, request: GitFetchRequest, signal: AbortSignal): Promise<GitFetchResult> {
    const remote = request.remote?.trim() || "origin";
    const host = this.hostFor(session).within(session.workPath);
    const resolved = await this.resolveRepositoryDirectory(session.workPath, request.directory ?? ".", host);
    if (!resolved.ok) return resolved;

    const remoteUrls = await this.remoteUrlsOf(resolved.repoRoot, remote, host);
    const remoteUrl = remoteUrls[0] ?? null;
    if (!remoteUrl) return { ok: false, error: "no_remote" };
    const repositories = remoteUrls.map((url) => githubRepository(url));
    const repository =
      repositories[0] && repositories.every((repo) => repo?.toLowerCase() === repositories[0]?.toLowerCase())
        ? repositories[0]
        : null;

    const cloud = session.deviceId ? null : this.cloud;
    if (cloud) {
      if (!repository) return { ok: false, error: "remote_not_github" };
      if (!cloud.ready()) return { ok: false, error: "read_unavailable" };
      if (!(await cloud.account.token())) return { ok: false, error: "github_signed_out" };
    }

    const target = repository ?? remoteUrl;
    const scopeKey = repository ? `github_read:${repository.toLowerCase()}` : `git_read:${remoteUrl}`;
    const decision = await this.approvals.request(
      {
        conversationId: session.conversationId,
        messageId: null,
        kind: "network",
        title: translate("en", "code.approval.gitFetch", { repository: target }),
        message: { key: "code.approval.gitFetch", params: { repository: target } },
        detail: fetchDetail(target, resolved.relative, remote, request.ref),
        source: "code.git_fetch",
        scopeKey,
        label: target,
      },
      signal,
    );
    if (decision === "deny") return { ok: false, error: "denied" };

    const rechecked = await this.resolveRepositoryDirectory(session.workPath, request.directory ?? ".", host);
    if (!rechecked.ok) return rechecked;
    const currentRemoteUrls = await this.remoteUrlsOf(rechecked.repoRoot, remote, host);
    if (currentRemoteUrls.length === 0) return { ok: false, error: "no_remote" };
    if (cloud) {
      const stillSame =
        repository !== null &&
        currentRemoteUrls.every((url) => githubRepository(url)?.toLowerCase() === repository.toLowerCase());
      if (!stillSame) return { ok: false, error: "remote_changed" };
      if (!cloud.ready()) return { ok: false, error: "read_unavailable" };
      if (!(await cloud.account.token())) return { ok: false, error: "github_signed_out" };
    } else if (
      currentRemoteUrls.length !== remoteUrls.length ||
      currentRemoteUrls.some((url, index) => url !== remoteUrls[index])
    ) {
      return { ok: false, error: "remote_changed" };
    }

    const ticket =
      cloud && repository ? cloud.tickets.mint({ conversationId: session.conversationId, repository }) : null;
    const fetchUrl = cloud && ticket && repository ? `${cloud.proxyOrigin}/r/${ticket}/${repository}.git` : remoteUrl;
    const args = [...safeGitFlags];
    if (cloud && ticket && repository) {
      args.push(...cloudTransportFlags, "-c", `url.${fetchUrl}.insteadOf=${fetchUrl}`);
    }
    const refmap = `+refs/heads/*:refs/remotes/${remote}/*`;
    args.push("fetch", "--no-recurse-submodules");
    if (request.ref) args.push(`--refmap=${refmap}`);
    if (request.prune) args.push("--prune");
    if (request.tags) args.push("--tags");
    if (request.depth !== undefined) args.push("--depth", String(request.depth));
    args.push("--", fetchUrl, request.ref ?? refmap);

    try {
      const result = await runGit(rechecked.repoRoot, args, { timeoutMs: 600_000, host: host.processes });
      if (result.code !== 0) {
        const raw = (result.stderr || result.stdout).trim();
        const detail = redactTicket(raw, ticket, cloud?.proxyOrigin ?? null).slice(0, 400);
        return detail ? { ok: false, error: "fetch_failed", detail } : { ok: false, error: "fetch_failed" };
      }
    } finally {
      if (cloud && ticket) cloud.tickets.burn(ticket);
    }

    return { ok: true, repository, directory: rechecked.relative, remote };
  }

  async publishTarget(session: CodeSessionRow, request: GitPublishTargetRequest): Promise<GitPublishTargetResult> {
    const host = this.hostFor(session).within(session.workPath);
    const resolved = await this.resolveRepositoryDirectory(session.workPath, request.directory, host);
    if (!resolved.ok) return resolved;
    const { repoRoot } = resolved;

    const checkedOut = await currentBranch(repoRoot, host.processes).catch(() => null);
    if (!checkedOut) return { ok: false, error: "detached_head" };
    if (request.branch && request.branch !== checkedOut) {
      return { ok: false, error: "off_branch", detail: `The repository is on ${checkedOut}, not ${request.branch}.` };
    }

    const defaultBranch = await this.defaultBranchOf(repoRoot, host);
    if (!defaultBranch) return { ok: false, error: "no_default_branch" };
    if (checkedOut === defaultBranch || protectedBranches.has(checkedOut)) {
      return { ok: false, error: "base_branch" };
    }
    const baseCommit = await commitOf(repoRoot, `refs/remotes/origin/${defaultBranch}`, host.processes);
    if (!baseCommit) return { ok: false, error: "no_default_branch" };

    return {
      ok: true,
      session: {
        ...session,
        folderPath: repoRoot,
        workPath: repoRoot,
        isGit: true,
        worktree: false,
        scratch: false,
        baseBranch: defaultBranch,
        baseCommit,
        branch: checkedOut,
        prNumber: null,
        prUrl: null,
        prDraft: null,
      },
    };
  }

  private async defaultBranchOf(repoRoot: string, host: WorkspaceHost): Promise<string | null> {
    const head = await runGit(repoRoot, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"], {
      host: host.processes,
    });
    const named = head.code === 0 ? head.stdout.trim().replace(/^origin\//, "") : "";
    if (named) return named;
    for (const candidate of protectedBranches) {
      if (await commitOf(repoRoot, `refs/remotes/origin/${candidate}`, host.processes)) return candidate;
    }
    return null;
  }

  private async resolveCloneTarget(
    workPath: string,
    directory: string,
    host: WorkspaceHost,
  ): Promise<{ ok: true; absolute: string; relative: string } | { ok: false; error: GitReadError }> {
    let resolved: { absolute: string; relative: string };
    try {
      resolved = await relativeInside(workPath, directory, host.files);
    } catch (error) {
      if (error instanceof OutsideWorkspaceError) return { ok: false, error: "outside_workspace" };
      throw error;
    }
    if (!resolved.relative || resolved.relative === ".") return { ok: false, error: "destination_exists" };
    if (resolved.relative.split("/").includes(".git")) return { ok: false, error: "outside_workspace" };
    const existing = await host.files.stat(resolved.absolute).catch(() => null);
    if (existing) return { ok: false, error: "destination_exists" };
    return { ok: true, ...resolved };
  }

  private async resolveRepositoryDirectory(
    workPath: string,
    directory: string,
    host: WorkspaceHost,
  ): Promise<{ ok: true; repoRoot: string; relative: string } | { ok: false; error: GitReadError }> {
    let resolved: { absolute: string; relative: string };
    try {
      resolved = await relativeInside(workPath, directory, host.files);
    } catch (error) {
      if (error instanceof OutsideWorkspaceError) return { ok: false, error: "outside_workspace" };
      throw error;
    }
    const info = await host.files.stat(resolved.absolute).catch(() => null);
    if (info?.type !== "directory") return { ok: false, error: "not_git" };
    const root = await repositoryRoot(resolved.absolute, host.processes);
    if (!root) return { ok: false, error: "not_git" };
    const realWork = await host.files.realpath(workPath);
    const realRepo = await host.files.realpath(root).catch(() => null);
    if (!realRepo || !isInside(realWork, realRepo)) return { ok: false, error: "not_git" };
    return { ok: true, repoRoot: realRepo, relative: resolved.relative || "." };
  }

  private async remoteUrlsOf(repoRoot: string, remote: string, host: WorkspaceHost): Promise<string[]> {
    const result = await runGit(repoRoot, ["config", "--get-all", "--", `remote.${remote}.url`], {
      host: host.processes,
    });
    if (result.code !== 0) return [];
    return result.stdout
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
  }
}
