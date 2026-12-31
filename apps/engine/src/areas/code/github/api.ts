import { z } from "zod";
import type { PullRequestChecks } from "@polen/shared";

const CreatedPullRequest = z.object({ number: z.number().int().positive(), html_url: z.url() });

const OpenPullRequests = z.array(
  z.object({ number: z.number().int().positive(), html_url: z.url(), draft: z.boolean().default(false) }),
);

const PullRequestState = z.object({
  state: z.string(),
  merged: z.boolean().default(false),
  head: z.object({ sha: z.string().regex(/^[0-9a-f]{40,64}$/) }),
});

const BranchRef = z.object({ object: z.object({ sha: z.string().regex(/^[0-9a-f]{40,64}$/) }) });

const CheckRuns = z.object({
  check_runs: z.array(z.object({ status: z.string().nullable(), conclusion: z.string().nullable() })),
});

const repositoryName = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;

export function githubRepository(url: string): string | null {
  const trimmed = url.trim();
  const match =
    /^git@github\.com:([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(trimmed) ??
    /^(?:https|ssh):\/\/(?:[^@/\s]+@)?github\.com(?::\d+)?\/([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(trimmed);
  if (!match?.[1] || !match[2] || match[2] === "." || match[2] === "..") return null;
  const repository = `${match[1]}/${match[2]}`;
  return repositoryName.test(repository) ? repository : null;
}

export function parseGitHubRepository(input: string): string | null {
  const fromUrl = githubRepository(input);
  if (fromUrl) return fromUrl;
  const trimmed = input.trim().replace(/\.git$/, "");
  const [owner, repo, extra] = trimmed.split("/");
  if (!owner || !repo || extra !== undefined || repo === "." || repo === "..") return null;
  return repositoryName.test(trimmed) ? trimmed : null;
}

export function summarizeCheckRuns(
  runs: { status: string | null; conclusion: string | null }[],
): PullRequestChecks | null {
  if (runs.length === 0) return null;
  const outcomes = runs.map((run) => (run.conclusion ?? run.status ?? "").toUpperCase());
  if (
    outcomes.some((outcome) =>
      ["FAILURE", "CANCELLED", "TIMED_OUT", "ACTION_REQUIRED", "STARTUP_FAILURE"].includes(outcome),
    )
  )
    return "failing";
  if (outcomes.every((outcome) => ["SUCCESS", "SKIPPED", "NEUTRAL"].includes(outcome))) return "passing";
  return "running";
}

export class GitHubApi {
  private readonly token: () => string | null | Promise<string | null>;
  private readonly fetch: typeof fetch;
  private readonly origin: string;

  constructor(options: { token: () => string | null | Promise<string | null>; fetch?: typeof fetch; origin?: string }) {
    this.token = options.token;
    this.fetch = options.fetch ?? fetch;
    this.origin = options.origin ?? "https://api.github.com";
  }

  private async call(path: string, init: { method?: string; body?: unknown } = {}): Promise<unknown> {
    const token = await this.token();
    if (!token) return null;
    const response = await this.fetch(`${this.origin}${path}`, {
      method: init.method ?? "GET",
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${token}`,
        "user-agent": "polen",
        "x-github-api-version": "2022-11-28",
        ...(init.body ? { "content-type": "application/json" } : {}),
      },
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
    }).catch(() => null);
    if (!response?.ok) return null;
    return response.json().catch(() => null);
  }

  async createPullRequest(
    repository: string,
    input: { title: string; body: string; head: string; base: string; draft: boolean },
  ): Promise<{ number: number; url: string } | null> {
    const created = CreatedPullRequest.safeParse(
      await this.call(`/repos/${repository}/pulls`, { method: "POST", body: input }),
    );
    return created.success ? { number: created.data.number, url: created.data.html_url } : null;
  }

  async openPullRequest(
    repository: string,
    branch: string,
    base: string,
  ): Promise<{ number: number; url: string; draft: boolean } | null> {
    const owner = repository.split("/")[0] ?? "";
    const head = encodeURIComponent(`${owner}:${branch}`);
    const found = OpenPullRequests.safeParse(
      await this.call(`/repos/${repository}/pulls?state=open&per_page=1&head=${head}&base=${encodeURIComponent(base)}`),
    );
    const first = found.success ? found.data[0] : undefined;
    return first ? { number: first.number, url: first.html_url, draft: first.draft } : null;
  }

  async branchCommit(repository: string, branch: string): Promise<string | null> {
    const path = branch.split("/").map(encodeURIComponent).join("/");
    const ref = BranchRef.safeParse(await this.call(`/repos/${repository}/git/ref/heads/${path}`));
    return ref.success ? ref.data.object.sha.toLowerCase() : null;
  }

  async checks(repository: string, number: number): Promise<PullRequestChecks | null> {
    const pull = PullRequestState.safeParse(await this.call(`/repos/${repository}/pulls/${number}`));
    if (!pull.success) return null;
    if (pull.data.merged) return "merged";
    if (pull.data.state === "closed") return "closed";
    const runs = CheckRuns.safeParse(await this.call(`/repos/${repository}/commits/${pull.data.head.sha}/check-runs`));
    return runs.success ? summarizeCheckRuns(runs.data.check_runs) : null;
  }
}
