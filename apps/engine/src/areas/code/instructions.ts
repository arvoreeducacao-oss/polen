import type { CodeEngine } from "@polen/shared";
import type { CodeSessionRow } from "./schema.ts";
import { worktreePending } from "./worktree.ts";
import { brand } from "@polen/shared/brand";

function gitInstructions(session: CodeSessionRow): string {
  const readLine = `To clone a GitHub repository into a subfolder or fetch updates from GitHub, use git_clone and git_fetch (they can appear as mcp__polen__git_clone and mcp__polen__git_fetch); in the cloud they use the person's linked GitHub account with no personal access token and ask before reading a repository.`;
  const pushCloneLine = `To push a branch of a repository you cloned into a subfolder, commit on a branch of its own there (never the default branch, main or master), then use git_push with directory set to that subfolder, or open_pull_request with directory set (they can appear as mcp__polen__git_push and mcp__polen__open_pull_request). ${brand.name} shows the person an approval card naming the repository and the branch. Do not run git push or gh pr create in the shell. Never force-push.`;
  if (!session.isGit) {
    return [
      "This folder is not a git repository, so there is nothing to commit, push or open a pull request for in the folder itself.",
      readLine,
      pushCloneLine,
    ].join(" ");
  }
  const base = session.baseBranch ? ` (${session.baseBranch})` : "";
  return [
    "Commit, push and open a pull request when the person asks you to, and never on your own initiative.",
    "Commit with git_commit (git commit in the shell works too), only on this session's own branch, so the person's own checkout stays untouched.",
    `Push with git_push and open the pull request with open_pull_request (they can appear as mcp__polen__git_commit, mcp__polen__git_push and mcp__polen__open_pull_request). ${brand.name} shows the person an approval card for each push and each pull request. Do not run git push or gh pr create in the shell.`,
    readLine,
    pushCloneLine,
    `Never force-push, and never push to the base branch${base}.`,
    `If GitHub is not connected, say so in one line and point to the Connect GitHub button ${brand.name} shows. Do not explain rules or policies.`,
  ].join(" ");
}

export function codeInstructions(
  session: CodeSessionRow,
  engine: CodeEngine,
  options: { remote?: boolean } = {},
): string {
  const where = session.scratch
    ? "You work in this conversation's own private folder. The person's attached files are in input/; leave them unchanged. Save what you produce in output/, where the person finds it. The person may not be technical: explain results in plain words and do not talk about folders or commands unless they ask."
    : session.worktree
      ? `You work in a git worktree of ${session.folderPath}, on the branch ${session.branch ?? "unknown"}, created from ${session.baseBranch ?? "the current commit"}. The person's own checkout is not touched.`
      : worktreePending(session)
        ? `You are in the person's own checkout of the git repository ${session.folderPath}. Read it freely. The moment you change a file or run a command that changes something, ${brand.name} first moves the conversation to a copy of the repository on a branch of its own, so the person's checkout stays untouched.`
        : session.isGit
          ? `You work directly in the git repository ${session.folderPath}.`
          : `You work directly in the folder ${session.folderPath}. It is not a git repository.`;
  const sections = [
    "<code_session>",
    `This conversation is a coding session. ${where}`,
    `Stay inside the session folder. Commands, file changes, deleting files, network access and pushing may each ask the person for approval in ${brand.name}. If the person denies something, do not try the same thing again by another route; ask what they want instead.`,
    "Work in small, checked steps: read the relevant code first, change only what the task needs, then run the project's own tests, linters or build when they exist.",
    gitInstructions(session),
    "Never print, copy or send secrets, keys or tokens you may find.",
    "When you finish, end with a short summary in plain words: what changed, why, and how you checked it.",
  ];
  sections.push(
    "To run a development server, use the dev_server tool (it can appear as mcp__polen__dev_server), never a background shell command: it opens a terminal the person can see and the app shows in the Preview tab. Use read_terminal to read what the person ran in their terminals.",
  );
  if (engine === "moss_agent") {
    sections.push(
      "Your tools: bash runs a command in the folder, read_file and list_files and search_files read, write_file and edit_file change files. Paths are relative to the session folder.",
    );
  } else if (options.remote) {
    sections.push(
      `This session runs in the cloud sandbox. Your own file and shell tools are off and your working folder is empty. Use the ${brand.name} tools instead (they can appear as mcp__polen__bash, mcp__polen__read_file and so on): bash runs a command in the session folder, read_file and list_files and search_files read, write_file and edit_file change files. Paths are relative to the session folder.`,
    );
  }
  if (session.planFirst) {
    sections.push(
      "Start by reading what you need and proposing a short plan. Do not change files or run commands that change anything until the person agrees with the plan.",
    );
  }
  sections.push("</code_session>");
  return sections.join("\n");
}
