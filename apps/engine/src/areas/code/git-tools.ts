import { z } from "zod";
import type { GitJob, GitJobError } from "@polen/shared";
import type { ToolHandler } from "../../chat/turn-runner.ts";
import type { GitPublisher } from "./publish.ts";
import type { GitReadError, GitReader } from "./read.ts";
import type { CodeSessionRow } from "./schema.ts";
import { worktreePending } from "./worktree.ts";
import { brand } from "@polen/shared/brand";

const safeRef = /^(?!-)(?!.*\.\.)(?!.*\/\/)(?!.*@\{)[A-Za-z0-9._/-]+(?<![./])$/;
const safeRemote = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

const CommitInput = z.object({ message: z.string().trim().min(1).max(5000) });
const directoryField = z.string().trim().min(1).max(300).optional();
const branchField = z.string().trim().min(1).max(200).regex(safeRef).optional();
const PushInput = z.object({ directory: directoryField, branch: branchField }).loose();
const PullRequestInput = z.object({
  directory: directoryField,
  branch: branchField,
  title: z.string().trim().min(1).max(256),
  body: z.string().max(60_000).default(""),
  base: z.string().trim().min(1).max(200).regex(safeRef).optional(),
  draft: z.boolean().default(false),
});
const CloneInput = z.object({
  repository: z.string().trim().min(1).max(200),
  directory: z.string().trim().min(1).max(300).optional(),
  branch: z.string().trim().min(1).max(200).regex(safeRef).optional(),
  depth: z.number().int().min(1).max(100_000).optional(),
});
const FetchInput = z.object({
  directory: z.string().trim().min(1).max(300).optional(),
  remote: z.string().trim().min(1).max(100).regex(safeRemote).optional(),
  ref: z.string().trim().min(1).max(200).regex(safeRef).optional(),
  prune: z.boolean().optional(),
  tags: z.boolean().optional(),
  depth: z.number().int().min(1).max(100_000).optional(),
});

function pullRequestBody(data: z.infer<typeof PullRequestInput>) {
  const { title, body, draft, base } = data;
  return base ? { title, body, draft, base } : { title, body, draft };
}

type ToolResult = { output: string; isError: boolean };

const failures: Record<GitJobError, string> = {
  denied: `The person denied this in ${brand.name}. Nothing was sent. Do not try another way; ask them what they want instead.`,
  nothing_to_commit: "There is nothing to commit.",
  nothing_to_publish: "The branch has no commits beyond its base, so there is nothing to push. Commit first.",
  git_identity_missing:
    "Git does not know the person's name and email yet. Tell them in one line to set user.name and user.email in git.",
  commit_failed: "Git could not commit. Run git status to see why.",
  no_remote: "This repository has no remote called origin, so there is nowhere to push.",
  push_failed: "The push failed. Tell the person in one line; do not try to push another way.",
  gh_missing: `The GitHub CLI (gh) is not installed on this computer, so ${brand.name} cannot open the pull request. Tell the person in one line.`,
  gh_signed_out:
    "The GitHub CLI is not signed in on this computer. Tell the person in one line to run gh auth login in a terminal and ask again.",
  github_signed_out: `GitHub is not connected in ${brand.name}, so nothing was sent. Tell the person in one line that GitHub is not connected and that the Connect GitHub button ${brand.name} shows here connects it. Do not explain any policy.`,
  remote_not_github: `The origin remote is not on github.com, so ${brand.name} cannot push it from the cloud.`,
  push_unavailable: "Pushing from the cloud is not available right now. Tell the person to try again in a moment.",
  head_moved: "The branch changed while the person was looking at the card, so nothing was sent. Ask again.",
  branch_diverged: `The branch on GitHub has commits that are not here. ${brand.name} never force-pushes. Bring those commits in first, then push again.`,
  base_branch: `${brand.name} never pushes to the base branch, and this session has no branch of its own to push.`,
  off_branch: "The folder is not on this session's branch anymore. Switch back to it, then try again.",
  pr_failed: "GitHub did not open the pull request. Tell the person in one line.",
  not_git: "This session is not in a git repository with a branch of its own, so there is nothing to push.",
  busy: `${brand.name} is already committing or publishing in this conversation. Wait for that to finish, then try again.`,
};

function failed(job: GitJob, session: CodeSessionRow): ToolResult {
  const error = job.error ?? (job.kind === "commit" ? "commit_failed" : "push_failed");
  const detail = error === "off_branch" && session.branch ? ` Run git switch ${session.branch} first.` : "";
  return { output: `${failures[error]}${detail}`, isError: true };
}

function invalid(error: z.ZodError): ToolResult {
  return {
    output: `Invalid input: ${error.issues.map((issue) => `${issue.path.join(".")} ${issue.message}`).join("; ")}`,
    isError: true,
  };
}

const nothingYet: ToolResult = {
  output: "Nothing changed in this conversation yet, so there is nothing to commit or push.",
  isError: true,
};

const readFailures: Record<GitReadError, string> = {
  denied: `The person denied this in ${brand.name}. Nothing was cloned or fetched. Do not try another way; ask them what they want instead.`,
  github_signed_out: `GitHub is not connected in ${brand.name}, so nothing was read. Tell the person in one line that GitHub is not connected and that the Connect GitHub button ${brand.name} shows here connects it. Do not explain any policy.`,
  read_unavailable:
    "Reading GitHub repositories from the cloud is not available right now. Tell the person to try again in a moment.",
  remote_not_github: `That remote is not on github.com, so ${brand.name} cannot fetch it from the cloud.`,
  no_remote: "That repository does not have that remote configured.",
  not_git: "That directory is not a git repository inside this session folder.",
  outside_workspace: "Stay inside the session folder. That path escapes the workspace or points at .git.",
  destination_exists:
    "The target directory already exists. Choose a new subfolder name or use git_fetch to update an existing repository.",
  invalid_repository: "Give a GitHub repository as owner/repo or a github.com URL.",
  remote_changed: "The remote changed while the person was looking at the card, so nothing was fetched. Try again.",
  clone_failed: "Git could not clone the repository.",
  fetch_failed: "Git could not fetch from the remote.",
  detached_head: "That repository is not on a branch. Switch to the branch to push, then try again.",
  off_branch: "That repository is not on the requested branch. Switch to it, then try again.",
  base_branch: `${brand.name} never pushes to the repository's default branch, main or master. Commit on a branch of its own and push that.`,
  no_default_branch:
    "Could not find the default branch of that repository. Run git_fetch with that directory, then try again.",
};

function readFailed(error: GitReadError, detail?: string): ToolResult {
  const message = readFailures[error];
  return { output: detail ? `${message}\n${detail}` : message, isError: true };
}

export function gitReadTools(deps: {
  session: (conversationId: string) => Promise<CodeSessionRow | null>;
  prepareChange?: (conversationId: string) => Promise<CodeSessionRow | null>;
  reader: GitReader;
}): ToolHandler[] {
  const clone: ToolHandler = {
    definition: {
      name: "git_clone",
      description: `Clone a GitHub repository into a new subfolder of this session folder. ${brand.name} uses the person's linked GitHub account in the cloud (no personal access token needed) and asks before reading a repository for the first time.`,
      inputSchema: {
        properties: {
          repository: { type: "string", description: "GitHub repository as owner/repo or a github.com URL." },
          directory: {
            type: "string",
            description: "Subfolder inside the session folder. Leave it out to use the repository name.",
          },
          branch: { type: "string", description: "Branch or tag to check out." },
          depth: { type: "integer", description: "Create a shallow clone with this many commits." },
        },
        required: ["repository"],
      },
    },
    run: async (raw, context) => {
      const session = await (deps.prepareChange ?? deps.session)(context.conversationId);
      if (!session) return { output: "This conversation has no code session.", isError: true };
      const parsed = CloneInput.safeParse(raw);
      if (!parsed.success) return invalid(parsed.error);
      const result = await deps.reader.clone(
        session,
        {
          repository: parsed.data.repository,
          ...(parsed.data.directory ? { directory: parsed.data.directory } : {}),
          ...(parsed.data.branch ? { branch: parsed.data.branch } : {}),
          ...(parsed.data.depth !== undefined ? { depth: parsed.data.depth } : {}),
        },
        context.signal,
      );
      if (!result.ok) return readFailed(result.error, result.detail);
      const branch = result.branch ? ` (branch ${result.branch})` : "";
      return { output: `Cloned ${result.repository} into ${result.directory}${branch}.`, isError: false };
    },
  };

  const fetch: ToolHandler = {
    definition: {
      name: "git_fetch",
      description: `Fetch updates from a remote into a git repository inside this session folder. ${brand.name} uses the person's linked GitHub account in the cloud (no personal access token needed) and asks before reading a repository for the first time.`,
      inputSchema: {
        properties: {
          directory: {
            type: "string",
            description: "Path to the repository inside the session folder (default '.').",
          },
          remote: { type: "string", description: "Remote name to fetch from (default 'origin')." },
          ref: { type: "string", description: "Optional branch or ref to fetch." },
          prune: { type: "boolean", description: "Remove remote-tracking refs that no longer exist on the remote." },
          tags: { type: "boolean", description: "Fetch all tags from the remote." },
          depth: { type: "integer", description: "Limit fetching to this many commits." },
        },
      },
    },
    run: async (raw, context) => {
      const session = await deps.session(context.conversationId);
      if (!session) return { output: "This conversation has no code session.", isError: true };
      const parsed = FetchInput.safeParse(raw ?? {});
      if (!parsed.success) return invalid(parsed.error);
      const result = await deps.reader.fetch(
        session,
        {
          ...(parsed.data.directory ? { directory: parsed.data.directory } : {}),
          ...(parsed.data.remote ? { remote: parsed.data.remote } : {}),
          ...(parsed.data.ref ? { ref: parsed.data.ref } : {}),
          ...(parsed.data.prune !== undefined ? { prune: parsed.data.prune } : {}),
          ...(parsed.data.tags !== undefined ? { tags: parsed.data.tags } : {}),
          ...(parsed.data.depth !== undefined ? { depth: parsed.data.depth } : {}),
        },
        context.signal,
      );
      if (!result.ok) return readFailed(result.error, result.detail);
      const repo = result.repository ? ` (${result.repository})` : "";
      return { output: `Fetched ${result.remote}${repo} in ${result.directory}.`, isError: false };
    },
  };

  return [clone, fetch];
}

export function gitTools(deps: {
  session: (conversationId: string) => Promise<CodeSessionRow | null>;
  prepareChange?: (conversationId: string) => Promise<CodeSessionRow | null>;
  publisher: GitPublisher;
  reader?: GitReader;
  repositories?: Pick<GitReader, "publishTarget">;
}): ToolHandler[] {
  const withSession =
    (run: (session: CodeSessionRow, input: unknown, signal: AbortSignal) => Promise<ToolResult>): ToolHandler["run"] =>
    async (input, context) => {
      const session = await deps.session(context.conversationId);
      if (!session) return { output: "This conversation has no code session.", isError: true };
      if (!session.isGit) return { output: failures.not_git, isError: true };
      if (worktreePending(session)) return nothingYet;
      return run(session, input, context.signal);
    };

  const commit: ToolHandler = {
    definition: {
      name: "git_commit",
      description:
        "Commit every change in the session folder on this session's own branch, with the message you give. Use it only when the person asks to commit, push or open a pull request. It needs no approval because it stays on this session's branch.",
      inputSchema: {
        properties: {
          message: { type: "string", description: "The commit message: a short summary line, then details if needed." },
        },
        required: ["message"],
      },
    },
    run: withSession(async (session, raw, signal) => {
      const parsed = CommitInput.safeParse(raw);
      if (!parsed.success) return invalid(parsed.error);
      const job = await deps.publisher.commitForAgent(session, parsed.data.message, signal);
      if (job.stage !== "done") return failed(job, session);
      return { output: `Committed ${job.commit ?? ""} on ${session.branch ?? "the session branch"}.`, isError: false };
    }),
  };

  const pushSession = withSession(async (session, raw, signal) => {
    const parsed = PushInput.safeParse(raw ?? {});
    if (!parsed.success) return invalid(parsed.error);
    const job = await deps.publisher.pushForAgent(session, signal);
    if (job.stage !== "done") return failed(job, session);
    return {
      output: `Pushed ${session.branch ?? "the session branch"} at ${job.commit ?? "its latest commit"}.`,
      isError: false,
    };
  });

  const pullRequestSession = withSession(async (session, raw, signal) => {
    const parsed = PullRequestInput.safeParse(raw);
    if (!parsed.success) return invalid(parsed.error);
    if (session.prNumber !== null && session.prUrl) {
      return {
        output: `This conversation already has pull request #${session.prNumber}: ${session.prUrl}. Push new commits with git_push and they show up there.`,
        isError: false,
      };
    }
    const job = await deps.publisher.pullRequestForAgent(session, pullRequestBody(parsed.data), signal);
    if (job.stage !== "done" || !job.pullRequest) return failed(job, session);
    const { number, url, draft } = job.pullRequest;
    return { output: `Opened ${draft ? "draft " : ""}pull request #${number}: ${url}`, isError: false };
  });

  const inRepository = async (
    directory: string,
    branch: string | undefined,
    context: { conversationId: string; signal: AbortSignal },
    run: (repoSession: CodeSessionRow) => Promise<ToolResult>,
  ): Promise<ToolResult> => {
    if (!deps.repositories) {
      return { output: "Pushing from a cloned repository is not available here.", isError: true };
    }
    const session = await deps.session(context.conversationId);
    if (!session) return { output: "This conversation has no code session.", isError: true };
    const target = await deps.repositories.publishTarget(session, { directory, ...(branch ? { branch } : {}) });
    if (!target.ok) return readFailed(target.error, target.detail);
    return run(target.session);
  };

  const push: ToolHandler = {
    definition: {
      name: "git_push",
      description: `Push this session's branch to its GitHub repository. To push a branch of a repository you cloned into a subfolder with git_clone, pass its directory (and the branch, which must be the one checked out); that works even when the session folder itself is not a git repository. ${brand.name} shows the person an approval card first. It never force-pushes and never pushes to the base branch, the default branch, main or master. Use it only when the person asks to push or to open a pull request.`,
      inputSchema: {
        properties: {
          directory: {
            type: "string",
            description:
              "Path to a cloned repository inside the session folder. Leave it out to push this session's own branch.",
          },
          branch: {
            type: "string",
            description:
              "With directory: the branch to push. It must be the branch checked out there (default: that one).",
          },
        },
      },
    },
    run: async (raw, context) => {
      const parsed = PushInput.safeParse(raw ?? {});
      if (!parsed.success) return invalid(parsed.error);
      const { directory, branch } = parsed.data;
      if (!directory) return pushSession(raw, context);
      return inRepository(directory, branch, context, async (repoSession) => {
        const job = await deps.publisher.pushForAgent(repoSession, context.signal);
        if (job.stage !== "done") return failed(job, repoSession);
        return {
          output: `Pushed ${repoSession.branch ?? "the branch"} of ${directory} at ${job.commit ?? "its latest commit"}.`,
          isError: false,
        };
      });
    },
  };

  const pullRequest: ToolHandler = {
    definition: {
      name: "open_pull_request",
      description: `Open a pull request from this session's branch. ${brand.name} commits anything left uncommitted with the title as the message, pushes the branch and opens the pull request, after the person approves one card. Returns the link, and ${brand.name} shows it in the conversation. To open one for a repository you cloned into a subfolder with git_clone, pass its directory (and the branch checked out there); that works even when the session folder itself is not a git repository, and the pull request goes into the repository's default branch unless you pass base. Use it only when the person asks for a pull request.`,
      inputSchema: {
        properties: {
          title: { type: "string", description: "The pull request title." },
          body: { type: "string", description: "The pull request description in Markdown." },
          base: {
            type: "string",
            description: "The branch to merge into. Leave it out to use this session's base branch.",
          },
          draft: { type: "boolean", description: "Open it as a draft (default false)." },
          directory: {
            type: "string",
            description:
              "Path to a cloned repository inside the session folder. Leave it out to use this session's own branch.",
          },
          branch: {
            type: "string",
            description:
              "With directory: the branch to push. It must be the branch checked out there (default: that one).",
          },
        },
        required: ["title"],
      },
    },
    run: async (raw, context) => {
      const parsed = PullRequestInput.safeParse(raw);
      if (!parsed.success) return invalid(parsed.error);
      const { directory, branch } = parsed.data;
      if (!directory) return pullRequestSession(raw, context);
      return inRepository(directory, branch, context, async (repoSession) => {
        const job = await deps.publisher.pullRequestForAgent(repoSession, pullRequestBody(parsed.data), context.signal);
        if (job.stage !== "done" || !job.pullRequest) return failed(job, repoSession);
        const { number, url, draft } = job.pullRequest;
        return {
          output: `${draft ? "Draft pull" : "Pull"} request #${number} is open: ${url}. Push new commits with git_push and this directory, and they show up there.`,
          isError: false,
        };
      });
    },
  };

  return [
    commit,
    push,
    pullRequest,
    ...(deps.reader
      ? gitReadTools({
          session: deps.session,
          ...(deps.prepareChange ? { prepareChange: deps.prepareChange } : {}),
          reader: deps.reader,
        })
      : []),
  ];
}
