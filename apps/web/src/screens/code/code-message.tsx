import {
  ArrowSquareOutIcon,
  BrowserIcon,
  CaretRightIcon,
  CircleNotchIcon,
  FileTextIcon,
  FilmStripIcon,
  FolderSimpleDashedIcon,
  GitBranchIcon,
  GitCommitIcon,
  GitPullRequestIcon,
  GlobeHemisphereWestIcon,
  GlobeSimpleIcon,
  HandIcon,
  ListIcon,
  LockSimpleIcon,
  PencilSimpleIcon,
  ProhibitIcon,
  TerminalIcon,
  WarningCircleIcon,
  WrenchIcon,
} from "@phosphor-icons/react";
import { SearchIcon } from "../../components/icons.tsx";
import { useState, type ReactNode } from "react";
import {
  bridgeToolName,
  type CodeSession,
  lineDiffCounts,
  type Message,
  stripAnsi,
  type ToolPart,
} from "@polen/shared";
import type { MessageKey, PluralKey } from "@polen/shared/i18n";
import {
  AnswerText,
  ContextFullNotice,
  MessageTime,
  StepLimitNotice,
  Working,
} from "../../components/message-view.tsx";
import { Collapse } from "../../components/motion.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import { HiddenCount, HiddenText, hiddenCountOf, plainHiddenText } from "../personalize/vault/hidden-text.tsx";
import { secretToolTitle } from "../personalize/vault/tool-title.ts";
import { browserToolTitle, isBrowserTool } from "./browser-tool-title.ts";
import { GitHubConnect, useGitHubStatus } from "./github-connect.tsx";
import { messageBlocks } from "./message-blocks.ts";
import { runningArtifactVersion } from "../../lib/work-timeline.ts";
import { ArtifactPlace } from "../drive/artifact-place.tsx";
import { ArtifactCard } from "../work/artifacts/artifact-card.tsx";
import { ScreensCard } from "../work/screens-panel.tsx";

type ToolKind =
  | "read"
  | "search"
  | "list"
  | "edit"
  | "write"
  | "command"
  | "web"
  | "server"
  | "terminal"
  | "commit"
  | "push"
  | "pull_request"
  | "clone"
  | "fetch"
  | "folder"
  | "video_guide"
  | "video_preview"
  | "video"
  | "browser"
  | "other";

const kindByName: Record<string, ToolKind> = {
  read_file: "read",
  read: "read",
  notebookread: "read",
  search_files: "search",
  grep: "search",
  glob: "search",
  list_files: "list",
  ls: "list",
  edit_file: "edit",
  edit: "edit",
  multiedit: "edit",
  notebookedit: "edit",
  file_change: "edit",
  write_file: "write",
  write: "write",
  bash: "command",
  command_execution: "command",
  local_shell_call: "command",
  webfetch: "web",
  websearch: "web",
  web_search: "web",
  web_fetch: "web",
  dev_server: "server",
  read_terminal: "terminal",
  git_commit: "commit",
  git_push: "push",
  open_pull_request: "pull_request",
  git_clone: "clone",
  git_fetch: "fetch",
  start_code_work: "folder",
  video_guide: "video_guide",
  video_page_guide: "video_guide",
  preview_video: "video_preview",
  make_video: "video",
};

function pullRequestLink(output: string | null): string | null {
  return /https:\/\/\S+\/pull\/\d+/.exec(output ?? "")?.[0] ?? null;
}

export function toolKind(part: ToolPart): ToolKind {
  if (isBrowserTool(part)) return "browser";
  return kindByName[bridgeToolName(part.name).toLowerCase()] ?? "other";
}

function field(input: unknown, ...names: string[]): string | null {
  if (!input || typeof input !== "object") return null;
  for (const name of names) {
    const value = (input as Record<string, unknown>)[name];
    if (typeof value === "string" && value) return value;
  }
  return null;
}

function shortPath(path: string): string {
  const marker = path.indexOf("/worktrees/");
  const trimmed =
    marker >= 0
      ? path
          .slice(marker + 11)
          .split("/")
          .slice(1)
          .join("/")
      : path;
  return trimmed || path;
}

