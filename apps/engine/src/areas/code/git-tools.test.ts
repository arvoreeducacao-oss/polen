import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ApprovalDecision, CodeEngine } from "@polen/shared";
import type { ApprovalRequest, ApprovalService } from "../../approvals/service.ts";
import type { ToolHandler } from "../../chat/turn-runner.ts";
import { AgentConsole } from "./agent-console.ts";
import { agentTools } from "./agent-tools.ts";
import { judgePermission } from "./engines/permission-tool.ts";
import { CodeGate } from "./gate.ts";
import { gitTools } from "./git-tools.ts";
import { codeInstructions } from "./instructions.ts";
import { shellPublishing } from "./policy.ts";
import { GitPublisher } from "./publish.ts";
import type { CodeSessionRow } from "./schema.ts";

const folders: string[] = [];

afterEach(() => {
  for (const path of folders.splice(0)) rmSync(path, { recursive: true, force: true });
});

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
  const base = realpathSync(mkdtempSync(join(tmpdir(), "polen-git-tools-")));
  folders.push(base);
  const remote = join(base, "remote.git");
  git(base, "init", "-q", "--bare", "-b", "main", remote);
  const work = join(base, "work");
  mkdirSync(join(work, "src"), { recursive: true });
  writeFileSync(join(work, "src", "totals.ts"), "export const total = 1;\n");
  git(work, "init", "-q", "-b", "main");
  git(work, "config", "user.name", "Iara");
  git(work, "config", "user.email", "iara@northwind.example");
  git(work, "add", ".");
  git(work, "commit", "-q", "-m", "start");
  git(work, "remote", "add", "origin", remote);
  git(work, "push", "-q", "origin", "main");
  const baseCommit = git(work, "rev-parse", "HEAD").trim();
  git(work, "switch", "-q", "-c", "moss/fix-totals");
  return {
    remote,
    session: {
      conversationId: "chat_1",
      folderPath: work,
      workPath: work,
      isGit: true,
      worktree: true,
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
      engine: "moss_agent",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
  };
}

function approvals(answer: ApprovalDecision = "allow_once") {
  const asked: ApprovalRequest[] = [];
  const service = {
    request: async (request: ApprovalRequest) => {
      asked.push(request);
      return answer;
    },
    onChange: () => () => undefined,
    companyRequires: async () => false,
  } as unknown as ApprovalService;
  return { service, asked };
}

function tools(
  session: CodeSessionRow,
  options: { answer?: ApprovalDecision; gh?: string | null; created?: string } = {},
) {
  const { service, asked } = approvals(options.answer);
  const commands: string[][] = [];
  const opened: unknown[] = [];
  const publisher = new GitPublisher({
    approvals: service,
    githubCli: () => (options.gh === undefined ? "/usr/local/bin/gh" : options.gh),
    run: async (_file, args) => {
      commands.push(args);
      if (args[0] === "pr") return { code: 0, stdout: options.created ?? "", stderr: "" };
      return { code: 0, stdout: "", stderr: "" };
    },
    onPullRequest: async (_id, pr) => {
      opened.push(pr);
    },
  });
  const handlers = gitTools({ session: async () => session, publisher });
  const run = (name: string, input: unknown) => {
    const tool = handlers.find((candidate: ToolHandler) => candidate.definition.name === name);
    if (!tool) throw new Error(name);
    return tool.run(input, { conversationId: "chat_1", signal: new AbortController().signal });
  };
  return { run, asked, commands, opened };
}

describe("code instructions about git", () => {
  const { session } = repository();

  it("tell every engine to commit, push and open the pull request when asked, through the Pólen tools", () => {
    for (const engine of ["moss_agent", "claude_code", "codex"] as CodeEngine[]) {
      const text = codeInstructions(session, engine);
      expect(text).toContain("Commit, push and open a pull request when the person asks you to");
      expect(text).toContain("never on your own initiative");
      expect(text).toContain("mcp__polen__git_push");
      expect(text).toContain("mcp__polen__open_pull_request");
      expect(text).toContain("mcp__polen__git_clone");
      expect(text).toContain("mcp__polen__git_fetch");
      expect(text).toContain("approval card for each push and each pull request");
      expect(text).toContain("Never force-push, and never push to the base branch (main)");
      expect(text).toContain("the person's own checkout stays untouched");
      expect(text).toContain("Connect GitHub button");
      expect(text).not.toContain("Do not commit, push or open pull requests yourself");
    }
  });

  it("leave git out of a folder that is not a repository", () => {
    const text = codeInstructions({ ...session, isGit: false, worktree: false, branch: null }, "moss_agent");
    expect(text).toContain("not a git repository, so there is nothing to commit");
    expect(text).toContain("mcp__polen__git_clone");
    expect(text).toContain("mcp__polen__git_fetch");
    expect(text).toContain("git_push with directory set to that subfolder");
    expect(text).toContain("approval card naming the repository and the branch");
    expect(text).not.toContain("Push with git_push and open the pull request");
  });
});

