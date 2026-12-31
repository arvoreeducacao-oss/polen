import {
  analysisToolName,
  ArtifactToolResult,
  bridgeToolName,
  browserToolName,
  driveToolNames,
  isAgentBookkeepingTool,
  type MessagePart,
  nameConversationToolName,
  requestSecretToolName,
  taskToolLabels,
  type ToolPart,
} from "@polen/shared";
import type { Locale, MessageKey, PluralKey, Vars } from "@polen/shared/i18n";

export type ArtifactVersionPart = Extract<MessagePart, { type: "artifact" }>;

export type ThoughtItem = { type: "thought"; key: string; text: string };

export type ToolGroupItem = { type: "tools"; key: string; name: string; tools: ToolPart[] };

export type ArtifactEntry = { type: "version"; part: ArtifactVersionPart } | { type: "call"; tool: ToolPart };

export type ArtifactGroupItem = {
  type: "artifact";
  key: string;
  artifactId: string | null;
  kind: string | null;
  title: string;
  tools: ToolPart[];
  entries: ArtifactEntry[];
};

export type StepItem = ToolGroupItem | ArtifactGroupItem;
export type TimelineItem = ThoughtItem | StepItem;

export type AnswerArtifact = {
  artifactId: string;
  kind: string;
  title: string;
  version: number;
  edits: number;
  firstIndex: number;
};

const kindByTool: Record<string, string> = {
  create_document: "document",
  edit_document: "document",
  create_spreadsheet: "spreadsheet",
  edit_spreadsheet: "spreadsheet",
  import_spreadsheet: "spreadsheet",
  create_presentation: "presentation",
  edit_presentation: "presentation",
  open_presentation: "presentation",
  create_deck: "deck",
  edit_deck: "deck",
  create_board: "board",
  edit_board: "board",
  create_design: "design",
  edit_design: "design",
  create_video: "video",
  edit_video: "video",
  create_image: "image",
};

const genericArtifactTools = new Set(["create_artifact", "update_artifact"]);
const webTools = new Set(["web_search", "websearch", "web_search_call", "webfetch", "web_fetch"]);
const memoryTools = new Set(["search_past_chats", "read_past_chat", "remember"]);
const skillTools = new Set(["load_skill", "read_skill_file"]);
const terminalTools = new Set(["command_execution", "bash", "run_command"]);
const videoSteps = new Set([
  "video_guide",
  "video_page_guide",
  "look_at_video",
  "preview_video",
  "make_video",
  "create_sound",
  "create_clip",
]);
const detailKeys = ["sql", "query", "q", "url", "path", "command", "table", "slug", "title", "name", "text", "prompt"];

export function isVideoStep(name: string): boolean {
  return videoSteps.has(name);
}

