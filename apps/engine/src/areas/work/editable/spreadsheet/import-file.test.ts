import { afterEach, describe, expect, it } from "vitest";
import { ArtifactToolResult } from "@polen/shared";
import { Workbook } from "@polen/shared/spreadsheet";
import { workbookToXlsx } from "@polen/shared/spreadsheet/office-files";
import { testEngine, type TestEngine } from "../../test/engine.ts";
import { ArtifactRepository } from "../../artifacts/repository.ts";
import { spreadsheetKindEntry } from "./kind.ts";
import { brand } from "@polen/shared/brand";

const xlsxMime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

let current: TestEngine | null = null;

afterEach(() => {
  current?.close();
  current = null;
});

const pipeline = Workbook.parse({
  schemaVersion: 1,
  sheets: [
    {
      id: "sheet-1",
      name: "Pipeline",
      cells: {
        A1: { value: "Account" },
        B1: { value: "Seats" },
        A2: { value: "Northwind Iberia" },
        B2: { value: 4200, style: { numberFormat: "#,##0" } },
        A3: { value: "Northwind France" },
        B3: { value: 6200 },
        A4: { value: "Total" },
        B4: { formula: "=SUM(B2:B3)", value: 1 },
        A6: { value: "Owner: Northwind sales" },
      },
      merges: ["A6:B6"],
    },
    { id: "sheet-2", name: "Notes", cells: { A1: { value: "Signed in March" } } },
  ],
});

async function setup() {
  current = await testEngine();
  const { repository, files } = current.engine.services;
  const artifacts = new ArtifactRepository(current.engine.database.db);
  const tools = spreadsheetKindEntry.tools({ artifacts, chats: repository, files });
  const conversation = await repository.createConversation({
    kind: "chat",
    projectId: null,
    model: null,
    effort: null,
  });
  const other = await repository.createConversation({ kind: "chat", projectId: null, model: null, effort: null });
  let seq = 0;
  const attach = async (name: string, mime: string, bytes: Uint8Array, conversationId = conversation.id) => {
    const stored = await files.save({ name, mime, bytes, conversationId });
    seq += 1;
    await repository.insertMessage({
      conversationId,
      seq,
      role: "user",
      parts: [
        { type: "attachment", fileId: stored.id, name: stored.name, mime: stored.mime, size: stored.size },
        { type: "text", text: "Open this as a spreadsheet" },
      ],
      status: "done",
      model: null,
      modelLabel: null,
      connectionLabel: null,
      compareGroup: null,
    });
    return stored;
  };
  const answerWith = async (name: string, mime: string, bytes: Uint8Array, origin?: "connector") => {
    const stored = await files.save({ name, mime, bytes, conversationId: conversation.id });
    seq += 1;
    await repository.insertMessage({
      conversationId: conversation.id,
      seq,
      role: "assistant",
      parts: [
        {
          type: "attachment",
          fileId: stored.id,
          name: stored.name,
          mime: stored.mime,
          size: stored.size,
          ...(origin ? { origin } : {}),
        },
      ],
      status: "done",
      model: null,
      modelLabel: null,
      connectionLabel: null,
      compareGroup: null,
    });
    return stored;
  };
  const run = (input: unknown, conversationId = conversation.id) => {
    const tool = tools.find((candidate) => candidate.definition.name === "import_spreadsheet");
    if (!tool) throw new Error("import_spreadsheet");
    return tool.run(input, { conversationId, signal: new AbortController().signal });
  };
  const stored = async (output: string) => {
    const raw = JSON.parse(output) as { message?: string };
    const result = ArtifactToolResult.parse(raw);
    const artifact = await artifacts.get(result.artifactId);
    const version = await artifacts.version(result.artifactId, 1);
    return {
      result,
      message: raw.message ?? "",
      artifact,
      workbook: Workbook.parse(JSON.parse(version?.content ?? "")),
    };
  };
  return { attach, answerWith, run, stored, conversation, other };
}

