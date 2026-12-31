import { eq } from "drizzle-orm";
import { strToU8, zipSync } from "fflate";
import { afterEach, describe, expect, it } from "vitest";
import type { Project, ProjectContext, ProjectFile, ProjectChat } from "@polen/shared";
import { messages } from "../../../db/schema.ts";
import { testEngine, type TestEngine } from "../test/engine.ts";
import { contextUsage, projectInstructions, projectTools } from "./context.ts";
import { estimateTokens, extractText } from "./extract.ts";
import { ProjectRepository } from "./repository.ts";

let current: TestEngine | null = null;

afterEach(() => {
  current?.close();
  current = null;
});

type Detail = { project: Project; files: ProjectFile[]; chats: ProjectChat[]; context: ProjectContext };

async function setup() {
  current = await testEngine();
  const { send, get, engine } = current;
  const created = (await (
    await send("/api/projects", "POST", {
      name: "Customer Success",
      description: "Churn, renewals and support playbooks.",
      instructions: "Answer in Portuguese. Numbers come from the churn CSV.",
    })
  ).json()) as { project: Project };
  const file = await engine.services.files.save({
    name: "churn_q3.csv",
    mime: "text/csv",
    bytes: new TextEncoder().encode("plan,q2,q3\nStarter,3.1,5.4\nTeam,1.8,1.9\n"),
  });
  return { send, get, engine, project: created.project, file };
}

describe("extractText", () => {
  it("reads text files and refuses binary ones", async () => {
    const text = await extractText({ name: "notes.md", mime: "" }, new TextEncoder().encode("# Notes\r\nok"));
    expect(text).toEqual({ text: "# Notes\nok", pages: null });
    expect(await extractText({ name: "photo.png", mime: "image/png" }, new Uint8Array([137, 80]))).toBeNull();
  });

  it("reads a Word document and refuses one that inflates past the document limit", async () => {
    const docx = {
      name: "renewals.docx",
      mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    };
    const documentXml = (text: string) =>
      `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`;
    const small = zipSync({ "word/document.xml": strToU8(documentXml("Northwind renewal plan")) });
    expect((await extractText(docx, small))?.text.trim()).toBe("Northwind renewal plan");
    const inflated = zipSync({ "word/document.xml": strToU8(documentXml("a".repeat(60 * 1024 * 1024))) }, { level: 1 });
    expect(inflated.byteLength).toBeLessThan(1024 * 1024);
    expect(await extractText(docx, inflated)).toBeNull();
  }, 30_000);

  it("estimates about four characters per token", () => {
    expect(estimateTokens("abcdefgh")).toBe(2);
  });
});

describe("project context", () => {
  it("puts small files in the prompt and asks for large ones by tool", () => {
    const project = {
      id: "prj_1",
      name: "Northwind",
      description: "",
      instructions: "Be brief.",
      model: null,
      fallback: null,
      pinned: false,
      createdAt: "",
      updatedAt: "",
    };
    const small = [{ fileId: "f1", name: "a.md", text: "alpha", tokens: 2 }];
    const inline = projectInstructions(project, small, contextUsage(small, 200_000));
    expect(inline).toContain("<project_instructions>\nBe brief.\n</project_instructions>");
    expect(inline).toContain('<file name="a.md">\nalpha\n</file>');

    const large = [{ fileId: "f2", name: "big.txt", text: "x", tokens: 160_000 }];
    const usage = contextUsage(large, 1_000_000);
    expect(usage.inPrompt).toBe(false);
    const listed = projectInstructions(project, large, usage);
    expect(listed).toContain("read_project_file");
    expect(listed).not.toContain("<project_files>");
  });
});