export function toolKey(tool: Pick<ToolPart, "name">): string {
  return bridgeToolName(tool.name).toLowerCase();
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function parseJson(text: string | null): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

const gatewayCallName = /^(?:mcp__(?:\w+__)?)?call_tool$/;

export function unwrapGatewayCall(tool: ToolPart): ToolPart {
  if (!gatewayCallName.test(tool.name)) return tool;
  const input = record(tool.input);
  if (typeof input.name !== "string" || !input.name) return tool;
  const inner = typeof input.arguments === "string" ? parseJson(input.arguments) : input.arguments;
  return { ...tool, name: input.name, input: record(inner) };
}

export function writesArtifact(tool: Pick<ToolPart, "name">): boolean {
  const name = toolKey(tool);
  return name in kindByTool || genericArtifactTools.has(name);
}

export function artifactIdOf(tool: ToolPart): string | null {
  if (!writesArtifact(tool)) return null;
  const result = ArtifactToolResult.safeParse(parseJson(tool.output));
  if (result.success) return result.data.artifactId;
  const id = record(tool.input).id;
  return typeof id === "string" && id ? id : null;
}

function kindOfTool(tool: ToolPart): string | null {
  const result = ArtifactToolResult.safeParse(parseJson(tool.output));
  if (result.success) return result.data.kind;
  const kind = record(tool.input).kind;
  if (typeof kind === "string") return kind;
  return kindByTool[toolKey(tool)] ?? null;
}

function titleOfTool(tool: ToolPart): string {
  const result = ArtifactToolResult.safeParse(parseJson(tool.output));
  if (result.success) return result.data.title;
  const title = record(tool.input).title;
  return typeof title === "string" ? title : "";
}

export function buildTimeline(
  parts: readonly MessagePart[],
  hides: (tool: ToolPart) => boolean = () => false,
): TimelineItem[] {
  const items: TimelineItem[] = [];
  let segment = new Map<string, StepItem>();
  let segmentIndex = 0;

  const artifactItem = (key: string, artifactId: string | null, kind: string | null, title: string) => {
    const existing = segment.get(key);
    if (existing?.type === "artifact") return existing;
    const created: ArtifactGroupItem = {
      type: "artifact",
      key: `${segmentIndex}:${key}`,
      artifactId,
      kind,
      title,
      tools: [],
      entries: [],
    };
    segment.set(key, created);
    items.push(created);
    return created;
  };

  parts.forEach((part) => {
    if (part.type === "reasoning") {
      const text = part.text.trim();
      if (!text) return;
      const last = items.at(-1);
      if (last?.type === "thought") {
        last.text = `${last.text}\n\n${text}`;
        return;
      }
      segmentIndex += 1;
      segment = new Map();
      items.push({ type: "thought", key: `${segmentIndex}:thought`, text });
      return;
    }
    if (part.type === "tool") {
      const tool = unwrapGatewayCall(part);
      if (hides(tool)) return;
      if (writesArtifact(tool)) {
        const artifactId = artifactIdOf(tool);
        const item = artifactItem(
          artifactId ? `artifact:${artifactId}` : `artifact-new:${tool.id}`,
          artifactId,
          kindOfTool(tool),
          titleOfTool(tool),
        );
        item.tools.push(tool);
        if (tool.status !== "done") item.entries.push({ type: "call", tool });
        return;
      }
      const name = toolKey(tool);
      const key = `tools:${name}`;
      const existing = segment.get(key);
      if (existing?.type === "tools") {
        existing.tools.push(tool);
        return;
      }
      const created: ToolGroupItem = { type: "tools", key: `${segmentIndex}:${key}`, name, tools: [tool] };
      segment.set(key, created);
      items.push(created);
      return;
    }
    if (part.type === "artifact") {
      const item = artifactItem(`artifact:${part.artifactId}`, part.artifactId, part.kind, part.title);
      item.kind = part.kind;
      item.title = part.title;
      item.entries.push({ type: "version", part });
    }
  });
  return items;
}

export function timelineTools(items: readonly TimelineItem[]): ToolPart[] {
  return items.flatMap((item) => (item.type === "thought" ? [] : item.tools));
}

export function answerArtifacts(parts: readonly MessagePart[]): Map<string, AnswerArtifact> {
  const found = new Map<string, AnswerArtifact & { first: number; count: number }>();
  parts.forEach((part, index) => {
    if (part.type !== "artifact") return;
    const known = found.get(part.artifactId);
    if (!known) {
      found.set(part.artifactId, {
        artifactId: part.artifactId,
        kind: part.kind,
        title: part.title,
        version: part.version,
        edits: 0,
        firstIndex: index,
        first: part.version,
        count: 1,
      });
      return;
    }
    known.count += 1;
    known.first = Math.min(known.first, part.version);
    if (part.version >= known.version) {
      known.version = part.version;
      known.title = part.title;
      known.kind = part.kind;
    }
  });
  return new Map(
    [...found.entries()].map(([id, { first, count, ...artifact }]) => [
      id,
      { ...artifact, edits: count - (first === 1 ? 1 : 0) },
    ]),
  );
}

export function runningArtifactVersion(parts: readonly MessagePart[], artifactId: string): number | null {
  const running = parts.find(
    (part): part is ToolPart => part.type === "tool" && part.status === "running" && artifactIdOf(part) === artifactId,
  );
  if (!running) return null;
  const base = record(running.input).baseVersion;
  const latest = parts.reduce(
    (highest, part) =>
      part.type === "artifact" && part.artifactId === artifactId ? Math.max(highest, part.version) : highest,
    typeof base === "number" ? base : 0,
  );
  return latest + 1;
}

export function nextArtifactVersion(item: ArtifactGroupItem): number {
  const running = item.tools.find((tool) => tool.status === "running");
  const base = running ? record(running.input).baseVersion : undefined;
  const highest = item.entries.reduce(
    (current, entry) => (entry.type === "version" ? Math.max(current, entry.part.version) : current),
    typeof base === "number" ? base : 0,
  );
  return highest + 1;
}

export function sheetBeingWritten(tool: ToolPart): string | null {
  const input = record(tool.input);
  const operations = Array.isArray(input.operations) ? input.operations : [];
  const fromOperation = record(operations.at(-1)).sheet;
  if (typeof fromOperation === "string" && fromOperation) return fromOperation;
  const sheets = record(input.content).sheets;
  const fromContent = Array.isArray(sheets) ? record(sheets.at(-1)).name : undefined;
  return typeof fromContent === "string" && fromContent ? fromContent : null;
}

export function inputDetail(input: unknown, namedOnly = false): string {
  const fields = record(input);
  const preferred = detailKeys.map((key) => fields[key]).find((value) => typeof value === "string" && value.trim());
  const value =
    preferred ??
    (namedOnly
      ? undefined
      : Object.entries(fields).find(([key, item]) => key !== "id" && typeof item === "string" && item.trim())?.[1]);
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, 300) : "";
}

