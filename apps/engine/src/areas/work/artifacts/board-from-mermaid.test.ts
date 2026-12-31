import { afterEach, describe, expect, it } from "vitest";
import { boardKindSpec, parseEditableContent, type ArtifactSummary, type ArtifactVersionInfo } from "@polen/shared";
import { testEngine, type TestEngine } from "../test/engine.ts";
import { ArtifactRepository } from "./repository.ts";

let current: TestEngine | null = null;

afterEach(() => {
  current?.close();
  current = null;
});

const requestPath = "flowchart LR\n  browser[Browser] --> cdn[CDN]\n  cdn --> gateway[API gateway]";

async function setup() {
  current = await testEngine();
  const { repository } = current.engine.services;
  const artifacts = new ArtifactRepository(current.engine.database.db);
  const conversation = await repository.createConversation({
    kind: "chat",
    projectId: null,
    model: null,
    effort: null,
  });
  return { ...current, artifacts, conversation };
}

function post(send: TestEngine["send"], body: unknown) {
  return send("/api/artifacts/boards", "POST", body);
}

describe("opening a Mermaid diagram on a board", () => {
  it("draws the diagram as an editable board in the same conversation, made by the person", async () => {
    const { send, get, artifacts, conversation } = await setup();
    const response = await post(send, { mermaid: requestPath, title: "Request path", conversationId: conversation.id });
    expect(response.status).toBe(201);
    const created = ((await response.json()) as { artifact: ArtifactSummary }).artifact;
    expect(created).toMatchObject({ kind: "board", title: "Request path", conversationId: conversation.id });
    const version = await artifacts.version(created.id, 1);
    const parsed = parseEditableContent(boardKindSpec, version?.content ?? "");
    expect(parsed.ok).toBe(true);
    const texts = parsed.ok
      ? parsed.content.elements.flatMap((element) => ("text" in element ? [element.text] : []))
      : [];
    expect(texts).toEqual(expect.arrayContaining(["Browser", "CDN", "API gateway"]));
    const detail = (await (await get(`/api/artifacts/${created.id}`)).json()) as { versions: ArtifactVersionInfo[] };
    expect(detail.versions[0]?.author).toEqual({ type: "person" });
  });

  it("makes a board outside any conversation", async () => {
    const { send } = await setup();
    const response = await post(send, { mermaid: requestPath, title: "Request path", conversationId: null });
    expect(response.status).toBe(201);
    expect(((await response.json()) as { artifact: ArtifactSummary }).artifact.conversationId).toBeNull();
  });

  it("refuses diagrams the board cannot draw and conversations that do not exist", async () => {
    const { send } = await setup();
    const pie = await post(send, {
      mermaid: 'pie\n  "Sales" : 40\n  "Support" : 60',
      title: "Split",
      conversationId: null,
    });
    expect(pie.status).toBe(400);
    expect(((await pie.json()) as { error: string }).error).toBe("not_a_board_diagram");
    const missing = await post(send, { mermaid: requestPath, title: "Request path", conversationId: "cnv_missing" });
    expect(missing.status).toBe(404);
  });
});
