import { describe, expect, it } from "vitest";
import type { MessagePart, ToolStatus, TurnHintCode } from "@polen/shared";
import type { ConnectedConnector } from "./connector-sites.ts";
import { connectorForSite } from "./connector-sites.ts";
import { isLongTurn, turnHints, turnToolsOf, type TurnFacts } from "./rules.ts";

const minute = 60_000;
const sheetId = "1Northwind-quarterly-budget-sheet";
const sheetUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/edit#gid=0`;

let nextId = 0;
function tool(name: string, input: unknown, status: ToolStatus = "done", label?: string): MessagePart {
  nextId += 1;
  return {
    type: "tool",
    id: `call_${nextId}`,
    name,
    title: null,
    ...(label ? { label } : {}),
    input,
    output: null,
    status,
  };
}

const sheetsConnector: ConnectedConnector = {
  name: "Google Sheets",
  catalogId: "google-sheets",
  url: "https://sheetsmcp.googleapis.com/mcp/v1",
};

function readingSheetInTheBrowser(): MessagePart[] {
  return [
    ...Array.from({ length: 4 }, () => tool("user_browser_setup", {}, "error")),
    tool("user_browser_open", { url: sheetUrl }),
    ...Array.from({ length: 19 }, () => tool("user_browser_read", { tab: "t1" })),
    { type: "text", text: "Here is the budget summary." },
  ];
}

function longTurnOfTheCase(overrides: Partial<TurnFacts> = {}): TurnFacts {
  return {
    durationMs: 52 * minute,
    modelCalls: 18,
    tools: turnToolsOf(readingSheetInTheBrowser()),
    approvalWaitsMs: [23 * minute, 35 * minute + 20_000],
    connectors: [sheetsConnector],
    fired: new Set<TurnHintCode>(),
    ...overrides,
  };
}

