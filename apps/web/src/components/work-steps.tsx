import {
  AlarmIcon,
  ArrowClockwiseIcon,
  BookOpenIcon,
  BrainIcon,
  BrowserIcon,
  CaretRightIcon,
  ChartBarIcon,
  DatabaseIcon,
  FilmStripIcon,
  GlobeIcon,
  LockSimpleIcon,
  TerminalWindowIcon,
  WrenchIcon,
  XCircleIcon,
} from "@phosphor-icons/react";
import { SearchIcon } from "./icons.tsx";
import { useId, useMemo, useState } from "react";
import { Link, useLocation } from "react-router";
import {
  ArtifactKind,
  analysisToolName,
  browserToolName,
  driveToolNames,
  serviceStep,
  taskToolLabels,
  type Message,
  type ToolPart,
} from "@polen/shared";
import type { MessageKey } from "@polen/shared/i18n";
import { useElapsedSeconds } from "../lib/elapsed.ts";
import { useI18n } from "../lib/i18n.tsx";
import { detailLooksLikeCode, retriedStepIds, summarizeSteps } from "../lib/step-detail.ts";
import {
  buildTimeline,
  formatWorkDuration,
  inputDetail,
  isVideoStep,
  latestParagraph,
  nextArtifactVersion,
  resultRows,
  sheetBeingWritten,
  timelineTools,
  workSeconds,
  workSummary,
  type ArtifactEntry,
  type ArtifactGroupItem,
  type StepItem,
  type TimelineItem,
  type ToolGroupItem,
  type WorkWords,
} from "../lib/work-timeline.ts";
import { artifactHref, changeSummary } from "../screens/work/artifacts/artifact-card.tsx";
import { KindIcon, kindLabelKey } from "../screens/work/artifacts/kind.tsx";
import { HiddenCount, hiddenCountOf } from "../screens/personalize/vault/hidden-text.tsx";
import { isSecretTool } from "../screens/personalize/vault/tool-title.ts";
import { workHidesTool } from "../screens/work/message-extras.tsx";
import { Collapse } from "./motion.tsx";
import { useStepPeople, type StepPeople } from "./step-people.ts";
import { toolTitle } from "./tool-title.ts";

const rowsBeforeMore = 3;
const longThought = 280;

const artifactVerbGroup: Record<string, string> = {
  markdown: "document",
  document: "document",
  html: "page",
  react: "app",
  svg: "image",
  image: "image",
  mermaid: "diagram",
  code: "code",
  presentation: "presentation",
  deck: "presentation",
  spreadsheet: "spreadsheet",
  board: "board",
  design: "design",
  video: "video",
};

function artifactVerb(kind: string | null, live: boolean): MessageKey {
  const group = artifactVerbGroup[kind ?? ""] ?? "file";
  return `chat.work.${live ? "artifactLive" : "artifactDone"}.${group}` as MessageKey;
}

function ToolIcon({ name }: { name: string }) {
  const props = { size: 15, className: "wt-icon", "aria-hidden": true } as const;
  if (/sql|query/.test(name)) return <DatabaseIcon {...props} />;
  if (name === "remember") return <BrainIcon {...props} />;
  if (name === "load_skill" || name === "read_skill_file") return <BookOpenIcon {...props} />;
  if (name === "webfetch" || name === "web_fetch") return <GlobeIcon {...props} />;
  if (name === browserToolName) return <BrowserIcon {...props} />;
  if (name === analysisToolName) return <ChartBarIcon {...props} />;
  if (name === "command_execution" || name === "bash" || name === "run_command")
    return <TerminalWindowIcon {...props} />;
  if (isVideoStep(name)) return <FilmStripIcon {...props} />;
  if (name in taskToolLabels) return <AlarmIcon {...props} />;
  if (isSecretTool(name)) return <LockSimpleIcon {...props} weight="fill" className="wt-icon wt-icon-vault" />;
  if (/search|find|read|list|describe|get|guide/.test(name) || name === driveToolNames.read) {
    return <SearchIcon {...props} />;
  }
  return <WrenchIcon {...props} />;
}

function CallState({ tool, retried }: { tool: ToolPart; retried: boolean }) {
  if (tool.status === "running") return <span className="work-spinner sm" aria-hidden="true" />;
  if (retried) return <ArrowClockwiseIcon size={13} className="wt-state faint" aria-hidden="true" />;
  if (tool.status === "error" || tool.status === "denied") {
    return <XCircleIcon size={14} className="wt-state wt-failed" aria-hidden="true" />;
  }
  return null;
}

