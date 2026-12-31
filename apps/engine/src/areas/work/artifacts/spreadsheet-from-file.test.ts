import { afterEach, describe, expect, it } from "vitest";
import { parseEditableContent, type ArtifactSummary, type ArtifactVersionInfo } from "@polen/shared";
import { spreadsheetSpec } from "@polen/shared/spreadsheet";
import { workbookFromCsv, workbookToXlsx } from "@polen/shared/spreadsheet/office-files";
import { testEngine, type TestEngine } from "../test/engine.ts";
import { ArtifactRepository } from "./repository.ts";

let current: TestEngine | null = null;

afterEach(() => {
  current?.close();
  current = null;
});

const xlsxMime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

async function setup() {
  current = await testEngine();
  const { repository, files } = current.engine.services;
  const artifacts = new ArtifactRepository(current.engine.database.db);
  const conversation = await repository.createConversation({
    kind: "chat",
    projectId: null,
    model: null,
    effort: null,
  });
  return { ...current, artifacts, files, conversation };
}

function generatedWorkbook(): Uint8Array {
  const read = workbookFromCsv("Library,Loans\nNorthwind Central,116\nNorthwind East,85", "November");
  if (!read.ok) throw new Error("csv did not parse");
  return workbookToXlsx(read.workbook);
}

function post(send: TestEngine["send"], body: unknown) {
  return send("/api/artifacts/spreadsheets/from-file", "POST", body);
}

describe("opening a saved Excel file as a spreadsheet", () => {
  it("opens a file the assistant generated as an editable spreadsheet in the same conversation", async () => {
    const { send, get, artifacts, files, conversation } = await setup();
    const saved = await files.save({
      name: "Library report November.xlsx",
      mime: xlsxMime,
      bytes: generatedWorkbook(),
      conversationId: conversation.id,
      origin: "generated",
    });
    const response = await post(send, { fileId: saved.id, conversationId: conversation.id });
    expect(response.status).toBe(201);
    const created = ((await response.json()) as { artifact: ArtifactSummary }).artifact;
    expect(created).toMatchObject({
      kind: "spreadsheet",
      title: "Library report November",
      conversationId: conversation.id,
    });
    const version = await artifacts.version(created.id, 1);
    const parsed = parseEditableContent(spreadsheetSpec, version?.content ?? "");
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.content.sheets.map((sheet) => sheet.name)).toEqual(["November"]);
    const detail = (await (await get(`/api/artifacts/${created.id}`)).json()) as { versions: ArtifactVersionInfo[] };
    expect(detail.versions[0]?.author).toEqual({ type: "person" });
  });

  it("refuses files that are not spreadsheets, missing files and missing conversations", async () => {
    const { send, files, conversation } = await setup();
    const notes = await files.save({
      name: "notes.txt",
      mime: "text/plain",
      bytes: new TextEncoder().encode("plain text"),
      conversationId: conversation.id,
      origin: "generated",
    });
    const text = await post(send, { fileId: notes.id, conversationId: conversation.id });
    expect(text.status).toBe(400);
    expect(((await text.json()) as { error: string }).error).toBe("not_a_spreadsheet");
    expect((await post(send, { fileId: "file_missing", conversationId: conversation.id })).status).toBe(404);
    expect((await post(send, { fileId: notes.id, conversationId: "cnv_missing" })).status).toBe(404);
  });
});
