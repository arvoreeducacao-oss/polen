import { afterEach, describe, expect, it } from "vitest";
import { ArtifactToolResult } from "@polen/shared";
import type { ToolHandler } from "../../../chat/turn-runner.ts";
import { testEngine, type TestEngine } from "../test/engine.ts";
import { ArtifactRepository } from "./repository.ts";
import { applyEdits, artifactTools } from "./tools.ts";

let current: TestEngine | null = null;

afterEach(() => {
  current?.close();
  current = null;
});

async function setup() {
  current = await testEngine();
  const { repository } = current.engine.services;
  const artifacts = new ArtifactRepository(current.engine.database.db);
  const tools = artifactTools({ artifacts, chats: repository });
  const conversation = await repository.createConversation({
    kind: "chat",
    projectId: null,
    model: null,
    effort: null,
  });
  const other = await repository.createConversation({ kind: "chat", projectId: null, model: null, effort: null });
  const tool = (name: string): ToolHandler => {
    const found = tools.find((candidate) => candidate.definition.name === name);
    if (!found) throw new Error(name);
    return found;
  };
  const run = (name: string, input: unknown, conversationId = conversation.id) =>
    tool(name).run(input, { conversationId, signal: new AbortController().signal });
  return { artifacts, tools, run, conversation, other };
}

describe("applyEdits", () => {
  it("replaces text that appears once", () => {
    expect(applyEdits("price: 10\nseats: 5", [{ find: "10", replace: "12" }])).toEqual({
      ok: true,
      content: "price: 12\nseats: 5",
    });
  });

  it("refuses text that is missing or repeated", () => {
    expect(applyEdits("a a", [{ find: "a", replace: "b" }]).ok).toBe(false);
    expect(applyEdits("a", [{ find: "c", replace: "b" }]).ok).toBe(false);
  });
});

describe("artifact tools", () => {
  it("describe their input as JSON schema objects", async () => {
    const { tools } = await setup();
    const definitions = tools.map((tool) => tool.definition);
    expect(definitions.map((definition) => definition.name)).toEqual([
      "create_artifact",
      "update_artifact",
      "read_artifact",
    ]);
    for (const definition of definitions) {
      expect(definition.inputSchema).toHaveProperty("properties");
      expect(definition.inputSchema).not.toHaveProperty("$schema");
    }
  });

  it("create a version, edit it and read it back", async () => {
    const { run, artifacts, conversation } = await setup();
    const created = await run("create_artifact", {
      title: "Pricing calculator",
      kind: "react",
      language: "jsx",
      content: "export default function App() { return <p>Seats: 10</p>; }",
    });
    expect(created.isError).toBe(false);
    const info = ArtifactToolResult.parse(JSON.parse(created.output));
    expect(info.version).toBe(1);
    expect(created.parts).toEqual([
      { type: "artifact", artifactId: info.artifactId, version: 1, title: "Pricing calculator", kind: "react" },
    ]);

    const updated = await run("update_artifact", {
      id: info.artifactId,
      edits: [{ find: "Seats: 10", replace: "Seats: 64" }],
    });
    expect(updated.isError).toBe(false);
    expect(ArtifactToolResult.parse(JSON.parse(updated.output)).version).toBe(2);
    expect(updated.parts?.[0]).toMatchObject({ change: { unit: "line", changed: 1, added: 0, removed: 0 } });

    const read = await run("read_artifact", { id: info.artifactId });
    expect(read.output).toContain("Seats: 64");
    const first = await run("read_artifact", { id: info.artifactId, version: 1 });
    expect(first.output).toContain("Seats: 10");

    const listed = await artifacts.list({ conversationId: conversation.id, limit: 10 });
    expect(listed.map((artifact) => artifact.latestVersion)).toEqual([2]);
    expect((await artifacts.versions(info.artifactId)).map((version) => version.version)).toEqual([2, 1]);
  });

  it("keep artifacts inside their conversation", async () => {
    const { run, other } = await setup();
    const created = await run("create_artifact", { title: "Notes", kind: "markdown", content: "# Notes" });
    const { artifactId } = ArtifactToolResult.parse(JSON.parse(created.output));
    const foreign = await run("update_artifact", { id: artifactId, content: "# Changed" }, other.id);
    expect(foreign.isError).toBe(true);
    expect((await run("read_artifact", { id: artifactId }, other.id)).isError).toBe(true);
  });

  it("show the model the images of a document, those in table cells too", async () => {
    current = await testEngine();
    const { repository } = current.engine.services;
    const artifacts = new ArtifactRepository(current.engine.database.db);
    const asked: string[] = [];
    const files = {
      toProviderBlock: async (id: string) => {
        asked.push(id);
        return { type: "image" as const, mime: "image/png", base64: `png-of-${id}` };
      },
    };
    const conversation = await repository.createConversation({
      kind: "chat",
      projectId: null,
      model: null,
      effort: null,
    });
    const shot = "file_0123456789abcdef";
    const content = {
      schemaVersion: 1,
      blocks: [
        {
          id: "table",
          type: "table",
          content: {
            type: "tableContent",
            headerRows: 1,
            rows: [
              { cells: [{ type: "tableCell", content: [{ type: "text", text: "Print" }] }] },
              {
                cells: [{ type: "tableCell", content: [{ type: "text", text: "menu", styles: { imageFile: shot } }] }],
              },
              {
                cells: [{ type: "tableCell", content: [{ type: "text", text: "again", styles: { imageFile: shot } }] }],
              },
            ],
          },
        },
      ],
    };
    const document = await artifacts.create({
      conversationId: conversation.id,
      projectId: null,
      title: "Points",
      kind: "document",
      language: null,
      content: JSON.stringify(content),
    });
    const read = artifactTools({ artifacts, chats: repository, files }).find(
      (tool) => tool.definition.name === "read_artifact",
    );
    const result = await read?.run(
      { id: document.id },
      { conversationId: conversation.id, signal: new AbortController().signal },
    );
    expect(result?.images).toEqual([{ mime: "image/png", base64: `png-of-${shot}` }]);
    expect(asked).toEqual([shot]);
  });

  it("explain bad input to the model", async () => {
    const { run } = await setup();
    const result = await run("create_artifact", { title: "", kind: "spreadsheet", content: "x" });
    expect(result.isError).toBe(true);
    expect(result.output).toMatch(/Invalid input/);
  });
});