function callText(tool: ToolPart, t: ReturnType<typeof useI18n>["t"], people: StepPeople): string {
  const { verb, detail } = toolTitle(tool, t, people);
  return detail || (serviceStep(tool, t) ? "" : inputDetail(tool.input, tool.label?.includes(" · "))) || verb;
}

export type StepLine = { verb: string; detail: string; state: "running" | "waiting" | "failed" | "done" };

export function useStepLine(): (item: StepItem) => StepLine {
  const { t, plural } = useI18n();
  const people = useStepPeople();
  return (item) => {
    const last = item.tools.at(-1);
    const state = item.tools.some((tool) => tool.status === "running")
      ? "running"
      : last?.status === "waiting_approval"
        ? "waiting"
        : last?.status === "error" || last?.status === "denied"
          ? "failed"
          : "done";
    if (item.type === "artifact") {
      return { verb: t(artifactVerb(item.kind, state === "running")), detail: item.title, state };
    }
    if (!last) return { verb: "", detail: "", state };
    const verb = toolTitle(last, t).verb;
    if (item.tools.length > 1) return { verb, detail: plural("chat.work.steps", item.tools.length), state };
    const text = callText(last, t, people);
    return { verb, detail: text === verb ? "" : text, state };
  };
}

function CallRow({ tool, retried }: { tool: ToolPart; retried: boolean }) {
  const { t, plural } = useI18n();
  const text = callText(tool, t, useStepPeople());
  const rows = tool.status === "done" ? resultRows(tool.output) : null;
  return (
    <div className="wt-row">
      <CallState tool={tool} retried={retried} />
      <span className={detailLooksLikeCode(text) ? "wt-detail code" : "wt-detail"} title={text}>
        {text}
      </span>
      {retried ? <span className="step-note">{t("chat.stepTriedAgain")}</span> : null}
      <span className="sp" />
      {rows !== null ? <span className="wt-result">{plural("chat.work.rows", rows)}</span> : null}
    </div>
  );
}

function Thought({ text }: { text: string }) {
  const { t } = useI18n();
  const [whole, setWhole] = useState(false);
  const long = text.length > longThought || text.split("\n").length > 4;
  return (
    <div className="wt-thought">
      <p className={long && !whole ? "wt-thought-text clamped" : "wt-thought-text"}>{text}</p>
      {long ? (
        <button type="button" className="wt-more" onClick={() => setWhole((current) => !current)}>
          {whole ? t("chat.work.thoughtLess") : t("chat.work.thoughtMore")}
        </button>
      ) : null}
    </div>
  );
}

function ToolGroup({ item, retried, current }: { item: ToolGroupItem; retried: Set<string>; current: boolean }) {
  const { t, plural } = useI18n();
  const people = useStepPeople();
  const rowsId = useId();
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const last = item.tools[item.tools.length - 1];
  if (!last) return null;
  const running = item.tools.some((tool) => tool.status === "running");
  const verb = toolTitle(last, t).verb;
  const label = <span className={running ? "wt-verb shimmer-text" : "wt-verb"}>{verb}</span>;
  if (item.tools.length === 1) {
    const text = callText(last, t, people);
    return (
      <div className="wt-group">
        <div className="wt-head">
          <ToolIcon name={item.name} />
          {label}
          {text !== verb ? (
            <span className={detailLooksLikeCode(text) ? "wt-detail code" : "wt-detail"} title={text}>
              {text}
            </span>
          ) : null}
          <CallState tool={last} retried={retried.has(last.id)} />
          {retried.has(last.id) ? <span className="step-note">{t("chat.stepTriedAgain")}</span> : null}
        </div>
      </div>
    );
  }
  const count = <span className="wt-count">· {plural("chat.work.steps", item.tools.length)}</span>;
  if (current) {
    return (
      <div className="wt-group">
        <div className="wt-head">
          <ToolIcon name={item.name} />
          {label}
          {count}
        </div>
        <div className="wt-rows">
          <CallRow tool={last} retried={retried.has(last.id)} />
        </div>
      </div>
    );
  }
  const shown = all ? item.tools : item.tools.slice(0, rowsBeforeMore);
  const rest = item.tools.length - shown.length;
  return (
    <div className="wt-group">
      <button
        type="button"
        className="wt-head wt-toggle"
        aria-expanded={open}
        aria-controls={rowsId}
        onClick={() => setOpen((value) => !value)}
      >
        <ToolIcon name={item.name} />
        {label}
        {count}
        <CaretRightIcon size={12} className="caret wt-caret" aria-hidden="true" />
      </button>
      <Collapse open={open} id={rowsId}>
        <div className="wt-rows">
          {shown.map((tool) => (
            <CallRow key={tool.id} tool={tool} retried={retried.has(tool.id)} />
          ))}
          {rest > 0 ? (
            <button type="button" className="wt-more" onClick={() => setAll(true)}>
              {plural("chat.work.showRest", rest)}
            </button>
          ) : null}
        </div>
      </Collapse>
    </div>
  );
}