describe("git tools for the agent", () => {
  it("commit on the session's own branch without an approval card", async () => {
    const { session } = repository();
    writeFileSync(join(session.workPath, "src", "fees.ts"), "export const fee = 1;\n");
    const { run, asked } = tools(session);
    const result = await run("git_commit", { message: "Add fees" });
    expect(result.isError).toBe(false);
    expect(result.output).toMatch(/^Committed [0-9a-f]{7,} on moss\/fix-totals\.$/);
    expect(asked).toEqual([]);
    expect(git(session.workPath, "log", "-1", "--format=%s").trim()).toBe("Add fees");
  });

  it("leave the person's own checkout and a switched branch alone", async () => {
    const { session } = repository();
    writeFileSync(join(session.workPath, "src", "fees.ts"), "export const fee = 1;\n");
    const pending = tools({ ...session, worktree: false, baseCommit: null, branch: null });
    expect(await pending.run("git_commit", { message: "Add fees" })).toMatchObject({ isError: true });
    expect(await pending.run("git_push", {})).toMatchObject({ isError: true });
    git(session.workPath, "switch", "-q", "main");
    const switched = tools(session);
    const result = await switched.run("git_commit", { message: "Add fees" });
    expect(result.isError).toBe(true);
    expect(result.output).toContain("git switch moss/fix-totals");
    expect(git(session.workPath, "log", "-1", "--format=%s").trim()).toBe("start");
    expect(pending.asked).toEqual([]);
    expect(switched.asked).toEqual([]);
  });

  it("push the session's branch only after the push card", async () => {
    const { session, remote } = repository();
    writeFileSync(join(session.workPath, "src", "fees.ts"), "export const fee = 1;\n");
    const { run, asked } = tools(session);
    await run("git_commit", { message: "Add fees" });
    const result = await run("git_push", {});
    expect(result.isError).toBe(false);
    expect(result.output).toContain("Pushed moss/fix-totals at");
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({
      kind: "publish",
      title: "Push this branch?",
      message: { key: "code.approval.push" },
    });
    expect(asked[0]?.detail).toContain("Push moss/fix-totals to");
    expect(git(remote, "log", "-1", "--format=%s", "moss/fix-totals").trim()).toBe("Add fees");
    expect(git(remote, "log", "-1", "--format=%s", "main").trim()).toBe("start");
  });

  it("send nothing when the person denies the push", async () => {
    const { session, remote } = repository();
    writeFileSync(join(session.workPath, "src", "fees.ts"), "export const fee = 1;\n");
    const { run, asked } = tools(session, { answer: "deny" });
    await run("git_commit", { message: "Add fees" });
    const result = await run("git_push", {});
    expect(result).toMatchObject({ isError: true });
    expect(result.output).toContain("The person denied this");
    expect(asked).toHaveLength(1);
    expect(git(remote, "branch", "--list", "moss/fix-totals").trim()).toBe("");
  });

  it("refuse to push or open a pull request into the base branch, before any card", async () => {
    const { session, remote } = repository();
    git(session.workPath, "switch", "-q", "main");
    writeFileSync(join(session.workPath, "src", "fees.ts"), "export const fee = 1;\n");
    const onBase = tools({ ...session, branch: "main" });
    const pushed = await onBase.run("git_push", {});
    expect(pushed.isError).toBe(true);
    expect(pushed.output).toContain("never pushes to the base branch");
    git(session.workPath, "switch", "-q", "moss/fix-totals");
    const intoItself = tools(session);
    const opened = await intoItself.run("open_pull_request", { title: "Add fees", base: "moss/fix-totals" });
    expect(opened.isError).toBe(true);
    expect(opened.output).toContain("never pushes to the base branch");
    expect(onBase.asked).toEqual([]);
    expect(intoItself.asked).toEqual([]);
    expect(git(remote, "log", "-1", "--format=%s", "main").trim()).toBe("start");
  });

  it("open the pull request after one card, return its link and keep it on the session", async () => {
    const { session, remote } = repository();
    writeFileSync(join(session.workPath, "src", "fees.ts"), "export const fee = 1;\n");
    const { run, asked, commands, opened } = tools(session, {
      created: "https://github.com/northwind/billing-api/pull/42\n",
    });
    const result = await run("open_pull_request", { title: "Add fees", body: "Why and how.", base: "release" });
    expect(result).toEqual({
      output: "Opened pull request #42: https://github.com/northwind/billing-api/pull/42",
      isError: false,
    });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ kind: "publish", message: { key: "code.approval.pullRequest" } });
    expect(asked[0]?.detail).toContain("pull request into release");
    const create = commands.find((args) => args[0] === "pr");
    expect(create).toEqual(expect.arrayContaining(["--base", "release", "--head", "moss/fix-totals"]));
    expect(create).not.toContain("--draft");
    expect(opened).toEqual([{ number: 42, url: "https://github.com/northwind/billing-api/pull/42", draft: false }]);
    expect(git(remote, "log", "-1", "--format=%s", "moss/fix-totals").trim()).toBe("Add fees");
  });

  it("point to the pull request the conversation already has instead of opening another", async () => {
    const { session } = repository();
    const { run, asked } = tools({ ...session, prNumber: 7, prUrl: "https://github.com/northwind/billing-api/pull/7" });
    const result = await run("open_pull_request", { title: "Add fees" });
    expect(result.isError).toBe(false);
    expect(result.output).toContain("already has pull request #7");
    expect(asked).toEqual([]);
  });

  it("say in one line when the GitHub CLI is missing", async () => {
    const { session } = repository();
    const { run, asked } = tools(session, { gh: null });
    const result = await run("open_pull_request", { title: "Add fees" });
    expect(result.isError).toBe(true);
    expect(result.output).toContain("GitHub CLI (gh) is not installed");
    expect(asked).toEqual([]);
  });
});

