import { afterEach, describe, expect, it } from "vitest";
import { documentSpec, parseEditableContent, type ArtifactSummary, type ArtifactVersionInfo } from "@polen/shared";
import { testEngine, type TestEngine } from "../test/engine.ts";
import { ArtifactRepository } from "./repository.ts";

let current: TestEngine | null = null;

afterEach(() => {
  current?.close();
  current = null;
});

async function setup(kind: "markdown" | "html", content: string) {
  current = await testEngine();
  const { repository } = current.engine.services;
  const artifacts = new ArtifactRepository(current.engine.database.db);
  const conversation = await repository.createConversation({
    kind: "chat",
    projectId: null,
    model: null,
    effort: null,
  });
  const artifact = await artifacts.create({
    conversationId: conversation.id,
    projectId: null,
    title: "Q3 kickoff",
    kind,
    language: null,
    content,
    author: { type: "ai", model: "Sonnet 5.5" },
  });
  return { ...current, artifacts, artifact, conversation };
}

describe("making a document from a markdown artifact", () => {
  it("creates an editable document in the same conversation, made by the person", async () => {
    const { send, get, artifacts, artifact, conversation } = await setup(
      "markdown",
      "# Q3 kickoff\n\n- Hire\n- Train\n\n[plan](https://example.com/plan)",
    );
    const response = await send(`/api/artifacts/${artifact.id}/versions/1/document`, "POST");
    expect(response.status).toBe(201);
    const created = ((await response.json()) as { artifact: ArtifactSummary }).artifact;
    expect(created).toMatchObject({ kind: "document", title: "Q3 kickoff", conversationId: conversation.id });
    const version = await artifacts.version(created.id, 1);
    const parsed = parseEditableContent(documentSpec, version?.content ?? "");
    expect(parsed.ok && parsed.content.blocks.map((block) => block.type)).toEqual([
      "heading",
      "bulletListItem",
      "bulletListItem",
      "paragraph",
    ]);
    const detail = (await (await get(`/api/artifacts/${created.id}`)).json()) as { versions: ArtifactVersionInfo[] };
    expect(detail.versions[0]?.author).toEqual({ type: "person" });
    expect((await artifacts.get(artifact.id))?.latestVersion).toBe(1);
  });

  it("refuses other kinds and missing versions", async () => {
    const { send, artifact } = await setup("html", "<p>Hello</p>");
    expect((await send(`/api/artifacts/${artifact.id}/versions/1/document`, "POST")).status).toBe(400);
    expect((await send(`/api/artifacts/${artifact.id}/versions/9/document`, "POST")).status).toBe(404);
  });

  it("checks a person's draft of a document against the document format", async () => {
    const { send, artifacts, conversation } = await setup("markdown", "# x");
    const document = await artifacts.create({
      conversationId: conversation.id,
      projectId: null,
      title: "Plan",
      kind: "document",
      language: null,
      content: JSON.stringify({ schemaVersion: 1, blocks: [] }),
    });
    const unsafe = JSON.stringify({
      schemaVersion: 1,
      blocks: [{ id: "b1", type: "paragraph", content: [{ type: "link", href: "javascript:alert(1)", content: [] }] }],
    });
    const refused = await send(`/api/artifacts/${document.id}/draft`, "PUT", { baseVersion: 1, content: unsafe });
    expect(refused.status).toBe(400);
    const fine = JSON.stringify({
      schemaVersion: 1,
      blocks: [{ id: "b1", type: "paragraph", content: [{ type: "text", text: "Hello", styles: {} }] }],
    });
    expect((await send(`/api/artifacts/${document.id}/draft`, "PUT", { baseVersion: 1, content: fine })).status).toBe(
      200,
    );
  });
});