function ArtifactRow({
  item,
  entry,
  retried,
}: {
  item: ArtifactGroupItem;
  entry: ArtifactEntry;
  retried: Set<string>;
}) {
  const { t, plural } = useI18n();
  const location = useLocation();
  if (entry.type === "call") {
    const { tool } = entry;
    if (tool.status === "running") {
      const sheet = sheetBeingWritten(tool);
      return (
        <div className="wt-row">
          <span className="work-spinner sm" aria-hidden="true" />
          <span className="wt-detail">
            {sheet ? t("chat.work.writingSheet", { sheet }) : t("chat.work.writingNow")}
          </span>
        </div>
      );
    }
    return (
      <div className="wt-row">
        <CallState tool={tool} retried={retried.has(tool.id)} />
        <span className="wt-detail">{toolTitle(tool, t).verb}</span>
        {retried.has(tool.id) ? <span className="step-note">{t("chat.stepTriedAgain")}</span> : null}
      </div>
    );
  }
  const { part } = entry;
  const what = part.version === 1 ? t("chat.work.firstVersion") : changeSummary(part.change, plural);
  return (
    <div className="wt-row">
      <b className="wt-version">{t("work.artifact.version", { version: part.version })}</b>
      {what ? <span className="wt-detail">· {what}</span> : null}
      <span className="sp" />
      {part.version > 1 && item.artifactId ? (
        <Link
          className="wt-link"
          to={artifactHref(location.pathname, location.search, item.artifactId, part.version, "changes")}
          replace
        >
          {t("motion.changes.show")}
        </Link>
      ) : null}
    </div>
  );
}

function ArtifactGroup({
  item,
  retried,
  current,
}: {
  item: ArtifactGroupItem;
  retried: Set<string>;
  current: boolean;
}) {
  const { t, plural } = useI18n();
  const rowsId = useId();
  const [open, setOpen] = useState(false);
  const running = item.tools.some((tool) => tool.status === "running");
  const versions = item.entries.filter((entry) => entry.type === "version").length;
  const icon = <KindIcon kind={item.kind ?? ""} size={15} className="wt-icon" />;
  const label = <span className="wt-verb">{t(artifactVerb(item.kind, running))}</span>;
  const count = (
    <span className="wt-count">
      ·{" "}
      {running
        ? t("chat.work.nextVersion", { version: nextArtifactVersion(item) })
        : plural("chat.work.versions", versions)}
    </span>
  );
  const rows = (entries: ArtifactEntry[]) =>
    entries.map((entry) => (
      <ArtifactRow
        key={entry.type === "version" ? `v${entry.part.version}` : entry.tool.id}
        item={item}
        entry={entry}
        retried={retried}
      />
    ));
  if (current) {
    const last = item.entries[item.entries.length - 1];
    return (
      <div className="wt-group">
        <div className="wt-head">
          {icon}
          {label}
          {count}
        </div>
        {last ? <div className="wt-rows">{rows([last])}</div> : null}
      </div>
    );
  }
  return (
    <div className="wt-group">
      <button
        type="button"
        className="wt-head wt-toggle"
        aria-expanded={open}
        aria-controls={rowsId}
        onClick={() => setOpen((value) => !value)}
      >
        {icon}
        {label}
        {count}
        <CaretRightIcon size={12} className="caret wt-caret" aria-hidden="true" />
      </button>
      <Collapse open={open} id={rowsId}>
        <div className="wt-rows">{rows(item.entries)}</div>
      </Collapse>
    </div>
  );
}