export function resultRows(output: string | null): number | null {
  const parsed = record(parseJson(output));
  const count = parsed.rowCount ?? parsed.row_count;
  if (typeof count === "number" && Number.isInteger(count) && count >= 0) return count;
  return Array.isArray(parsed.rows) ? parsed.rows.length : null;
}

export function latestParagraph(text: string): string {
  const paragraphs = text
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
  return paragraphs.at(-1) ?? text.trim();
}

export function workSeconds(createdAt: string, finishedAt: string | null | undefined): number | null {
  if (!finishedAt) return null;
  const start = Date.parse(createdAt);
  const end = Date.parse(finishedAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  return Math.floor((end - start) / 1000);
}

export type WorkWords = {
  locale: Locale;
  t: (key: MessageKey, vars?: Vars) => string;
  plural: (key: PluralKey, count: number, vars?: Vars) => string;
  kindLabel: (kind: string) => string;
  toolVerb: (tool: ToolPart) => string;
};

export function formatWorkDuration(seconds: number, words: Pick<WorkWords, "t">): string {
  if (seconds < 60) return words.t("chat.work.seconds", { count: seconds });
  return words.t("chat.work.minutes", { count: Math.round(seconds / 60) });
}

const sourceKeys: { matches: (name: string) => boolean; key: MessageKey }[] = [
  { matches: (name) => name === driveToolNames.search || name === driveToolNames.read, key: "chat.work.source.drive" },
  { matches: (name) => memoryTools.has(name), key: "chat.work.source.memory" },
  { matches: (name) => skillTools.has(name), key: "chat.work.source.skills" },
  { matches: (name) => webTools.has(name), key: "chat.work.source.web" },
  { matches: (name) => name === browserToolName, key: "chat.work.source.browser" },
  { matches: (name) => terminalTools.has(name), key: "chat.work.source.terminal" },
  { matches: (name) => name === analysisToolName, key: "chat.work.source.analysis" },
  { matches: (name) => name in taskToolLabels, key: "chat.work.source.tasks" },
  { matches: isVideoStep, key: "chat.work.source.video" },
  { matches: (name) => name === requestSecretToolName, key: "chat.work.source.vault" },
];

export function sourceOf(tool: ToolPart, words: Pick<WorkWords, "t" | "toolVerb">): string | null {
  const name = toolKey(tool);
  if (name === nameConversationToolName || isAgentBookkeepingTool(name)) return null;
  const known = sourceKeys.find((source) => source.matches(name));
  if (known) return words.t(known.key);
  const connector = tool.label?.split(" · ")[0]?.trim();
  if (tool.label?.includes(" · ") && connector) return connector;
  return words.toolVerb(tool) || null;
}

export function workSummary(items: readonly TimelineItem[], words: WorkWords): string {
  const phrases: string[] = [];
  const tools = items.flatMap((item) => (item.type === "tools" ? item.tools : []));
  if (tools.length > 0) {
    const sources = [
      ...new Set(tools.map((tool) => sourceOf(tool, words)).filter((name): name is string => Boolean(name))),
    ];
    const shown = sources.slice(0, 3);
    const rest = sources.length - shown.length;
    const names = rest > 0 ? [...shown, words.plural("chat.work.moreSources", rest)] : shown;
    phrases.push(
      names.length > 0
        ? words.plural("chat.work.summarySteps", tools.length, {
            sources: new Intl.ListFormat(words.locale, { type: "conjunction" }).format(names),
          })
        : words.plural("chat.work.steps", tools.length),
    );
  }
  const versions = new Map<string, { kind: string; count: number }>();
  for (const item of items) {
    if (item.type !== "artifact") continue;
    for (const entry of item.entries) {
      if (entry.type !== "version") continue;
      const known = versions.get(entry.part.artifactId);
      versions.set(entry.part.artifactId, { kind: entry.part.kind, count: (known?.count ?? 0) + 1 });
    }
  }
  for (const { kind, count } of versions.values()) {
    phrases.push(
      words.plural("chat.work.summaryArtifact", count, {
        kind: words.kindLabel(kind).toLocaleLowerCase(words.locale),
      }),
    );
  }
  if (phrases.length === 0 && items.some((item) => item.type === "thought")) {
    phrases.push(words.t("chat.work.summaryThought"));
  }
  return phrases.join(", ");
}
