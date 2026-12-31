import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ApprovalDecision, GitJob } from "@polen/shared";
import type { ApprovalRequest, ApprovalService } from "../../approvals/service.ts";
import { parseUnifiedDiff, sessionDiff } from "./diff.ts";
import { GitPublisher, pullRequestFromUrl, repositoryFromRemote, summarizeChecks } from "./publish.ts";
import type { CodeSessionRow } from "./schema.ts";

const folders: string[] = [];

afterEach(() => {
  for (const path of folders.splice(0)) rmSync(path, { recursive: true, force: true });
});

const identity = ["-c", "user.name=Iara", "-c", "user.email=iara@northwind.example"];

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_AUTHOR_NAME: "Iara",
      GIT_AUTHOR_EMAIL: "iara@northwind.example",
      GIT_COMMITTER_NAME: "Iara",
      GIT_COMMITTER_EMAIL: "iara@northwind.example",
    },
  });
}

function repository(): { session: CodeSessionRow; remote: string } {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "polen-publish-")));
  folders.push(base);
  const remote = join(base, "remote.git");
  git(base, "init", "-q", "--bare", "-b", "main", remote);
  const work = join(base, "work");
  mkdirSync(join(work, "src"), { recursive: true });
  writeFileSync(join(work, "src", "totals.ts"), "export const total = 1;\nexport const tax = 2;\n");
  git(work, "init", "-q", "-b", "main");
  git(work, ...identity, "add", ".");
  git(work, ...identity, "commit", "-q", "-m", "start");
  git(work, "remote", "add", "origin", remote);
  git(work, "push", "-q", "origin", "main");
  const baseCommit = git(work, "rev-parse", "HEAD").trim();
  git(work, "switch", "-q", "-c", "moss/fix-totals");
  git(work, "config", "user.name", "Iara");
  git(work, "config", "user.email", "iara@northwind.example");
  return {
    remote,
    session: {
      conversationId: "chat_1",
      folderPath: work,
      workPath: work,
      isGit: true,
      worktree: false,
      baseBranch: "main",
      baseCommit,
      branch: "moss/fix-totals",
      runsOn: "this_computer",
      permissionMode: "ask",
      planFirst: false,
      scratch: false,
      deviceId: null,
      prNumber: null,
      prUrl: null,
      prDraft: null,
      turnStartedAt: null,
      turnFinishedAt: null,
      engine: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
  };
}

function approvals(answer: ApprovalDecision) {
  const asked: ApprovalRequest[] = [];
  const service = {
    request: async (request: ApprovalRequest) => {
      asked.push(request);
      return answer;
    },
    onChange: () => () => undefined,
  } as unknown as ApprovalService;
  return { service, asked };
}

async function settled(publisher: GitPublisher, id: string): Promise<GitJob> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const job = publisher.job(id);
    if (job && (job.stage === "done" || job.stage === "error")) return job;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("job did not finish");
}

describe("parseUnifiedDiff", () => {
  it("reads files, renames, numbers and counts", () => {
    const files = parseUnifiedDiff(
      [
        "diff --git a/src/totals.ts b/src/totals.ts",
        "index 1..2 100644",
        "--- a/src/totals.ts",
        "+++ b/src/totals.ts",
        "@@ -1,2 +1,3 @@ export",
        " export const total = 1;",
        "-export const tax = 2;",
        "+export const tax = 3;",
        "+export const fee = 1;",
        "diff --git a/old.ts b/new.ts",
        "similarity index 100%",
        "rename from old.ts",
        "rename to new.ts",
        "diff --git a/logo.png b/logo.png",
        "new file mode 100644",
        "Binary files /dev/null and b/logo.png differ",
      ].join("\n"),
    );
    expect(files.map((file) => [file.path, file.status, file.additions, file.deletions, file.binary])).toEqual([
      ["src/totals.ts", "modified", 2, 1, false],
      ["new.ts", "renamed", 0, 0, false],
      ["logo.png", "added", 0, 0, true],
    ]);
    expect(files[0]?.oldPath).toBeNull();
    expect(files[1]?.oldPath).toBe("old.ts");
    expect(files[0]?.hunks[0]?.lines).toEqual([
      { kind: "context", oldNumber: 1, newNumber: 1, text: "export const total = 1;" },
      { kind: "del", oldNumber: 2, newNumber: null, text: "export const tax = 2;" },
      { kind: "add", oldNumber: null, newNumber: 2, text: "export const tax = 3;" },
      { kind: "add", oldNumber: null, newNumber: 3, text: "export const fee = 1;" },
    ]);
  });
});

describe("sessionDiff", () => {
  it("compares the folder with the base commit, untracked files included", async () => {
    const { session } = repository();
    writeFileSync(join(session.workPath, "src", "totals.ts"), "export const total = 10;\nexport const tax = 2;\n");
    writeFileSync(join(session.workPath, "src", "fees.ts"), "export const fee = 1;\n");
    const diff = await sessionDiff(session);
    expect(diff.available).toBe(true);
    expect(diff.files.map((file) => [file.path, file.status, file.additions, file.deletions])).toEqual([
      ["src/fees.ts", "added", 1, 0],
      ["src/totals.ts", "modified", 1, 1],
    ]);
    expect(diff.uncommitted).toBe(2);
    expect(diff.ahead).toBe(0);
  });

  it("explains when there is nothing to compare with", async () => {
    const { session } = repository();
    expect((await sessionDiff({ ...session, isGit: false })).reason).toBe("not_git");
    expect((await sessionDiff({ ...session, baseCommit: null })).reason).toBe("no_base");
  });
});

