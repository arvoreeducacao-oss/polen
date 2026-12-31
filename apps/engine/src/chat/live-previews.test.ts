import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ArtifactPreview, StreamEvent } from "@polen/shared";
import { LivePreviews } from "./live-previews.ts";
import { StreamHub } from "./stream-hub.ts";

const draft = (content: string, artifactId: string | null = null): ArtifactPreview => ({
  artifactId,
  kind: "document",
  title: "Northwind launch plan",
  baseVersion: artifactId ? 3 : null,
  content,
  focus: null,
  activity: null,
});

function setup(artifactId: string | null = null) {
  const hub = new StreamHub();
  const events: StreamEvent[] = [];
  hub.subscribe("conv_1", (event) => events.push(event));
  const seen: unknown[] = [];
  const started: string[] = [];
  const previews = new LivePreviews({
    conversationId: "conv_1",
    messageId: "msg_1",
    hub,
    signal: new AbortController().signal,
    intervalMs: 100,
    started: (id, name) => started.push(`${id}:${name}`),
    tools: [
      {
        definition: { name: "create_document" },
        preview: () => async (input) => {
          seen.push(input);
          const content = (input as { content?: unknown } | null)?.content;
          return typeof content === "string" ? draft(content, artifactId) : null;
        },
      },
      { definition: { name: "web_search" } },
    ],
  });
  return { previews, events, seen, started };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("LivePreviews", () => {
  it("publishes the partial content at most once per interval, with the latest input", async () => {
    const { previews, events, seen } = setup();
    previews.input("call_1", "create_document", '{"title":"Plan","content":"# Lau');
    await vi.advanceTimersByTimeAsync(0);
    previews.input("call_1", "create_document", "nch");
    previews.input("call_1", "create_document", "\\n\\nShip");
    await vi.advanceTimersByTimeAsync(50);
    expect(events).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(60);
    expect(events).toHaveLength(2);
    expect(seen.at(-1)).toEqual({ title: "Plan", content: "# Launch\n\nShip" });
    expect(events.at(-1)).toMatchObject({ type: "artifact_preview", toolCallId: "call_1", result: null });
  });

  it("tells once that a tool with a preview began, with its first piece", () => {
    const { previews, started } = setup();
    previews.input("call_1", "create_document", "{");
    previews.input("call_1", "create_document", '"title"');
    previews.input("call_2", "web_search", "{");
    expect(started).toEqual(["call_1:create_document"]);
  });

  it("ignores tools without a preview", async () => {
    const { previews, events } = setup();
    previews.input("call_2", "web_search", '{"query":"north');
    await vi.advanceTimersByTimeAsync(500);
    expect(events).toEqual([]);
  });

  it("settles with the version the tool made, and stays quiet after", async () => {
    const { previews, events } = setup();
    previews.input("call_1", "create_document", '{"content":"Hello');
    await vi.advanceTimersByTimeAsync(0);
    previews.settle("call_1", [
      { type: "artifact", artifactId: "art_plan", version: 1, title: "Plan", kind: "document" },
    ]);
    previews.input("call_1", "create_document", " world");
    await vi.advanceTimersByTimeAsync(500);
    expect(events.at(-1)).toEqual({
      type: "artifact_preview",
      messageId: "msg_1",
      toolCallId: "call_1",
      preview: null,
      result: { artifactId: "art_plan", version: 1 },
    });
    expect(events).toHaveLength(2);
  });

  it("matches the artifact a bridged tool made, and drops what never finished", async () => {
    const { previews, events } = setup("art_plan");
    previews.input("toolu_1", "create_document", '{"content":"Edit');
    await vi.advanceTimersByTimeAsync(0);
    previews.settleByParts([{ type: "artifact", artifactId: "art_other", version: 2, title: "x", kind: "document" }]);
    expect(events).toHaveLength(1);
    previews.settleByParts([{ type: "artifact", artifactId: "art_plan", version: 4, title: "x", kind: "document" }]);
    expect(events.at(-1)).toMatchObject({ preview: null, result: { artifactId: "art_plan", version: 4 } });
    previews.input("toolu_2", "create_document", '{"content":"Next');
    await vi.advanceTimersByTimeAsync(0);
    previews.dispose();
    expect(events.at(-1)).toMatchObject({ toolCallId: "toolu_2", preview: null, result: null });
  });
});

describe("LivePreviews through call_tool", () => {
  it("previews the tool named inside call_tool with its arguments", async () => {
    const { previews, events, seen, started } = setup();
    previews.input("call_1", "call_tool", '{"name":"create_doc');
    await vi.advanceTimersByTimeAsync(0);
    expect(events).toHaveLength(0);
    expect(started).toEqual([]);
    previews.input("call_1", "call_tool", 'ument","arguments":{"title":"Plan","content":"# Launch');
    await vi.advanceTimersByTimeAsync(200);
    expect(seen.at(-1)).toEqual({ title: "Plan", content: "# Launch" });
    expect(events.at(-1)).toMatchObject({ type: "artifact_preview", toolCallId: "call_1" });
    expect(started).toEqual(["call_1:create_document"]);
  });

  it("stays quiet when call_tool runs a tool without a preview", async () => {
    const { previews, events } = setup();
    previews.input("call_2", "call_tool", '{"name":"web_search","arguments":{"query":"northwind"');
    await vi.advanceTimersByTimeAsync(200);
    previews.input("call_2", "call_tool", "}}");
    await vi.advanceTimersByTimeAsync(200);
    expect(events).toHaveLength(0);
  });
});
