import { describe, expect, it } from "vitest";
import type { MessagePart, ToolPart } from "@polen/shared";
import { translate, translatePlural } from "@polen/shared/i18n";
import {
  answerArtifacts,
  buildTimeline,
  formatWorkDuration,
  inputDetail,
  latestParagraph,
  nextArtifactVersion,
  resultRows,
  runningArtifactVersion,
  sheetBeingWritten,
  timelineTools,
  workSeconds,
  workSummary,
  type TimelineItem,
  type WorkWords,
} from "./work-timeline.ts";
import { retriedStepIds, summarizeSteps } from "./step-detail.ts";

let nextId = 0;

function tool(name: string, extra: Partial<ToolPart> = {}): ToolPart {
  nextId += 1;
  return {
    type: "tool",
    id: `call_${nextId}`,
    name,
    title: null,
    input: {},
    output: null,
    status: "done",
    ...extra,
  };
}

const query = (sql: string) =>
  tool("crm__run_query", { label: "Northwind CRM · Run query", input: { sql }, output: '{"rowCount":1}' });
const memory = () => tool("notes__memory_search", { label: "Notes · memory search", input: { query: "pricing" } });
const thought = (text: string): MessagePart => ({ type: "reasoning", text });

function sheetEdit(version: number, status: ToolPart["status"] = "done"): MessagePart[] {
  const name = version === 1 ? "create_spreadsheet" : "edit_spreadsheet";
  const input = version === 1 ? { title: "Forecast" } : { id: "art_sheet", baseVersion: version - 1 };
  const output =
    status === "done"
      ? JSON.stringify({ artifactId: "art_sheet", version, title: "Forecast", kind: "spreadsheet" })
      : null;
  const call = tool(name, { input, output, status });
  if (status !== "done") return [call];
  return [
    call,
    {
      type: "artifact",
      artifactId: "art_sheet",
      version,
      title: "Forecast",
      kind: "spreadsheet",
      ...(version > 1 ? { change: { unit: "cell" as const, changed: 3, added: 0, removed: 0 } } : {}),
    },
  ];
}

function shape(items: TimelineItem[]): string[] {
  return items.map((item) =>
    item.type === "thought"
      ? `thought: ${item.text}`
      : item.type === "tools"
        ? `${item.name} x${item.tools.length}`
        : `artifact ${item.artifactId}: ${item.entries.map((entry) => (entry.type === "version" ? `v${entry.part.version}` : entry.tool.status)).join(" ")}`,
  );
}

const words = (locale: "en" | "pt-BR"): WorkWords => ({
  locale,
  t: (key, vars) => translate(locale, key, vars),
  plural: (key, count, vars) => translatePlural(locale, key, count, vars),
  kindLabel: (kind) => (kind === "spreadsheet" ? translate(locale, "work.kind.spreadsheet") : kind),
  toolVerb: (part) => part.label ?? part.name,
});

describe("buildTimeline", () => {
  it("folds calls of the same tool between two thoughts into one group, in the order of their first call", () => {
    const parts: MessagePart[] = [
      query("a"),
      memory(),
      query("b"),
      query("c"),
      memory(),
      { type: "text", text: "Done" },
    ];
    expect(shape(buildTimeline(parts))).toEqual(["crm__run_query x3", "notes__memory_search x2"]);
  });

  it("puts each thought between the steps it explains and starts new groups after it", () => {
    const parts: MessagePart[] = [
      thought("First I need the schema."),
      query("a"),
      query("b"),
      thought("Now the totals."),
      query("c"),
    ];
    expect(shape(buildTimeline(parts))).toEqual([
      "thought: First I need the schema.",
      "crm__run_query x2",
      "thought: Now the totals.",
      "crm__run_query x1",
    ]);
  });

  it("joins thoughts that come one after another and skips empty ones", () => {
    const parts: MessagePart[] = [thought("One."), thought("  "), thought("Two."), query("a")];
    expect(shape(buildTimeline(parts))).toEqual(["thought: One.\n\nTwo.", "crm__run_query x1"]);
  });

  it("shows only the grouped steps when the model returns no reasoning", () => {
    const items = buildTimeline([query("a"), query("b")]);
    expect(items.every((item) => item.type !== "thought")).toBe(true);
    expect(timelineTools(items)).toHaveLength(2);
  });

  it("keeps every edit of one artifact in one group, one row per version", () => {
    const parts: MessagePart[] = [query("a"), ...sheetEdit(1), ...sheetEdit(2), ...sheetEdit(3), ...sheetEdit(4)];
    expect(shape(buildTimeline(parts))).toEqual(["crm__run_query x1", "artifact art_sheet: v1 v2 v3 v4"]);
  });

  it("shows the edit that is running inside the same group", () => {
    const parts: MessagePart[] = [...sheetEdit(1), ...sheetEdit(2), ...sheetEdit(3, "running")];
    const items = buildTimeline(parts);
    expect(shape(items)).toEqual(["artifact art_sheet: v1 v2 running"]);
    const group = items[0];
    expect(group?.type === "artifact" ? nextArtifactVersion(group) : null).toBe(3);
  });

  it("shows a call through the tool gateway as the tool it named, so a retry of it is not a failure", () => {
    const misnamed = tool("mcp__call_tool", {
      status: "error",
      input: { name: "edit_spreadsheet", arguments: JSON.stringify({ id: "art_sheet", baseVersion: 1 }) },
    });
    const parts: MessagePart[] = [...sheetEdit(1), misnamed, ...sheetEdit(2)];
    const items = buildTimeline(parts);
    expect(shape(items)).toEqual(["artifact art_sheet: v1 error v2"]);
    const tools = timelineTools(items);
    expect(tools.map((part) => part.name)).toEqual(["create_spreadsheet", "edit_spreadsheet", "edit_spreadsheet"]);
    expect(tools[1]?.input).toEqual({ id: "art_sheet", baseVersion: 1 });
    const retried = retriedStepIds(tools);
    expect([...retried]).toEqual([misnamed.id]);
    expect(summarizeSteps(tools, false, retried).failed).toBe(0);
  });

  it("keeps a gateway call that names no tool as it is", () => {
    const parts: MessagePart[] = [tool("call_tool", { status: "error", input: { arguments: "{}" } })];
    expect(shape(buildTimeline(parts))).toEqual(["call_tool x1"]);
  });

  it("leaves out the tools the work area already shows elsewhere", () => {
    const parts: MessagePart[] = [tool("research_plan"), query("a")];
    expect(shape(buildTimeline(parts, (part) => part.name === "research_plan"))).toEqual(["crm__run_query x1"]);
  });
});

