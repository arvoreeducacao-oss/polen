import { afterEach, describe, expect, it } from "vitest";
import type { ResearchRun } from "@polen/shared";
import type { ToolHandler } from "../../../chat/turn-runner.ts";
import { testEngine, type TestEngine } from "../test/engine.ts";
import { ResearchRepository, normalizeUrl } from "./repository.ts";
import { researchInstructions, researchTools } from "./tools.ts";

let current: TestEngine | null = null;

afterEach(() => {
  current?.close();
  current = null;
});

async function setup() {
  current = await testEngine();
  const { repository } = current.engine.services;
  const conversation = await repository.createConversation({
    kind: "chat",
    projectId: null,
    model: null,
    effort: null,
  });
  const assistant = await repository.insertMessage({
    conversationId: conversation.id,
    seq: 1,
    role: "assistant",
    parts: [],
    status: "streaming",
    model: null,
    modelLabel: null,
    connectionLabel: null,
    compareGroup: null,
  });
  const research = new ResearchRepository(current.engine.database.db);
  const tools = researchTools({ research, chats: repository });
  const tool = (name: string): ToolHandler => {
    const found = tools.find((candidate) => candidate.definition.name === name);
    if (!found) throw new Error(name);
    return found;
  };
  const run = (name: string, input: unknown) =>
    tool(name).run(input, { conversationId: conversation.id, signal: new AbortController().signal });
  return { ...current, conversation, assistant, research, run };
}

describe("normalizeUrl", () => {
  it("ignores fragments, tracking parameters and a trailing slash", () => {
    expect(normalizeUrl("https://example.com/a/?utm_source=x#top")).toBe(normalizeUrl("https://example.com/a"));
  });
});

describe("research tools", () => {
  it("plan, number sources once and finish", async () => {
    const { run, get, conversation } = await setup();
    expect((await run("research_progress", { step: 1, status: "running" })).output).toMatch(/research_plan first/);
    await run("research_plan", { steps: ["Find published policies", "Compare approvals", "Write the report"] });
    await run("research_progress", { step: 1, status: "running" });
    const first = await run("research_progress", {
      step: 1,
      status: "done",
      sources: [
        { url: "https://handbook.example.com/ai-policy", title: "AI use policy" },
        { url: "https://law.example.org/guide", title: "Privacy guide" },
      ],
    });
    expect(first.output).toContain("[1] https://handbook.example.com/ai-policy");
    expect(first.output).toContain("[2] https://law.example.org/guide");
    expect(first.output).toContain("Continue with step 2.");

    const again = await run("research_progress", {
      step: 2,
      status: "done",
      sources: [{ url: "https://handbook.example.com/ai-policy/#rules", title: "AI use policy" }],
    });
    expect(again.output).toContain("[1] https://handbook.example.com/ai-policy");

    const runs = (await (await get(`/api/research/conversations/${conversation.id}`)).json()) as {
      runs: ResearchRun[];
    };
    expect(runs.runs[0]?.sources.map((source) => source.domain)).toEqual(["handbook.example.com", "law.example.org"]);
    expect(runs.runs[0]?.steps.map((step) => step.status)).toEqual(["done", "done", "pending"]);
    expect(runs.runs[0]?.status).toBe("researching");

    const last = await run("research_progress", { step: 3, status: "done" });
    expect(last.output).toContain("Write the final report now");
  });

  it("tell the model to stop when the person asks to write now", async () => {
    const { run, send, get, conversation } = await setup();
    await run("research_plan", { steps: ["One", "Two", "Three"] });
    expect((await send(`/api/research/conversations/${conversation.id}/wrap-up`, "POST")).status).toBe(200);
    const result = await run("research_progress", { step: 1, status: "done" });
    expect(result.output).toContain("Do not search again");
    const runs = (await (await get(`/api/research/conversations/${conversation.id}`)).json()) as {
      runs: ResearchRun[];
    };
    expect(runs.runs[0]?.status).toBe("writing");
  });

  it("reject steps outside the plan and bad sources", async () => {
    const { run } = await setup();
    await run("research_plan", { steps: ["One", "Two"] });
    expect((await run("research_progress", { step: 5, status: "done" })).isError).toBe(true);
    expect(
      (await run("research_progress", { step: 1, status: "done", sources: [{ url: "not a url", title: "x" }] }))
        .isError,
    ).toBe(true);
  });

  it("warn models without web search", () => {
    expect(researchInstructions(false)).toContain("no web search");
    expect(researchInstructions(true)).not.toContain("no web search");
  });
});
