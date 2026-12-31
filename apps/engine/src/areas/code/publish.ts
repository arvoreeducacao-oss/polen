import { z } from "zod";
import type { GitJob, GitJobError, PublishInfo, PullRequestBody, PullRequestChecks } from "@polen/shared";
import type { ApprovalService } from "../../approvals/service.ts";
import { nowIso } from "../../ids.ts";
import { findExecutable } from "../../providers/cli/process.ts";
import { localProcesses, type CommandConsent, type ProcessHost } from "../../workspace-host/index.ts";
import { approvalWording } from "./gate.ts";
import { gitEnv, runGit } from "./git.ts";
import type { GitHubAccount } from "./github/account.ts";
import { githubRepository, type GitHubApi } from "./github/api.ts";
import type { PushTickets } from "./github/tickets.ts";
import type { CodeSessionRow } from "./schema.ts";
import { worktreePending } from "./worktree.ts";

type Run = (
  file: string,
  args: string[],
  options: { cwd: string; stdin?: string; consent?: CommandConsent },
) => Promise<{
  code: number;
  stdout: string;
  stderr: string;
}>;

export function fileRunner(host: ProcessHost): Run {
  return (file, args, options) =>
    host.execFile({
      file,
      args,
      cwd: options.cwd,
      env: gitEnv(),
      stdin: options.stdin,
      timeoutMs: 120_000,
      maxBuffer: 5 * 1024 * 1024,
      consent: options.consent ?? "engine",
    });
}