describe("pushing from the shell", () => {
  it("recognizes git push and gh pr create, however they are wrapped", () => {
    expect(shellPublishing("git push --force origin moss/fix-totals")).toBe("git_push");
    expect(shellPublishing("git -C . push -u origin HEAD")).toBe("git_push");
    expect(shellPublishing("npm test && env CI=1 git push origin main")).toBe("git_push");
    expect(shellPublishing("gh pr create --fill")).toBe("pull_request");
    expect(shellPublishing("gh -R northwind/billing-api pr create")).toBe("pull_request");
    expect(shellPublishing("gh pr view 7")).toBeNull();
    expect(shellPublishing("git status && git log -1")).toBeNull();
  });

  it("refuses a force-push or a push to the base branch from the agent's shell, without a card", async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "polen-shell-push-")));
    folders.push(base);
    const { service, asked } = approvals();
    const handlers = agentTools({
      gate: new CodeGate(service),
      console: new AgentConsole(),
      session: async () => ({ id: "chat_1", workPath: base, folderName: "repo", isGit: true, permissionMode: "auto" }),
    });
    const bash = handlers.find((tool) => tool.definition.name === "bash");
    for (const command of ["git push --force origin moss/fix-totals", "git push origin HEAD:main"]) {
      const result = await bash?.run({ command }, { conversationId: "chat_1", signal: new AbortController().signal });
      expect(result?.isError).toBe(true);
      expect(result?.output).toContain("use the git_push tool");
      expect(result?.output).toContain("Never force-push");
    }
    expect(asked).toEqual([]);
  });

  it("refuses Claude Code's own git push and gh pr create, and lets the Pólen tools through", async () => {
    const { session } = repository();
    const { service, asked } = approvals();
    const gate = new CodeGate(service);
    const judge = (toolName: string, toolInput: Record<string, unknown>) =>
      judgePermission({ session, gate, toolName, toolInput, signal: new AbortController().signal });
    const push = await judge("Bash", { command: "git push -f origin main" });
    expect(push).toMatchObject({ allow: false });
    expect(push.allow ? "" : push.message).toContain("mcp__polen__git_push");
    const pullRequest = await judge("Bash", { command: "gh pr create --title x --body y" });
    expect(pullRequest.allow ? "" : pullRequest.message).toContain("mcp__polen__open_pull_request");
    expect(await judge("mcp__polen__git_push", {})).toEqual({ allow: true });
    expect(await judge("mcp__polen__git_clone", { repository: "northwind/billing-api" })).toEqual({ allow: true });
    expect(await judge("mcp__polen__git_fetch", {})).toEqual({ allow: true });
    expect(await judge("mcp__moss__git_push", {})).toEqual({ allow: true });
    expect(asked).toEqual([]);
  });
});