describe("turn hints", () => {
  it("leave short turns alone", () => {
    expect(isLongTurn({ durationMs: 59_000, modelCalls: 4 })).toBe(false);
    expect(turnHints(longTurnOfTheCase({ durationMs: 20_000, modelCalls: 3 }))).toEqual([]);
  });

  it("call a turn long after a minute or five model calls", () => {
    expect(isLongTurn({ durationMs: 60_000, modelCalls: 1 })).toBe(true);
    expect(isLongTurn({ durationMs: 10_000, modelCalls: 5 })).toBe(true);
    expect(isLongTurn({ durationMs: 10_000, modelCalls: null })).toBe(false);
  });

  it("show the two first hints of the case: the connector and the waiting requests", () => {
    expect(turnHints(longTurnOfTheCase())).toEqual([
      { code: "use_connector", connector: "Google Sheets", site: "docs.google.com", uses: 20 },
      { code: "approval_wait", minutes: 35 },
    ]);
  });

  it("show the next hint once the first ones fired in the conversation", () => {
    const fired = new Set<TurnHintCode>(["use_connector", "approval_wait"]);
    expect(turnHints(longTurnOfTheCase({ fired }))).toEqual([
      { code: "tool_failing", tool: "user_browser_setup", failures: 4, fix: "user_browser" },
    ]);
  });

  it("never fire a rule twice in a conversation", () => {
    const fired = new Set<TurnHintCode>(["use_connector", "approval_wait", "tool_failing"]);
    expect(turnHints(longTurnOfTheCase({ fired }))).toEqual([]);
  });

  it("never quote the conversation: no address path, no page content", () => {
    const text = JSON.stringify(turnHints(longTurnOfTheCase()));
    expect(text).not.toContain(sheetId);
    expect(text).not.toContain("spreadsheets");
    expect(text).not.toContain("budget");
  });

  it("stay quiet about the browser when no connector covers the site", () => {
    const fired = new Set<TurnHintCode>(["approval_wait", "tool_failing"]);
    expect(turnHints(longTurnOfTheCase({ connectors: [], fired }))).toEqual([]);
    const docsOnly: ConnectedConnector = { name: "Google Docs", catalogId: "google-docs", url: null };
    expect(turnHints(longTurnOfTheCase({ connectors: [docsOnly], fired }))).toEqual([]);
  });

  it("wait for the third browser use on a covered site", () => {
    const parts = [tool("user_browser_open", { url: sheetUrl }), tool("user_browser_read", { tab: "t1" })];
    const facts = longTurnOfTheCase({ tools: turnToolsOf(parts), approvalWaitsMs: [] });
    expect(turnHints(facts)).toEqual([]);
    const third = turnToolsOf([...parts, tool("user_browser_snapshot", { tab: "t1" })]);
    expect(turnHints({ ...facts, tools: third })).toEqual([
      { code: "use_connector", connector: "Google Sheets", site: "docs.google.com", uses: 3 },
    ]);
  });

  it("count the browsers of the AI's own command line too", () => {
    const parts = [
      tool("mcp__playwright__browser_navigate", { url: sheetUrl }),
      tool("mcp__playwright__browser_snapshot", {}),
      tool("mcp__playwright__browser_snapshot", {}),
    ];
    const facts = longTurnOfTheCase({ tools: turnToolsOf(parts), approvalWaitsMs: [], modelCalls: null });
    expect(turnHints(facts)).toEqual([
      { code: "use_connector", connector: "Google Sheets", site: "docs.google.com", uses: 3 },
    ]);
  });

  it("stay quiet below the thresholds", () => {
    const facts = longTurnOfTheCase({
      tools: [],
      approvalWaitsMs: [4 * minute + 59_000],
    });
    expect(turnHints(facts)).toEqual([]);
  });

  it("do not count a call the person refused as a failure", () => {
    const parts = Array.from({ length: 3 }, () => tool("create_document", {}, "denied"));
    const facts = longTurnOfTheCase({ tools: turnToolsOf(parts), approvalWaitsMs: [] });
    expect(turnHints(facts)).toEqual([]);
  });

  it("name a failing connector tool by its label and point to the connector", () => {
    const parts = Array.from({ length: 3 }, () =>
      tool("google_sheets__read_range", {}, "error", "Google Sheets · Read range"),
    );
    const facts = longTurnOfTheCase({ tools: turnToolsOf(parts), approvalWaitsMs: [] });
    expect(turnHints(facts)).toEqual([
      { code: "tool_failing", tool: "Google Sheets · Read range", failures: 3, fix: "connector" },
    ]);
  });

  it("tell the own browser from the person's browser", () => {
    const parts = Array.from({ length: 3 }, () => tool("browser", { action: "read" }, "error"));
    const facts = longTurnOfTheCase({ tools: turnToolsOf(parts), approvalWaitsMs: [] });
    expect(turnHints(facts)).toEqual([{ code: "tool_failing", tool: "browser", failures: 3, fix: "browser" }]);
  });
});

describe("connector for a site", () => {
  const drive: ConnectedConnector = { name: "Google Drive", catalogId: "google-drive", url: null };

  it("prefers the connector made for the kind of file", () => {
    const site = new URL(sheetUrl);
    expect(connectorForSite(site, [drive, sheetsConnector])?.name).toBe("Google Sheets");
    expect(connectorForSite(site, [drive])?.name).toBe("Google Drive");
  });

  it("finds a company connector by its server address or its name", () => {
    const byUrl: ConnectedConnector = {
      name: "Planilhas",
      catalogId: null,
      url: "https://sheetsmcp.googleapis.com/mcp/v1",
    };
    const byName: ConnectedConnector = { name: "github", catalogId: null, url: null };
    expect(connectorForSite(new URL(sheetUrl), [byUrl])?.name).toBe("Planilhas");
    expect(connectorForSite(new URL("https://github.com/northwind/site/issues/4"), [byName])?.name).toBe("github");
  });

  it("matches subdomains but not look-alike hosts", () => {
    const notion: ConnectedConnector = { name: "Notion", catalogId: "notion", url: null };
    expect(connectorForSite(new URL("https://www.notion.so/page"), [notion])?.name).toBe("Notion");
    expect(connectorForSite(new URL("https://notnotion.so/page"), [notion])).toBeNull();
  });
});