describe("answerArtifacts", () => {
  it("keeps one card per artifact, at its final version, where it first appeared", () => {
    const parts: MessagePart[] = [
      query("a"),
      ...sheetEdit(1),
      ...sheetEdit(2),
      ...sheetEdit(3),
      ...sheetEdit(4),
      ...sheetEdit(5),
    ];
    const artifacts = answerArtifacts(parts);
    expect([...artifacts.values()]).toEqual([
      { artifactId: "art_sheet", kind: "spreadsheet", title: "Forecast", version: 5, edits: 4, firstIndex: 2 },
    ]);
  });

  it("counts every version as an edit when the artifact came from an earlier answer", () => {
    const parts: MessagePart[] = [...sheetEdit(3)];
    expect(answerArtifacts(parts).get("art_sheet")).toMatchObject({ version: 3, edits: 1 });
  });

  it("names the version a running edit is writing", () => {
    const parts: MessagePart[] = [...sheetEdit(1), ...sheetEdit(2), ...sheetEdit(3, "running")];
    expect(runningArtifactVersion(parts, "art_sheet")).toBe(3);
    expect(runningArtifactVersion(parts.slice(0, 4), "art_sheet")).toBeNull();
  });
});

describe("workSummary", () => {
  it("says in plain words where the work went and what it built", () => {
    const parts: MessagePart[] = [
      query("a"),
      memory(),
      tool("drive_search", { input: { query: "forecast" } }),
      query("b"),
      ...sheetEdit(1),
      ...sheetEdit(2),
      ...sheetEdit(3),
      ...sheetEdit(4),
      ...sheetEdit(5),
    ];
    const items = buildTimeline(parts);
    expect(workSummary(items, words("pt-BR"))).toBe("4 passos em Northwind CRM, Notes e Drive, planilha em 5 versões");
    expect(workSummary(items, words("en"))).toBe(
      "4 steps in Northwind CRM, Notes, and Drive, spreadsheet in 5 versions",
    );
  });

  it("names at most three places and counts the rest", () => {
    const parts: MessagePart[] = ["Alpha", "Beta", "Gamma", "Delta", "Epsilon"].map((name) =>
      tool(`${name.toLowerCase()}__read`, { label: `${name} · read` }),
    );
    expect(workSummary(buildTimeline(parts), words("pt-BR"))).toBe("5 passos em Alpha, Beta, Gamma e mais 2");
  });

  it("says the model thought it through when there was no tool", () => {
    expect(workSummary(buildTimeline([thought("Let me think.")]), words("pt-BR"))).toBe("pensou antes de responder");
  });
});

describe("work time", () => {
  it("measures from the start of the answer to when it finished", () => {
    expect(workSeconds("2026-11-30T12:04:29.000Z", "2026-11-30T12:08:46.000Z")).toBe(257);
    expect(workSeconds("2026-11-30T12:04:29.000Z", null)).toBeNull();
    expect(workSeconds("2026-11-30T12:04:29.000Z", "2026-11-30T12:00:00.000Z")).toBeNull();
  });

  it("reads as seconds under a minute and as whole minutes after", () => {
    const t = words("pt-BR").t;
    expect(formatWorkDuration(42, { t })).toBe("42 s");
    expect(formatWorkDuration(257, { t })).toBe("4 min");
  });
});

describe("step details", () => {
  it("finds what a call was about and how many rows it returned", () => {
    expect(inputDetail({ limit: 20, sql: "SELECT  plan\n FROM accounts" })).toBe("SELECT plan FROM accounts");
    expect(inputDetail({ other: "fallback" })).toBe("fallback");
    expect(inputDetail({ id: "art_1" })).toBe("");
    expect(inputDetail(null)).toBe("");
    expect(resultRows('{"rowCount":7}')).toBe(7);
    expect(resultRows('{"row_count":3}')).toBe(3);
    expect(resultRows('{"rows":[1,2]}')).toBe(2);
    expect(resultRows("Nothing in the Drive matches.")).toBeNull();
  });

  it("names the sheet a spreadsheet edit is writing", () => {
    expect(
      sheetBeingWritten(
        tool("edit_spreadsheet", { input: { operations: [{ sheet: "Totals" }, { sheet: "Inputs" }] } }),
      ),
    ).toBe("Inputs");
    expect(sheetBeingWritten(tool("create_spreadsheet", { input: { content: { sheets: [{ name: "Plan" }] } } }))).toBe(
      "Plan",
    );
    expect(sheetBeingWritten(tool("edit_document", { input: {} }))).toBeNull();
  });

  it("keeps only the latest paragraph of a long thought for the live view", () => {
    expect(latestParagraph("First idea.\n\nSecond idea.")).toBe("Second idea.");
    expect(latestParagraph("Only one.")).toBe("Only one.");
  });
});