function baseName(path: string): string {
  return path.split("/").pop() ?? path;
}

function counts(part: ToolPart): { additions: number; deletions: number } | null {
  const fromOutput = /\(\+(\d+) -(\d+)\)/.exec(part.output ?? "");
  if (fromOutput) return { additions: Number(fromOutput[1]), deletions: Number(fromOutput[2]) };
  const before = field(part.input, "old_string");
  const after = field(part.input, "new_string");
  if (before !== null && after !== null) return lineDiffCounts(before, after);
  const content = field(part.input, "content");
  if (content !== null) return lineDiffCounts("", content);
  return null;
}

function commandSummary(
  output: string | null,
  t: (key: MessageKey, vars?: Record<string, string | number>) => string,
  plural: (key: PluralKey, count: number, vars?: Record<string, string | number>) => string,
) {
  if (!output) return null;
  const lines = stripAnsi(plainHiddenText(output, t("vault.hidden.masked")))
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("Exit code:"));
  const passed = lines.map((line) => /^#\s*pass\s+(\d+)/i.exec(line)?.[1]).find(Boolean);
  const failed = lines.map((line) => /^#\s*fail\s+(\d+)/i.exec(line)?.[1]).find(Boolean);
  if (passed !== undefined) {
    return failed && failed !== "0"
      ? t("code.step.passedFailed", { passed, failed })
      : plural("code.step.passed", Number(passed));
  }
  const summary = [...lines].reverse().find((line) => /\b\d+\s+(passed|failed|passing|failing)\b/i.test(line));
  const last = summary ?? lines[lines.length - 1];
  return last ? (last.length > 80 ? `${last.slice(0, 80)}…` : last) : null;
}

function StatusIcon({ part, icon }: { part: ToolPart; icon: ReactNode }) {
  if (part.status === "running") return <CircleNotchIcon size={15} className="spin accent" />;
  if (part.status === "waiting_approval") return <HandIcon size={15} className="accent" />;
  if (part.status === "denied") return <ProhibitIcon size={15} />;
  if (part.status === "error") return <WarningCircleIcon size={15} style={{ color: "var(--del-ink)" }} />;
  return <>{icon}</>;
}

function Counts({ value }: { value: { additions: number; deletions: number } | null }) {
  if (!value) return null;
  return (
    <>
      <span className="accent mono code-count">+{value.additions}</span>
      <span className="mono code-count code-del">-{value.deletions}</span>
    </>
  );
}

function Step({ part, children, icon }: { part: ToolPart; children: ReactNode; icon: ReactNode }) {
  const [open, setOpen] = useState(false);
  const hasOutput = Boolean(part.output);
  return (
    <>
      <button
        type="button"
        className="step code-step"
        aria-expanded={hasOutput ? open : undefined}
        disabled={!hasOutput}
        onClick={() => setOpen((value) => !value)}
      >
        <StatusIcon part={part} icon={icon} />
        {children}
        {hasOutput ? <CaretRightIcon size={12} className={`faint caret${open ? "" : " code-step-caret"}`} /> : null}
      </button>
      {part.output ? (
        <Collapse open={open}>
          <pre className="code-step-output">
            <HiddenText text={part.output} variant="output" />
          </pre>
        </Collapse>
      ) : null}
      <HiddenCount count={hiddenCountOf([part.output])} />
    </>
  );
}

function ReadGroup({ parts }: { parts: ToolPart[] }) {
  const { t, plural } = useI18n();
  const [open, setOpen] = useState(false);
  const names = parts.map((part) => baseName(shortPath(field(part.input, "path", "file_path", "notebook_path") ?? "")));
  const running = parts.some((part) => part.status === "running");
  const listed = names.slice(0, 2).join(", ") + (names.length > 2 ? `, +${names.length - 2}` : "");
  if (parts.length === 1 && parts[0]) {
    const part = parts[0];
    return (
      <Step part={part} icon={<FileTextIcon size={15} />}>
        <b>{t("code.step.read")}</b>
        <span className="code-ellipsis">
          {shortPath(field(part.input, "path", "file_path", "notebook_path") ?? "")}
        </span>
      </Step>
    );
  }
  return (
    <>
      <button type="button" className="step code-step" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        {running ? <CircleNotchIcon size={15} className="spin accent" /> : <FileTextIcon size={15} />}
        <b>{t("code.step.read")}</b>
        {plural("code.step.files", parts.length)}
        <span className="faint code-ellipsis">{listed}</span>
      </button>
      <Collapse open={open}>
        {parts.map((part) => (
          <div key={part.id} className="step code-step code-step-child">
            <span className="mono code-ellipsis">{shortPath(field(part.input, "path", "file_path") ?? "")}</span>
          </div>
        ))}
      </Collapse>
    </>
  );
}

function ToolStep({ part }: { part: ToolPart }) {
  const { t, plural } = useI18n();
  const kind = toolKind(part);
  const path = shortPath(field(part.input, "path", "file_path", "notebook_path") ?? part.title ?? "");
  switch (kind) {
    case "search": {
      const pattern = field(part.input, "pattern", "query") ?? part.title ?? "";
      const where = field(part.input, "path", "glob");
      return (
        <Step part={part} icon={<SearchIcon size={15} />}>
          <b>{t("code.step.searched")}</b>
          <span className="code-ellipsis">
            {t("code.step.searchedFor", { pattern })}
            {where ? ` ${t("code.step.in", { where: shortPath(where) })}` : ""}
          </span>
        </Step>
      );
    }
    case "list":
      return (
        <Step part={part} icon={<ListIcon size={15} />}>
          <b>{t("code.step.listed")}</b>
          <span className="code-ellipsis">{path || "."}</span>
        </Step>
      );
    case "edit":
    case "write":
      return (
        <Step part={part} icon={<PencilSimpleIcon size={15} />}>
          <b>
            {kind === "write" && (part.output ?? "").startsWith("Created")
              ? t("code.step.created")
              : t("code.step.edited")}
          </b>
          <span className="code-ellipsis">{path}</span>
          <Counts value={counts(part)} />
        </Step>
      );
    case "command": {
      const command = field(part.input, "command") ?? part.title ?? "";
      const tail = part.status === "denied" ? t("code.step.denied") : commandSummary(part.output, t, plural);
      return (
        <Step part={part} icon={<TerminalIcon size={15} />}>
          <b>{part.status === "running" ? t("code.step.running") : t("code.step.ran")}</b>
          <code className="code-ellipsis code-step-command">{command}</code>
          {tail ? (
            <span className={`code-ellipsis ${part.status === "error" ? "code-del" : "faint"}`}>{tail}</span>
          ) : null}
        </Step>
      );
    }
    case "server":
      return (
        <Step part={part} icon={<BrowserIcon size={15} />}>
          <b>{t("code.step.server")}</b>
          <code className="code-ellipsis code-step-command">{field(part.input, "command") ?? ""}</code>
        </Step>
      );
    case "terminal":
      return (
        <Step part={part} icon={<TerminalIcon size={15} />}>
          <b>{t("code.step.terminal")}</b>
        </Step>
      );
    case "commit":
      return (
        <Step part={part} icon={<GitCommitIcon size={15} />}>
          <b>{part.status === "done" ? t("code.step.committed") : t("code.step.commit")}</b>
          <span className="code-ellipsis">{field(part.input, "message") ?? ""}</span>
        </Step>
      );
    case "push":
      return (
        <Step part={part} icon={<GitBranchIcon size={15} />}>
          <b>{part.status === "done" ? t("code.step.pushed") : t("code.step.push")}</b>
        </Step>
      );
    case "pull_request":
      return (
        <Step part={part} icon={<GitPullRequestIcon size={15} />}>
          <b>{part.status === "done" ? t("code.step.pullRequest") : t("code.step.pullRequestPending")}</b>
          <span className="code-ellipsis">{field(part.input, "title") ?? ""}</span>
        </Step>
      );
    case "clone":
      return (
        <Step part={part} icon={<GitBranchIcon size={15} />}>
          <b>{part.status === "done" ? t("code.step.cloned") : t("code.step.clone")}</b>
          <span className="code-ellipsis">{field(part.input, "repository") ?? ""}</span>
        </Step>
      );
    case "fetch":
      return (
        <Step part={part} icon={<GitBranchIcon size={15} />}>
          <b>{part.status === "done" ? t("code.step.fetched") : t("code.step.fetch")}</b>
          <span className="code-ellipsis">{field(part.input, "directory", "remote") ?? ""}</span>
        </Step>
      );
    case "folder":
      return (
        <Step part={part} icon={<FolderSimpleDashedIcon size={15} />}>
          <b>{t("code.step.openedFolder")}</b>
          <span className="code-ellipsis">{field(part.input, "reason") ?? ""}</span>
        </Step>
      );
    case "video_guide":
      return (
        <Step part={part} icon={<FilmStripIcon size={15} />}>
          <b>{t("code.step.videoGuide")}</b>
        </Step>
      );
    case "video_preview":
      return (
        <Step part={part} icon={<FilmStripIcon size={15} />}>
          <b>{part.status === "running" ? t("code.step.videoPreviewing") : t("code.step.videoPreviewed")}</b>
        </Step>
      );
    case "video":
      return (
        <Step part={part} icon={<FilmStripIcon size={15} />}>
          <b>
            {part.status === "running"
              ? t("code.step.videoMaking")
              : part.status === "done"
                ? t("code.step.videoMade")
                : t("code.step.videoNotMade")}
          </b>
          <span className="code-ellipsis">{field(part.input, "name") ?? ""}</span>
        </Step>
      );
    case "browser": {
      const title = browserToolTitle(part, t);
      return (
        <Step part={part} icon={<GlobeSimpleIcon size={15} />}>
          <b>{title?.verb ?? ""}</b>
          <span className="code-ellipsis">{title?.detail ?? ""}</span>
        </Step>
      );
    }
    case "web":
      return (
        <Step part={part} icon={<GlobeHemisphereWestIcon size={15} />}>
          <b>{t("code.step.web")}</b>
          <span className="code-ellipsis">{field(part.input, "url", "query") ?? part.title ?? ""}</span>
        </Step>
      );
    default: {
      const secret = secretToolTitle(part, t);
      if (secret)
        return (
          <Step part={part} icon={<LockSimpleIcon size={15} weight="fill" className="wt-icon-vault" />}>
            <b>{secret.verb}</b>
            <code className="code-ellipsis secret-name">{secret.detail}</code>
          </Step>
        );
      return (
        <Step part={part} icon={<WrenchIcon size={15} />}>
          <b>{part.label ?? bridgeToolName(part.name)}</b>
          <span className="code-ellipsis">{part.title ?? ""}</span>
        </Step>
      );
    }
  }
}

function PublishFollowUp({ part, session }: { part: ToolPart; session: CodeSession | undefined }) {
  const { t } = useI18n();
  const kind = toolKind(part);
  const usesGitHub = kind === "push" || kind === "pull_request" || kind === "clone" || kind === "fetch";
  const cloud = session?.runsOn === "cloud";
  const github = useGitHubStatus(usesGitHub && cloud && part.status === "error");
  if (kind === "pull_request" && part.status === "done") {
    const url = session?.pullRequest?.url ?? pullRequestLink(part.output);
    if (!url) return null;
    return (
      <a className="btn sm code-step-link" data-el="step-pr-link" href={url} target="_blank" rel="noopener noreferrer">
        <ArrowSquareOutIcon size={14} />
        {t("code.git.openOnGithub")}
      </a>
    );
  }
  if (usesGitHub && part.status === "error" && github.data && !github.data.connected) {
    return <GitHubConnect status={github.data} />;
  }
  return null;
}

function ToolBlock({
  parts: raw,
  live,
  session,
}: {
  parts: ToolPart[];
  live: boolean;
  session: CodeSession | undefined;
}) {
  const parts = live
    ? raw
    : raw.map((part) => (part.status === "running" ? { ...part, status: "error" as const } : part));
  const rows: ReactNode[] = [];
  let reads: ToolPart[] = [];
  const flush = () => {
    if (reads.length) rows.push(<ReadGroup key={reads[0]?.id} parts={reads} />);
    reads = [];
  };
  for (const part of parts) {
    if (toolKind(part) === "read") {
      reads.push(part);
      continue;
    }
    flush();
    rows.push(<ToolStep key={part.id} part={part} />);
    const kind = toolKind(part);
    if (kind === "push" || kind === "pull_request" || kind === "clone" || kind === "fetch") {
      rows.push(<PublishFollowUp key={`${part.id}-follow-up`} part={part} session={session} />);
    }
  }
  flush();
  return <div className="steps">{rows}</div>;
}

function Reasoning({ text, live }: { text: string; live: boolean }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="step step-toggle" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <CaretRightIcon size={14} className="caret" />
        {live ? <span className="shimmer-text">{t("chat.thinking")}</span> : t("chat.thoughtFor")}
      </button>
      <Collapse open={open}>
        <div className="reasoning">{text}</div>
      </Collapse>
    </>
  );
}