describe("GitPublisher", () => {
  it("commits everything after the person allows it", async () => {
    const { session } = repository();
    writeFileSync(join(session.workPath, "src", "fees.ts"), "export const fee = 1;\n");
    const { service, asked } = approvals("allow_once");
    const publisher = new GitPublisher({ approvals: service, onPullRequest: async () => undefined });
    publisher.startCommit(session, "Add fees");
    const job = await settled(publisher, "chat_1");
    expect(job).toMatchObject({ stage: "done", error: null });
    expect(asked[0]).toMatchObject({
      kind: "command",
      message: { key: "code.approval.commit" },
    });
    expect(git(session.workPath, "log", "-1", "--format=%s").trim()).toBe("Add fees");
  });

  it("pushes the branch and opens a draft pull request only after approval", async () => {
    const { session, remote } = repository();
    writeFileSync(join(session.workPath, "src", "fees.ts"), "export const fee = 1;\n");
    const { service, asked } = approvals("allow_once");
    const calls: string[][] = [];
    const saved: unknown[] = [];
    const publisher = new GitPublisher({
      approvals: service,
      onPullRequest: async (_id, pr) => {
        saved.push(pr);
      },
      githubCli: () => "/usr/local/bin/gh",
      run: async (_file, args) => {
        calls.push(args);
        if (args[0] === "pr")
          return { code: 0, stdout: "https://github.com/northwind/billing-api/pull/42\n", stderr: "" };
        return { code: 0, stdout: "", stderr: "" };
      },
    });
    publisher.startPullRequest(session, { title: "Round totals once", body: "Why and how.", draft: true });
    const job = await settled(publisher, "chat_1");
    expect(job).toMatchObject({ stage: "done", pullRequest: { number: 42, draft: true } });
    expect(asked[0]).toMatchObject({
      kind: "publish",
      title: "Open a pull request?",
      message: { key: "code.approval.pullRequest" },
    });
    expect(git(remote, "log", "-1", "--format=%s", "moss/fix-totals").trim()).toBe("Round totals once");
    const create = calls.find((args) => args[0] === "pr");
    expect(create).toEqual(expect.arrayContaining(["--draft", "--base", "main", "--head", "moss/fix-totals"]));
    expect(saved).toEqual([{ number: 42, url: "https://github.com/northwind/billing-api/pull/42", draft: true }]);
  });

  it("does nothing when the person denies", async () => {
    const { session, remote } = repository();
    writeFileSync(join(session.workPath, "src", "fees.ts"), "export const fee = 1;\n");
    const { service } = approvals("deny");
    const publisher = new GitPublisher({
      approvals: service,
      onPullRequest: async () => undefined,
      githubCli: () => "/usr/local/bin/gh",
      run: async () => ({ code: 0, stdout: "", stderr: "" }),
    });
    publisher.startPullRequest(session, { title: "x", body: "", draft: true });
    expect(await settled(publisher, "chat_1")).toMatchObject({ stage: "error", error: "denied" });
    expect(git(session.workPath, "status", "--porcelain").trim()).toBe("?? src/fees.ts");
    expect(git(remote, "branch", "--list", "moss/fix-totals").trim()).toBe("");
  });

  it("says when the GitHub CLI is missing or signed out", async () => {
    const { session } = repository();
    const { service } = approvals("allow_once");
    const missing = new GitPublisher({
      approvals: service,
      onPullRequest: async () => undefined,
      githubCli: () => null,
    });
    missing.startPullRequest(session, { title: "x", body: "", draft: true });
    expect(await settled(missing, "chat_1")).toMatchObject({ error: "gh_missing" });
    const signedOut = new GitPublisher({
      approvals: service,
      onPullRequest: async () => undefined,
      githubCli: () => "/usr/local/bin/gh",
      run: async () => ({ code: 1, stdout: "", stderr: "not logged in" }),
    });
    signedOut.startPullRequest(session, { title: "x", body: "", draft: true });
    expect(await settled(signedOut, "chat_1")).toMatchObject({ error: "gh_signed_out" });
  });
});

describe("helpers", () => {
  it("reads repositories and pull request links", () => {
    expect(repositoryFromRemote("git@github.com:northwind/billing-api.git")).toBe("northwind/billing-api");
    expect(repositoryFromRemote("https://github.com/northwind/billing-api")).toBe("northwind/billing-api");
    expect(repositoryFromRemote("/tmp/remote.git")).toBeNull();
    expect(pullRequestFromUrl("Creating...\nhttps://github.com/northwind/billing-api/pull/7\n")).toEqual({
      number: 7,
      url: "https://github.com/northwind/billing-api/pull/7",
    });
  });
});

describe("summarizeChecks", () => {
  it("sums up the pull request checks", () => {
    expect(
      summarizeChecks({ state: "OPEN", statusCheckRollup: [{ conclusion: "SUCCESS" }, { conclusion: "SKIPPED" }] }),
    ).toBe("passing");
    expect(
      summarizeChecks({ state: "OPEN", statusCheckRollup: [{ conclusion: "SUCCESS" }, { conclusion: "FAILURE" }] }),
    ).toBe("failing");
    expect(summarizeChecks({ state: "OPEN", statusCheckRollup: [{ status: "IN_PROGRESS", conclusion: null }] })).toBe(
      "running",
    );
    expect(summarizeChecks({ state: "MERGED", statusCheckRollup: [] })).toBe("merged");
    expect(summarizeChecks({ state: "OPEN", statusCheckRollup: [] })).toBeNull();
    expect(summarizeChecks("nonsense")).toBeNull();
  });
});
