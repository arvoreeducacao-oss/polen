import { afterEach, describe, expect, it } from "vitest";
import { ArtifactToolResult } from "@polen/shared";
import { BoardScene } from "@polen/shared/board";
import type { ToolHandler } from "../../../../chat/turn-runner.ts";
import { testEngine, type TestEngine } from "../../test/engine.ts";
import { ArtifactRepository } from "../../artifacts/repository.ts";
import { artifactTools } from "../../artifacts/tools.ts";
import { boardKind } from "./kind.ts";
import { editableKindFor } from "../registry.ts";

let current: TestEngine | null = null;

afterEach(() => {
  current?.close();
  current = null;
});

async function setup() {
  current = await testEngine();
  const { repository } = current.engine.services;
  const artifacts = new ArtifactRepository(current.engine.database.db);
  const tools: ToolHandler[] = [
    ...artifactTools({ artifacts, chats: repository }),
    ...boardKind.tools({ artifacts, chats: repository, files: current.engine.services.files }),
  ];
  const conversation = await repository.createConversation({
    kind: "chat",
    projectId: null,
    model: null,
    effort: null,
  });
  const run = (name: string, input: unknown) => {
    const tool = tools.find((candidate) => candidate.definition.name === name);
    if (!tool) throw new Error(name);
    return tool.run(input, { conversationId: conversation.id, signal: new AbortController().signal });
  };
  return { artifacts, run };
}

describe("board kind", () => {
  it("is registered with create_board and edit_board", () => {
    expect(editableKindFor("board")).toBe(boardKind);
    expect(boardKind.tools({} as never).map((tool) => tool.definition.name)).toEqual(["create_board", "edit_board"]);
    expect(JSON.stringify(boardKind.tools({} as never).map((tool) => tool.definition.inputSchema))).not.toContain(
      "prefixItems",
    );
  });

  it("draws a board from Mermaid, reads it back and edits it as a new version", async () => {
    const { artifacts, run } = await setup();
    const created = await run("create_board", {
      title: "Northwind onboarding",
      content: { mermaid: "flowchart LR\n  signed[Contract signed] --> kickoff[Kickoff call]" },
    });
    expect(created.isError).toBe(false);
    const { artifactId } = ArtifactToolResult.parse(JSON.parse(created.output));
    const stored = await artifacts.version(artifactId, 1);
    expect(BoardScene.safeParse(JSON.parse(stored?.content ?? "")).success).toBe(true);

    const read = await run("read_artifact", { id: artifactId });
    expect(read.output).toContain('kickoff rectangle, "Kickoff call"');

    const edited = await run("edit_board", {
      id: artifactId,
      baseVersion: 1,
      operations: [
        { op: "update", id: "kickoff", text: "Kickoff call with Northwind", color: "blue" },
        { op: "add", elements: [{ id: "training", type: "rectangle", text: "Training" }] },
      ],
    });
    expect(edited.isError).toBe(false);
    expect(JSON.parse(edited.output).message).toContain("Saved as version 2.");
    expect(JSON.parse(edited.output).message).toContain("New ids: training.");
    const next = BoardScene.parse(JSON.parse((await artifacts.version(artifactId, 2))?.content ?? ""));
    expect(next.elements.some((element) => element.id === "training")).toBe(true);
  });

  it("sends input problems back to the model", async () => {
    const { run } = await setup();
    await expect(
      run("create_board", { title: "Broken", content: { mermaid: "flowchart LR\n  A -->" } }),
    ).rejects.toThrow("does not parse");
    const created = await run("create_board", {
      title: "Ideas",
      content: { elements: [{ type: "sticky", text: "Templates" }] },
    });
    const { artifactId } = ArtifactToolResult.parse(JSON.parse(created.output));
    const edited = await run("edit_board", { id: artifactId, operations: [{ op: "delete", ids: ["ghost"] }] });
    expect(edited).toMatchObject({
      output: expect.stringContaining("Op 1: there is no element ghost on the board."),
      isError: true,
    });
  });
});