export function repositoryFromRemote(url: string): string | null {
  const match = /github\.com[:/]+([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(url.trim());
  return match ? `${match[1]}/${match[2]}` : null;
}

export function pullRequestFromUrl(output: string): { number: number; url: string } | null {
  const match = /(https:\/\/\S+\/pull\/(\d+))/.exec(output);
  return match?.[1] && match[2] ? { url: match[1], number: Number(match[2]) } : null;
}

const CheckRun = z
  .object({
    conclusion: z.string().nullable().optional(),
    status: z.string().nullable().optional(),
    state: z.string().nullable().optional(),
  })
  .loose();

const PullRequestView = z
  .object({ state: z.string(), statusCheckRollup: z.array(CheckRun).nullable().optional() })
  .loose();

export function summarizeChecks(raw: unknown): PullRequestChecks | null {
  const view = PullRequestView.safeParse(raw);
  if (!view.success) return null;
  if (view.data.state === "MERGED") return "merged";
  if (view.data.state === "CLOSED") return "closed";
  const runs = view.data.statusCheckRollup ?? [];
  if (runs.length === 0) return null;
  const outcomes = runs.map((run) => (run.conclusion ?? run.state ?? run.status ?? "").toUpperCase());
  if (outcomes.some((outcome) => ["FAILURE", "ERROR", "CANCELLED", "TIMED_OUT", "ACTION_REQUIRED"].includes(outcome)))
    return "failing";
  if (outcomes.every((outcome) => ["SUCCESS", "SKIPPED", "NEUTRAL"].includes(outcome))) return "passing";
  return "running";
}

class JobFailure extends Error {
  readonly code: GitJobError;
  constructor(code: GitJobError) {
    super(code);
    this.code = code;
  }
}

export type PullRequestRequest = PullRequestBody & { base?: string };

type Tracked = { job: GitJob; finished: Promise<GitJob>; started: boolean };

export type CloudGitHub = {
  account: GitHubAccount;
  api: GitHubApi;
  tickets: PushTickets;
  proxyOrigin: string;
  ready: () => boolean;
};

export class GitPublisher {
  private readonly approvals: ApprovalService;
  private readonly onPullRequest: (
    conversationId: string,
    pr: { number: number; url: string; draft: boolean },
  ) => Promise<void>;
  private readonly run: Run;
  private readonly host: ProcessHost;
  private readonly within: ((root: string, session: CodeSessionRow) => ProcessHost) | null;
  private readonly githubCli: () => string | null;
  private readonly cloud: CloudGitHub | null;
  private readonly jobs = new Map<string, GitJob>();
  private readonly checkCache = new Map<string, { at: number; value: PullRequestChecks | null }>();

  constructor(options: {
    approvals: ApprovalService;
    onPullRequest: (conversationId: string, pr: { number: number; url: string; draft: boolean }) => Promise<void>;
    run?: Run;
    host?: ProcessHost;
    within?: (root: string, session: CodeSessionRow) => ProcessHost;
    githubCli?: () => string | null;
    cloud?: CloudGitHub;
  }) {
    this.approvals = options.approvals;
    this.onPullRequest = options.onPullRequest;
    this.host = options.host ?? localProcesses;
    this.within = options.within ?? null;
    this.run = options.run ?? fileRunner(this.host);
    this.githubCli = options.githubCli ?? (() => findExecutable("gh", process.env));
    this.cloud = options.cloud ?? null;
  }

  private runFor(session: CodeSessionRow): Run {
    return session.deviceId ? fileRunner(this.hostFor(session)) : this.run;
  }

  private githubCliFor(session: CodeSessionRow): string | null {
    return session.deviceId ? "gh" : this.githubCli();
  }

  private hostFor(session: CodeSessionRow): ProcessHost {
    return this.within ? this.within(session.workPath, session) : this.host;
  }

  async checks(session: CodeSessionRow): Promise<PullRequestChecks | null> {
    if (session.prNumber === null) return null;
    const key = `${session.conversationId}:${session.prNumber}`;
    const cached = this.checkCache.get(key);
    if (cached && Date.now() - cached.at < 60_000) return cached.value;
    if (this.cloud && !session.deviceId) {
      const repository = await this.githubRepositoryOf(session);
      const value = repository ? await this.cloud.api.checks(repository, session.prNumber) : null;
      this.checkCache.set(key, { at: Date.now(), value });
      return value;
    }
    const gh = this.githubCliFor(session);
    if (!gh) return null;
    const result = await this.runFor(session)(
      gh,
      ["pr", "view", String(session.prNumber), "--json", "state,statusCheckRollup"],
      { cwd: session.workPath },
    ).catch(() => null);
    let value: PullRequestChecks | null = null;
    if (result?.code === 0) {
      try {
        value = summarizeChecks(JSON.parse(result.stdout));
      } catch {
        value = null;
      }
    }
    this.checkCache.set(key, { at: Date.now(), value });
    return value;
  }

  job(conversationId: string): GitJob | null {
    return this.jobs.get(conversationId) ?? null;
  }

  private active(conversationId: string): boolean {
    const job = this.jobs.get(conversationId);
    return Boolean(job && job.stage !== "done" && job.stage !== "error");
  }

  private update(conversationId: string, patch: Partial<GitJob>): GitJob {
    const current = this.jobs.get(conversationId);
    if (!current) throw new Error("no job");
    const next = { ...current, ...patch };
    this.jobs.set(conversationId, next);
    return next;
  }

  async info(session: CodeSessionRow, suggested: { title: string; body: string }): Promise<PublishInfo> {
    const remote = session.isGit
      ? await runGit(session.workPath, ["remote", "get-url", "origin"], { host: this.hostFor(session) })
      : null;
    return {
      repository: remote?.code === 0 ? repositoryFromRemote(remote.stdout) : null,
      baseBranch: session.baseBranch,
      branch: session.branch,
      suggestedTitle: suggested.title,
      suggestedBody: suggested.body,
    };
  }

  startCommit(session: CodeSessionRow, message: string): GitJob {
    return this.start(session, "commit", async (signal) => {
      if (worktreePending(session)) throw new JobFailure("nothing_to_commit");
      await this.ask(session, "commit", `git commit\n\n${message}`, signal);
      this.update(session.conversationId, { stage: "committing" });
      const commit = await this.commitAll(session, message, true, "person");
      return { commit };
    }).job;
  }

  startPullRequest(session: CodeSessionRow, body: PullRequestBody): GitJob {
    return this.start(session, "pull_request", (signal) => this.publish(session, body, signal)).job;
  }

  commitForAgent(session: CodeSessionRow, message: string, signal: AbortSignal): Promise<GitJob> {
    return this.outcome(
      this.start(
        session,
        "commit",
        async () => {
          if (worktreePending(session)) throw new JobFailure("nothing_to_commit");
          const { branch } = this.target(session, null);
          await this.onBranch(session, branch);
          this.update(session.conversationId, { stage: "committing" });
          return { commit: await this.commitAll(session, message, true, "mode") };
        },
        signal,
      ),
    );
  }

  pushForAgent(session: CodeSessionRow, signal: AbortSignal): Promise<GitJob> {
    return this.outcome(this.start(session, "push", (inner) => this.publish(session, null, inner), signal));
  }

  pullRequestForAgent(session: CodeSessionRow, request: PullRequestRequest, signal: AbortSignal): Promise<GitJob> {
    return this.outcome(this.start(session, "pull_request", (inner) => this.publish(session, request, inner), signal));
  }

  private async githubRepositoryOf(session: CodeSessionRow): Promise<string | null> {
    const remote = await runGit(session.workPath, ["remote", "get-url", "origin"], { host: this.hostFor(session) });
    return remote.code === 0 ? githubRepository(remote.stdout) : null;
  }

  private target(
    session: CodeSessionRow,
    request: PullRequestRequest | null,
  ): { branch: string; baseBranch: string | null; baseCommit: string } {
    const { branch, baseCommit } = session;
    const baseBranch = request?.base ?? session.baseBranch;
    if (!session.isGit || !branch || !baseCommit || (request && !baseBranch)) throw new JobFailure("not_git");
    if (branch === session.baseBranch || branch === baseBranch) throw new JobFailure("base_branch");
    return { branch, baseBranch, baseCommit };
  }

  private async onBranch(session: CodeSessionRow, branch: string): Promise<void> {
    const head = await runGit(session.workPath, ["symbolic-ref", "--quiet", "--short", "HEAD"], {
      host: this.hostFor(session),
    });
    if (head.code !== 0 || head.stdout.trim() !== branch) throw new JobFailure("off_branch");
  }

  private async headOf(session: CodeSessionRow): Promise<string | null> {
    const head = await runGit(session.workPath, ["rev-parse", "HEAD"], { host: this.hostFor(session) });
    const id = head.stdout.trim().toLowerCase();
    return head.code === 0 && /^[0-9a-f]{40,64}$/.test(id) ? id : null;
  }

  private async aheadOfBase(session: CodeSessionRow, baseCommit: string, head: string): Promise<boolean> {
    const ahead = await runGit(session.workPath, ["rev-list", "--count", `${baseCommit}..${head}`], {
      host: this.hostFor(session),
    });
    return ahead.code === 0 && Number(ahead.stdout.trim()) > 0;
  }

  private publish(
    session: CodeSessionRow,
    request: PullRequestRequest | null,
    signal: AbortSignal,
  ): Promise<Partial<GitJob>> {
    const cloud = session.deviceId ? null : this.cloud;
    return cloud
      ? this.publishThroughProxy(session, request, cloud, signal)
      : this.publishLocally(session, request, signal);
  }

  private async publishLocally(
    session: CodeSessionRow,
    request: PullRequestRequest | null,
    signal: AbortSignal,
  ): Promise<Partial<GitJob>> {
    const { branch, baseBranch, baseCommit } = this.target(session, request);
    const host = this.hostFor(session);
    const run = this.runFor(session);
    const gh = request ? this.githubCliFor(session) : null;
    if (request) {
      if (!gh) throw new JobFailure("gh_missing");
      const auth = await run(gh, ["auth", "status"], { cwd: session.workPath });
      if (auth.code !== 0) throw new JobFailure("gh_signed_out");
    }
    await this.onBranch(session, branch);
    const remote = await runGit(session.workPath, ["remote", "get-url", "origin"], { host });
    if (remote.code !== 0) throw new JobFailure("no_remote");
    const target = repositoryFromRemote(remote.stdout) ?? remote.stdout.trim();
    if (!request) {
      const head = await this.headOf(session);
      if (!head || !(await this.aheadOfBase(session, baseCommit, head))) throw new JobFailure("nothing_to_publish");
    }
    await this.ask(
      session,
      request ? "pull_request" : "push",
      request
        ? `Push ${branch} to ${target} and open a ${request.draft ? "draft " : ""}pull request into ${baseBranch}:\n${request.title}`
        : `Push ${branch} to ${target}`,
      signal,
    );
    if (request) this.update(session.conversationId, { stage: "committing" });
    const commit = request ? await this.commitAll(session, request.title, false, "person") : null;
    const head = await this.headOf(session);
    if (!head || !(await this.aheadOfBase(session, baseCommit, head))) throw new JobFailure("nothing_to_publish");
    this.update(session.conversationId, { stage: "pushing" });
    const pushed = await runGit(
      session.workPath,
      ["push", "--no-verify", "--set-upstream", "origin", `HEAD:refs/heads/${branch}`],
      { timeoutMs: 180_000, host, consent: "person" },
    );
    if (pushed.code !== 0) throw new JobFailure("push_failed");
    if (!request || !gh || !baseBranch) return { commit: commit ?? head.slice(0, 7) };
    this.update(session.conversationId, { stage: "creating" });
    const created = await run(
      gh,
      [
        "pr",
        "create",
        ...(request.draft ? ["--draft"] : []),
        "--base",
        baseBranch,
        "--head",
        branch,
        "--title",
        request.title,
        "--body-file",
        "-",
      ],
      { cwd: session.workPath, stdin: request.body, consent: "person" },
    );
    const pr = pullRequestFromUrl(`${created.stdout}\n${created.stderr}`);
    if (created.code !== 0 || !pr) throw new JobFailure("pr_failed");
    const pullRequest = { ...pr, draft: request.draft };
    await this.onPullRequest(session.conversationId, pullRequest);
    return { commit, pullRequest };
  }

  private async publishThroughProxy(
    session: CodeSessionRow,
    request: PullRequestRequest | null,
    cloud: CloudGitHub,
    signal: AbortSignal,
  ): Promise<Partial<GitJob>> {
    const { branch, baseBranch, baseCommit } = this.target(session, request);
    const host = this.hostFor(session);
    const remote = await runGit(session.workPath, ["remote", "get-url", "origin"], { host });
    if (remote.code !== 0) throw new JobFailure("no_remote");
    const repository = githubRepository(remote.stdout);
    if (!repository) throw new JobFailure("remote_not_github");
    if (!cloud.ready()) throw new JobFailure("push_unavailable");
    if (!(await cloud.account.token())) throw new JobFailure("github_signed_out");
    await this.onBranch(session, branch);

    const before = await this.headOf(session);
    if (request) this.update(session.conversationId, { stage: "committing" });
    const commit = request ? await this.commitAll(session, request.title, false, "mode") : null;
    const approved = await this.headOf(session);
    let existing: { number: number; url: string; draft: boolean } | null;
    const undo = async () => {
      if (commit && before && approved && (await this.headOf(session)) === approved) {
        await runGit(session.workPath, ["reset", "--soft", before], { host });
      }
    };
    try {
      if (!approved) throw new JobFailure("push_failed");
      if (!(await this.aheadOfBase(session, baseCommit, approved))) throw new JobFailure("nothing_to_publish");
      const published = await cloud.api.branchCommit(repository, branch);
      if (published && published !== approved) {
        const contained = await runGit(session.workPath, ["merge-base", "--is-ancestor", published, approved], {
          host,
        });
        if (contained.code !== 0) throw new JobFailure("branch_diverged");
      }
      existing = request && baseBranch ? await cloud.api.openPullRequest(repository, branch, baseBranch) : null;
      if (published === approved && (!request || existing)) {
        return existing ? { commit, pullRequest: existing } : { commit: approved.slice(0, 7) };
      }
      this.update(session.conversationId, { stage: "waiting_approval" });
      await this.ask(
        session,
        existing ? "push" : request ? "pull_request" : "push",
        request && !existing
          ? `Push ${branch} at ${approved.slice(0, 7)} to ${repository} and open a ${request.draft ? "draft " : ""}pull request into ${baseBranch}:\n${request.title}`
          : `Push ${branch} at ${approved.slice(0, 7)} to ${repository}`,
        signal,
      );
      if ((await this.headOf(session)) !== approved) throw new JobFailure("head_moved");
    } catch (error) {
      await undo();
      throw error;
    }

    this.update(session.conversationId, { stage: "pushing" });
    const published = await cloud.api.branchCommit(repository, branch);
    if (published !== approved)
      await this.pushThroughProxy(session, cloud, { repository, branch, approved, published });
    if (!request || !baseBranch) return { commit: approved.slice(0, 7) };
    if (existing) return { commit, pullRequest: existing };
    this.update(session.conversationId, { stage: "creating" });
    const pr = await cloud.api.createPullRequest(repository, {
      title: request.title,
      body: request.body,
      head: branch,
      base: baseBranch,
      draft: request.draft,
    });
    if (!pr) throw new JobFailure("pr_failed");
    const pullRequest = { ...pr, draft: request.draft };
    await this.onPullRequest(session.conversationId, pullRequest);
    return { commit, pullRequest };
  }

  private async pushThroughProxy(
    session: CodeSessionRow,
    cloud: CloudGitHub,
    target: { repository: string; branch: string; approved: string; published: string | null },
  ): Promise<void> {
    const { repository, branch, approved, published } = target;
    const ticket = cloud.tickets.mint({
      conversationId: session.conversationId,
      repository,
      ref: `refs/heads/${branch}`,
      commit: approved,
      previous: published ?? "0".repeat(approved.length),
    });
    const pushUrl = `${cloud.proxyOrigin}/t/${ticket}/${repository}.git`;
    try {
      await runGit(
        session.workPath,
        [
          "-c",
          "credential.helper=",
          "-c",
          "http.followRedirects=false",
          "-c",
          "http.proxy=",
          "-c",
          "core.hooksPath=/dev/null",
          "-c",
          `url.${pushUrl}.insteadOf=${pushUrl}`,
          "-c",
          `url.${pushUrl}.pushInsteadOf=${pushUrl}`,
          "push",
          "--no-verify",
          pushUrl,
          `${approved}:refs/heads/${branch}`,
        ],
        { timeoutMs: 600_000, host: this.hostFor(session) },
      );
    } finally {
      cloud.tickets.burn(ticket);
    }
    const accepted = cloud.tickets.outcome(ticket);
    if (!accepted || (await cloud.api.branchCommit(repository, branch)) !== approved) {
      throw new JobFailure("push_failed");
    }
  }

  private start(
    session: CodeSessionRow,
    kind: GitJob["kind"],
    work: (signal: AbortSignal) => Promise<Partial<GitJob>>,
    outer?: AbortSignal,
  ): Tracked {
    const current = this.jobs.get(session.conversationId);
    if (current && this.active(session.conversationId)) {
      return { job: { ...current }, finished: Promise.resolve({ ...current }), started: false };
    }
    const job: GitJob = {
      kind,
      stage: "waiting_approval",
      error: null,
      approvalId: null,
      commit: null,
      pullRequest: null,
      startedAt: nowIso(),
    };
    this.jobs.set(session.conversationId, job);
    const controller = new AbortController();
    const stop = () => controller.abort();
    if (outer?.aborted) controller.abort();
    else outer?.addEventListener("abort", stop, { once: true });
    const fallback: GitJobError = kind === "commit" ? "commit_failed" : kind === "push" ? "push_failed" : "pr_failed";
    const finished = work(controller.signal)
      .then((result) => this.update(session.conversationId, { ...result, stage: "done" }))
      .catch((error: unknown) =>
        this.update(session.conversationId, {
          stage: "error",
          error: error instanceof JobFailure ? error.code : fallback,
        }),
      )
      .finally(() => outer?.removeEventListener("abort", stop));
    return { job, finished, started: true };
  }

  private outcome(tracked: Tracked): Promise<GitJob> {
    return tracked.started ? tracked.finished : Promise.resolve({ ...tracked.job, stage: "error", error: "busy" });
  }

  private async ask(
    session: CodeSessionRow,
    topic: "commit" | "push" | "pull_request",
    detail: string,
    signal: AbortSignal,
  ): Promise<void> {
    const unsubscribe = this.approvals.onChange((approval) => {
      if (
        approval.conversationId === session.conversationId &&
        approval.status === "pending" &&
        approval.detail === detail
      ) {
        this.update(session.conversationId, { approvalId: approval.id });
      }
    });
    try {
      const decision = await this.approvals.request(
        {
          conversationId: session.conversationId,
          messageId: null,
          kind: topic === "commit" ? "command" : "publish",
          ...approvalWording(topic),
          detail,
          source: session.folderPath.split(/[\\/]/).pop() || session.folderPath,
          scopeKey: `${topic}:${session.folderPath}`,
          label: session.folderPath.split(/[\\/]/).pop() || session.folderPath,
        },
        signal,
      );
      if (decision === "deny") throw new JobFailure("denied");
    } finally {
      unsubscribe();
    }
  }

  private async commitAll(
    session: CodeSessionRow,
    message: string,
    required: boolean,
    consent: CommandConsent,
  ): Promise<string | null> {
    const status = await runGit(session.workPath, ["status", "--porcelain"], { host: this.hostFor(session) });
    if (status.code !== 0) throw new JobFailure("commit_failed");
    if (!status.stdout.trim()) {
      if (required) throw new JobFailure("nothing_to_commit");
      return null;
    }
    const added = await runGit(session.workPath, ["add", "--all"], { host: this.hostFor(session), consent });
    if (added.code !== 0) throw new JobFailure("commit_failed");
    const committed = await runGit(session.workPath, ["commit", "--no-verify", "--message", message], {
      host: this.hostFor(session),
      consent,
    });
    if (committed.code !== 0) {
      if (/user\.email|user\.name|identity/i.test(committed.stderr)) throw new JobFailure("git_identity_missing");
      throw new JobFailure("commit_failed");
    }
    const head = await runGit(session.workPath, ["rev-parse", "--short", "HEAD"], { host: this.hostFor(session) });
    return head.code === 0 ? head.stdout.trim() : null;
  }
}
