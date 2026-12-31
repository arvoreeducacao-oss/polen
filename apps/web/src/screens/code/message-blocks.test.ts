import { describe, expect, it } from "vitest";
import type { MessagePart } from "@polen/shared";
import { messageBlocks, sidePanelOpen, withoutSidePanel } from "./message-blocks.ts";

function tool(id: string, name: string): MessagePart {
  return { type: "tool", id, name, title: null, input: {}, output: "", status: "done" };
}

function artifact(artifactId: string, version: number, title = "Q3 kickoff"): MessagePart {
  return { type: "artifact", artifactId, version, title, kind: "document" };
}

describe("messageBlocks", () => {
  it("shows a card for a document created in a chat that works with files", () => {
    const blocks = messageBlocks([
      tool("call_1", "create_document"),
      artifact("art_northwind", 1),
      { type: "text", text: "The summary is ready." },
    ]);
    expect(blocks.map((block) => block.type)).toEqual(["tools", "artifact", "text"]);
    const card = blocks[1];
    expect(card?.type === "artifact" ? card.artifact : null).toMatchObject({
      artifactId: "art_northwind",
      version: 1,
      title: "Q3 kickoff",
      kind: "document",
      edits: 0,
    });
  });

  it("shows one card per document at its latest version", () => {
    const blocks = messageBlocks([
      artifact("art_northwind", 1),
      tool("call_2", "edit_document"),
      artifact("art_northwind", 2, "Q3 kickoff, final"),
    ]);
    const cards = blocks.filter((block) => block.type === "artifact");
    expect(cards).toHaveLength(1);
    expect(cards[0]?.type === "artifact" ? cards[0].artifact : null).toMatchObject({
      version: 2,
      title: "Q3 kickoff, final",
      edits: 1,
    });
  });

  it("shows one card per screens file, at its last mention", () => {
    const screens = (version: number): MessagePart => ({
      type: "screens",
      itemId: "item_1",
      proposal: null,
      title: "Checkout",
      file: "Store",
      screen: null,
      version,
    });
    const blocks = messageBlocks([screens(1), tool("call_3", "screens_write_screen"), screens(2)]);
    expect(blocks.map((block) => block.type)).toEqual(["tools", "screens"]);
  });

  it("keeps tools, reasoning and text as before", () => {
    const blocks = messageBlocks([
      { type: "reasoning", text: "Reading " },
      { type: "reasoning", text: "the folder." },
      tool("call_4", "read_file"),
      tool("call_5", "bash"),
      { type: "text", text: "  " },
      { type: "text", text: "Done." },
    ]);
    expect(blocks).toEqual([
      { type: "reasoning", text: "Reading the folder." },
      { type: "tools", parts: [expect.objectContaining({ id: "call_4" }), expect.objectContaining({ id: "call_5" })] },
      { type: "text", text: "Done.", index: 5 },
    ]);
  });
});

describe("side panel params", () => {
  it("is open for a document or a screens file", () => {
    expect(sidePanelOpen(new URLSearchParams("artifact=art_northwind&v=1"))).toBe(true);
    expect(sidePanelOpen(new URLSearchParams("screens=item_1"))).toBe(true);
    expect(sidePanelOpen(new URLSearchParams("tab=files"))).toBe(false);
  });

  it("closes without touching other params", () => {
    const closed = withoutSidePanel(new URLSearchParams("artifact=art_northwind&v=2&changes=1&versions=1&tab=files"));
    expect(closed.toString()).toBe("tab=files");
  });
});