describe("project routes", () => {
  it("create, list and update a project", async () => {
    const { send, get, project } = await setup();
    expect(project).not.toHaveProperty("connectorIds");
    expect(project).not.toHaveProperty("memoryScope");
    const updated = (await (
      await send(`/api/projects/${project.id}`, "PATCH", {
        model: { connectionId: "con_a", modelId: "claude-sonnet-5-5" },
        fallback: { connectionId: "con_b", modelId: "gpt-5.5" },
      })
    ).json()) as { project: Project };
    expect(updated.project.fallback?.modelId).toBe("gpt-5.5");
    const listed = (await (await get("/api/projects")).json()) as { projects: { id: string; chatCount: number }[] };
    expect(listed.projects).toEqual([expect.objectContaining({ id: project.id, chatCount: 0 })]);
    expect((await send(`/api/projects/${project.id}`, "PATCH", { name: "" })).status).toBe(400);
  });

  it("pins projects and project chats ahead of newer activity without changing updatedAt", async () => {
    const { send, get, engine, project } = await setup();
    expect(project.pinned).toBe(false);
    const newer = (await (
      await send("/api/projects", "POST", {
        name: "Renewals",
        description: "",
        instructions: "",
      })
    ).json()) as { project: Project };
    await new Promise((resolve) => setTimeout(resolve, 5));
    await send(`/api/projects/${newer.project.id}`, "PATCH", { description: "Q4 renewals" });

    const pinned = (await (await send(`/api/projects/${project.id}`, "PATCH", { pinned: true })).json()) as {
      project: Project;
    };
    expect(pinned.project.pinned).toBe(true);
    expect(pinned.project.updatedAt).toBe(project.updatedAt);

    const listedPinned = (await (await get("/api/projects")).json()) as { projects: { id: string; pinned: boolean }[] };
    expect(listedPinned.projects.map((item) => item.id)).toEqual([project.id, newer.project.id]);

    await send(`/api/projects/${project.id}`, "PATCH", { pinned: false });
    const listedUnpinned = (await (await get("/api/projects")).json()) as { projects: { id: string }[] };
    expect(listedUnpinned.projects.map((item) => item.id)).toEqual([newer.project.id, project.id]);

    const { repository } = engine.services;
    const first = await repository.createConversation({
      kind: "chat",
      projectId: project.id,
      model: null,
      effort: null,
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    const second = await repository.createConversation({
      kind: "chat",
      projectId: project.id,
      model: null,
      effort: null,
    });
    await repository.updateConversation(first.id, { pinned: true });

    const detail = (await (await get(`/api/projects/${project.id}`)).json()) as Detail;
    expect(detail.chats.map((chat) => ({ id: chat.id, pinned: chat.pinned }))).toEqual([
      { id: first.id, pinned: true },
      { id: second.id, pinned: false },
    ]);
  });

  it("read files into the project context and list its chats with a snippet", async () => {
    const { send, get, engine, project, file } = await setup();
    const added = (await (
      await send(`/api/projects/${project.id}/files`, "POST", { fileId: file.id })
    ).json()) as Detail;
    expect(added.files).toEqual([expect.objectContaining({ name: "churn_q3.csv", status: "ready" })]);
    expect(added.context.tokens).toBeGreaterThan(0);
    expect(added.context.inPrompt).toBe(true);

    const { repository } = engine.services;
    const conversation = await repository.createConversation({
      kind: "chat",
      projectId: project.id,
      model: null,
      effort: null,
    });
    await repository.insertMessage({
      conversationId: conversation.id,
      seq: 1,
      role: "assistant",
      parts: [{ type: "text", text: "**Starter** churn went from 3.1% to 5.4%." }],
      status: "done",
      model: null,
      modelLabel: null,
      connectionLabel: null,
      compareGroup: null,
    });
    const hidden = await repository.insertMessage({
      conversationId: conversation.id,
      seq: 2,
      role: "assistant",
      parts: [{ type: "text", text: "An older answer kept as a hidden version." }],
      status: "done",
      model: null,
      modelLabel: null,
      connectionLabel: null,
      compareGroup: null,
    });
    await engine.database.db.update(messages).set({ stashKey: "version-1" }).where(eq(messages.id, hidden.id));
    const detail = (await (await get(`/api/projects/${project.id}`)).json()) as Detail;
    expect(detail.chats).toEqual([
      expect.objectContaining({
        id: conversation.id,
        kind: "chat",
        incognito: false,
        snippet: "Starter churn went from 3.1% to 5.4%.",
      }),
    ]);

    const [tool] = projectTools(new ProjectRepository(engine.database.db));
    const read = await tool!.run(
      { name: "churn_q3.csv", offset: 11 },
      { conversationId: conversation.id, signal: new AbortController().signal },
    );
    expect(read.output.startsWith("Starter,3.1,5.4")).toBe(true);
    const missing = await tool!.run(
      { name: "other.csv" },
      { conversationId: conversation.id, signal: new AbortController().signal },
    );
    expect(missing.isError).toBe(true);

    expect((await send(`/api/projects/${project.id}/files/${file.id}`, "DELETE")).status).toBe(200);
    expect((await send(`/api/projects/${project.id}`, "DELETE")).status).toBe(200);
    expect((await repository.getConversation(conversation.id))?.projectId).toBeNull();
    expect((await get(`/api/projects/${project.id}`)).status).toBe(404);
  });

  it("give every turn in a project its instructions", async () => {
    const { send, engine, project, file } = await setup();
    await send(`/api/projects/${project.id}/files`, "POST", { fileId: file.id });
    const conversation = await engine.services.repository.createConversation({
      kind: "chat",
      projectId: project.id,
      model: null,
      effort: null,
    });
    const instructions = await projectInstructionsFor(engine, conversation.id);
    expect(instructions).toContain("Answer in Portuguese");
    expect(instructions).toContain("Starter,3.1,5.4");
    const outside = await engine.services.repository.createConversation({
      kind: "chat",
      projectId: null,
      model: null,
      effort: null,
    });
    expect(await projectInstructionsFor(engine, outside.id)).not.toContain("Customer Success");
  });
});

async function projectInstructionsFor(engine: TestEngine["engine"], conversationId: string): Promise<string> {
  const contributors = (
    engine.services.chat as unknown as {
      contributors: ((
        id: string,
        request: { webSearch: boolean; research: boolean },
      ) => Promise<{ instructions: string[] }>)[];
    }
  ).contributors;
  const results = await Promise.all(
    contributors.map((contributor) => contributor(conversationId, { webSearch: false, research: false })),
  );
  return results.flatMap((result) => result.instructions).join("\n");
}