function TimelineEntry({ item, retried, current }: { item: TimelineItem; retried: Set<string>; current: boolean }) {
  if (item.type === "thought") return <Thought text={current ? latestParagraph(item.text) : item.text} />;
  if (item.type === "tools") {
    return (
      <>
        <ToolGroup item={item} retried={retried} current={current} />
        <HiddenCount count={hiddenCountOf(item.tools.map((tool) => tool.output))} />
      </>
    );
  }
  return <ArtifactGroup item={item} retried={retried} current={current} />;
}

function nowView(items: TimelineItem[]): TimelineItem[] {
  const thought = items.findLast((item) => item.type === "thought");
  const step = items.findLast((item) => item.type !== "thought");
  return items.filter((item) => item === thought || item === step);
}

export function useWorkingFor(since: number): string {
  const { t } = useI18n();
  const [mountedAt] = useState(() => Date.now());
  const seconds = useElapsedSeconds(Number.isFinite(since) ? Math.min(since, mountedAt) : mountedAt);
  return seconds < 1
    ? t("chat.work.working")
    : t("chat.work.workingFor", { duration: formatWorkDuration(seconds, { t }) });
}

function LiveLabel({ since }: { since: number }) {
  return <b>{useWorkingFor(since)}</b>;
}

export function useWork(message: Message) {
  const { t, plural, locale } = useI18n();
  const parts = message.parts;
  const items = useMemo(() => buildTimeline(parts, (tool) => workHidesTool(tool, parts)), [parts]);
  const tools = timelineTools(items);
  const retried = retriedStepIds(tools);
  const words: WorkWords = {
    locale,
    t,
    plural,
    kindLabel: (kind) => {
      const parsed = ArtifactKind.safeParse(kind);
      return parsed.success ? t(kindLabelKey[parsed.data]) : kind;
    },
    toolVerb: (tool) => toolTitle(tool, t).verb,
  };
  const seconds = workSeconds(message.createdAt, message.finishedAt);
  return {
    items,
    retried,
    live: message.status === "streaming",
    failed: summarizeSteps(tools, false, retried).failed,
    steps: tools.length > 0 ? plural("chat.work.steps", tools.length) : "",
    worked:
      seconds !== null
        ? t("chat.work.workedFor", { duration: formatWorkDuration(seconds, { t }) })
        : t("chat.work.worked"),
    summary: () => workSummary(items, words),
  };
}

export function WorkTimeline({
  items,
  retried,
  current = false,
}: {
  items: TimelineItem[];
  retried: Set<string>;
  current?: boolean;
}) {
  return (
    <div className="work-timeline">
      {items.map((item) => (
        <TimelineEntry key={item.key} item={item} retried={retried} current={current} />
      ))}
    </div>
  );
}

export function WorkSteps({ message }: { message: Message }) {
  const { plural } = useI18n();
  const timelineId = useId();
  const [open, setOpen] = useState(false);
  const { items, retried, live, failed, steps, worked, summary } = useWork(message);
  if (items.length === 0) return null;
  const toggle = () => setOpen((value) => !value);

  if (live) {
    return (
      <div className="work">
        <button
          type="button"
          className="work-head live"
          aria-expanded={open}
          aria-controls={timelineId}
          onClick={toggle}
        >
          <span className="work-spinner" aria-hidden="true" />
          <LiveLabel since={Date.parse(message.createdAt)} />
          {steps ? (
            <>
              <span className="work-dot" aria-hidden="true">
                ·
              </span>
              <span>{steps}</span>
            </>
          ) : null}
          <CaretRightIcon size={13} className="caret work-caret" aria-hidden="true" />
        </button>
        {open ? null : <WorkTimeline items={nowView(items)} retried={retried} current />}
        <Collapse open={open} id={timelineId}>
          <WorkTimeline items={items} retried={retried} />
        </Collapse>
      </div>
    );
  }

  const said = open && steps ? steps : summary();
  return (
    <div className="work">
      <button type="button" className="work-head" aria-expanded={open} aria-controls={timelineId} onClick={toggle}>
        <CaretRightIcon size={14} className="caret" aria-hidden="true" />
        <b>{worked}</b>
        {said ? (
          <>
            <span className="work-dot" aria-hidden="true">
              ·
            </span>
            <span className="work-said">{said}</span>
          </>
        ) : null}
        {failed > 0 ? <span className="steps-summary-failed">{plural("chat.stepsFailed", failed)}</span> : null}
      </button>
      <Collapse open={open} id={timelineId}>
        <WorkTimeline items={items} retried={retried} />
      </Collapse>
    </div>
  );
}