export function CodeAssistantMessage({
  message,
  session,
  errorShownBelow = false,
}: {
  message: Message;
  session?: CodeSession;
  errorShownBelow?: boolean;
}) {
  const { t } = useI18n();
  const streaming = message.status === "streaming";
  const blocks = messageBlocks(message.parts);
  const lastIndex = message.parts.length - 1;
  return (
    <div className="msg-a code-msg" aria-busy={streaming}>
      {blocks.map((block, position) => {
        if (block.type === "tools")
          return <ToolBlock key={`tools-${position}`} parts={block.parts} live={streaming} session={session} />;
        if (block.type === "reasoning")
          return (
            <Reasoning
              key={`reasoning-${position}`}
              text={block.text}
              live={streaming && position === blocks.length - 1}
            />
          );
        if (block.type === "artifact") {
          const { artifact } = block;
          const changing = streaming ? runningArtifactVersion(message.parts, artifact.artifactId) : null;
          return (
            <ArtifactCard
              key={`artifact:${artifact.artifactId}`}
              artifactId={artifact.artifactId}
              version={changing ?? artifact.version}
              title={artifact.title}
              kind={artifact.kind}
              edits={artifact.edits}
              live={changing !== null}
              place={<ArtifactPlace artifactId={artifact.artifactId} />}
            />
          );
        }
        if (block.type === "screens")
          return <ScreensCard key={`screens:${block.part.itemId}`} part={block.part} live={streaming} />;
        if (block.type === "notice") {
          if (block.part.code === "step_limit") return <StepLimitNotice key={`notice-${position}`} />;
          if (block.part.code === "context_full") return <ContextFullNotice key={`notice-${position}`} />;
          if (block.part.code === "refused")
            return (
              <div key={`notice-${position}`} className="notice" style={{ margin: "4px 0 12px" }}>
                <ProhibitIcon size={18} />
                <div className="nx">{t("chat.refused")}</div>
              </div>
            );
          return null;
        }
        return (
          <AnswerText key={`text-${block.index}`} text={block.text} live={streaming && block.index === lastIndex} />
        );
      })}
      {streaming && blocks.length === 0 ? <Working label={t("chat.thinking")} /> : null}
      {message.status === "error" && !errorShownBelow ? (
        <div className="notice error" style={{ margin: "4px 0 8px" }}>
          <WarningCircleIcon size={18} />
          <div className="nx">{t(`chatError.${message.errorCode ?? "unknown"}` as MessageKey)}</div>
        </div>
      ) : null}
      {message.status === "stopped" ? (
        <div className="faint" style={{ fontSize: 12.5 }}>
          {t("chat.stopped")}
        </div>
      ) : null}
      {!streaming && !(message.status === "error" && errorShownBelow && blocks.length === 0) ? (
        <div className="code-msg-meta">
          <MessageTime iso={message.finishedAt ?? message.createdAt} />
        </div>
      ) : null}
    </div>
  );
}
