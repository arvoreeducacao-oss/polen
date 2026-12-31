import { describe, expect, it } from "vitest";
import { liveViewLimits, showLiveViewToolName } from "@polen/shared";
import { liveViewDraft, liveViewInstructions, showLiveViewTool } from "./tool.ts";

const context = { conversationId: "conv_1", signal: new AbortController().signal };

describe("show_live_view tool", () => {
  it("is quiet, drafts while streaming and tells the model how the bridge works", () => {
    const tool = showLiveViewTool();
    expect(tool.definition.name).toBe(showLiveViewToolName);
    expect(tool.quiet).toBe(true);
    expect(tool.draft).toBe(liveViewDraft);
    expect(liveViewInstructions).toContain(showLiveViewToolName);
    const schema = JSON.stringify(tool.definition.inputSchema);
    expect(schema).toContain("polen.setState");
    expect(schema).toContain("polen.ask");
  });

  it("returns a ready view part with the table and the source", async () => {
    const result = await showLiveViewTool().run(
      {
        title: "Northwind sales",
        html: "<h3>Northwind sales</h3>",
        table: { columns: ["Region", "Sold"], rows: [["North", 10]] },
        source: "Northwind CRM",
      },
      context,
    );
    expect(result.isError).toBe(false);
    expect(result.parts).toEqual([
      expect.objectContaining({
        type: "live_view",
        status: "ready",
        title: "Northwind sales",
        table: { columns: ["Region", "Sold"], rows: [["North", 10]] },
        source: "Northwind CRM",
      }),
    ]);
    expect(result.output).toContain("Northwind sales");
  });

  it("refuses bad input with a dropped part, so an open draft goes away", async () => {
    const result = await showLiveViewTool().run({ title: "", html: "x".repeat(liveViewLimits.htmlChars + 1) }, context);
    expect(result.isError).toBe(true);
    expect(result.parts).toEqual([expect.objectContaining({ type: "live_view", status: "dropped" })]);
  });

  it("drafts only from an object input and keeps the title within its limit", () => {
    expect(liveViewDraft("text", "call_1")).toBeNull();
    expect(liveViewDraft([], "call_1")).toBeNull();
    const draft = liveViewDraft({ title: ` ${"T".repeat(300)} ` }, "call_1");
    expect(draft?.title).toHaveLength(liveViewLimits.title);
    expect(draft).toEqual(expect.objectContaining({ id: "draft_call_1", status: "building", html: "" }));
  });
});