describe("import_spreadsheet", () => {
  it("opens an attached Excel file as a spreadsheet with every sheet, its formulas recomputed and its number formats", async () => {
    const { attach, run, stored } = await setup();
    await attach("Q3 pipeline.xlsx", xlsxMime, workbookToXlsx(pipeline));
    const imported = await run({ file: "Q3 pipeline.xlsx" });
    expect(imported.isError).toBe(false);
    const { result, message, artifact, workbook } = await stored(imported.output);
    expect(result.kind).toBe("spreadsheet");
    expect(artifact?.title).toBe("Q3 pipeline");
    expect(message).toContain("Opened Q3 pipeline.xlsx as a spreadsheet the person can edit. Sheets: Pipeline, Notes.");
    expect(workbook.sheets.map((sheet) => sheet.name)).toEqual(["Pipeline", "Notes"]);
    expect(workbook.sheets[0]?.cells.B4).toEqual({ formula: "=SUM(B2:B3)", value: 10400 });
    expect(workbook.sheets[0]?.cells.B2).toEqual({ value: 4200, style: { numberFormat: "#,##0" } });
    expect(workbook.sheets[0]?.merges).toEqual(["A6:B6"]);
  });

  it("opens a file a connector saved in an answer, and not a file the assistant made", async () => {
    const { answerWith, run, stored } = await setup();
    await answerWith("Q3 pipeline.xlsx", xlsxMime, workbookToXlsx(pipeline), "connector");
    await answerWith("summary.csv", "text/csv", new TextEncoder().encode("a,b\n1,2\n"));
    const imported = await run({ file: "Q3 pipeline.xlsx" });
    expect(imported.isError).toBe(false);
    expect((await stored(imported.output)).workbook.sheets.map((sheet) => sheet.name)).toEqual(["Pipeline", "Notes"]);
    expect(await run({ file: "summary.csv" })).toMatchObject({ isError: true });
  });

  it("opens an attached CSV with semicolons under the title the model gives", async () => {
    const { attach, run, stored } = await setup();
    await attach("leads.csv", "text/csv", new TextEncoder().encode("\uFEFFName;Seats\nNorthwind Iberia;4200\n"));
    const imported = await run({ file: "LEADS.CSV", title: "Northwind leads" });
    expect(imported.isError).toBe(false);
    const { artifact, workbook } = await stored(imported.output);
    expect(artifact?.title).toBe("Northwind leads");
    expect(workbook.sheets[0]?.name).toBe("leads");
    expect(workbook.sheets[0]?.cells.B2).toEqual({ value: 4200 });
  });

  it("keeps a network function inert and reports the error it gives", async () => {
    const { attach, run, stored } = await setup();
    const tracked = Workbook.parse({
      schemaVersion: 1,
      sheets: [{ id: "sheet-1", name: "Sheet1", cells: { A1: { formula: '=IMAGE("https://example.com/p.png")' } } }],
    });
    await attach("logo.xlsx", xlsxMime, workbookToXlsx(tracked));
    const imported = await run({ file: "logo.xlsx" });
    expect(imported.isError).toBe(false);
    const { message, workbook } = await stored(imported.output);
    expect(workbook.sheets[0]?.cells.A1?.value).toBe("#NAME?");
    expect(message).toContain(`These formulas give an error in ${brand.name}: A1 #NAME?.`);
  });

  it("finds a file whose name was written with combining accents", async () => {
    const { attach, run } = await setup();
    await attach("Lic\u0327o\u0303es.xlsx", xlsxMime, workbookToXlsx(pipeline));
    expect((await run({ file: "Li\u00e7\u00f5es.xlsx" })).isError).toBe(false);
  });

  it("only opens files attached to its own conversation", async () => {
    const { attach, run, other } = await setup();
    await attach("budget.xlsx", xlsxMime, workbookToXlsx(pipeline), other.id);
    await attach("notes.csv", "text/csv", new TextEncoder().encode("a,b\n1,2\n"));
    expect(await run({ file: "budget.xlsx" })).toEqual({
      output:
        "No attached file named budget.xlsx in this conversation. Attached files: notes.csv. If the file is in a connector such as Google Drive, download it first with that connector's download tool, then open it here by the name the download gives.",
      isError: true,
    });
  });

  it("refuses files that are not spreadsheets or cannot be read", async () => {
    const { attach, run } = await setup();
    await attach("brief.pdf", "application/pdf", new TextEncoder().encode("%PDF-1.7"));
    await attach("broken.xlsx", xlsxMime, new TextEncoder().encode("not a workbook"));
    await attach("blank.csv", "text/csv", new TextEncoder().encode("\n\n"));
    expect(await run({ file: "brief.pdf" })).toEqual({
      output: "brief.pdf is not an Excel or CSV file.",
      isError: true,
    });
    expect((await run({ file: "broken.xlsx" })).output).toContain("broken.xlsx could not be read as a spreadsheet.");
    expect(await run({ file: "blank.csv" })).toEqual({ output: "blank.csv has no cells with content.", isError: true });
  });
});
