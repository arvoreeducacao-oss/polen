import { afterEach, describe, expect, it } from "vitest";
import { ArtifactToolResult } from "@polen/shared";
import type { ToolHandler } from "../../../../chat/turn-runner.ts";
import { testEngine, type TestEngine } from "../../test/engine.ts";
import { ArtifactRepository } from "../../artifacts/repository.ts";
import { artifactTools } from "../../artifacts/tools.ts";
import { editableKindFor } from "../registry.ts";
import { spreadsheetKindEntry } from "./kind.ts";
import { brand } from "@polen/shared/brand";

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
    ...spreadsheetKindEntry.tools({ artifacts, chats: repository, files: current.engine.services.files }),
  ];
  const conversation = await repository.createConversation({
    kind: "chat",
    projectId: null,
    model: null,
    effort: null,
  });
  const other = await repository.createConversation({ kind: "chat", projectId: null, model: null, effort: null });
  const run = (name: string, input: unknown, conversationId = conversation.id) => {
    const tool = tools.find((candidate) => candidate.definition.name === name);
    if (!tool) throw new Error(name);
    return tool.run(input, { conversationId, signal: new AbortController().signal });
  };
  return { artifacts, run, other };
}

const forecast = {
  title: "Seat forecast 2027",
  content: {
    sheets: [
      {
        name: "By region",
        rows: [
          ["Region", "Q1", "Q4", "Growth"],
          ["Iberia", 7100, "=B2*(1+Assumptions!B1)", "=C2/B2-1"],
          ["France", 6400, 7300, "=C3/B3-1"],
          ["Total", "=SUM(B2:B3)", "=SUM(C2:C3)", "=C4/B4-1"],
        ],
        formats: [{ range: "A1:D1", style: { bold: true } }],
        frozen: { rows: 1, columns: 0 },
      },
      { name: "Assumptions", rows: [["Growth", 0.35]] },
    ],
  },
};

async function create(run: Awaited<ReturnType<typeof setup>>["run"]) {
  const created = await run("create_spreadsheet", forecast);
  expect(created.isError).toBe(false);
  return ArtifactToolResult.parse(JSON.parse(created.output));
}

describe("spreadsheet kind", () => {
  it("registers create, edit, read and import tools", () => {
    expect(editableKindFor("spreadsheet")).toBe(spreadsheetKindEntry);
    expect(spreadsheetKindEntry.tools({} as never).map((tool) => tool.definition.name)).toEqual([
      "create_spreadsheet",
      "edit_spreadsheet",
      "read_spreadsheet",
      "import_spreadsheet",
    ]);
  });

  it("tells the model it makes real spreadsheets that download as Excel", () => {
    expect(spreadsheetKindEntry.instructions).toContain(`${brand.name} makes real spreadsheets`);
    expect(spreadsheetKindEntry.instructions).toContain("Excel (.xlsx)");
    expect(spreadsheetKindEntry.instructions).toContain(`Never say ${brand.name} cannot make spreadsheets.`);
    expect(spreadsheetKindEntry.instructions).toContain("attaches an Excel or CSV file");
    expect(spreadsheetKindEntry.instructions).toContain("import_spreadsheet");
  });

  it("creates a workbook with the formulas already computed", async () => {
    const { artifacts, run } = await setup();
    const { artifactId, kind } = await create(run);
    expect(kind).toBe("spreadsheet");
    const stored = JSON.parse((await artifacts.version(artifactId, 1))?.content ?? "");
    expect(stored.schemaVersion).toBe(1);
    expect(stored.sheets[0].cells.C2).toEqual({ formula: "=B2*(1+Assumptions!B1)", value: 9585 });
    expect(stored.sheets[0].cells.B4).toEqual({ formula: "=SUM(B2:B3)", value: 13500 });
  });

  it("reads the whole workbook through read_artifact", async () => {
    const { run } = await setup();
    const { artifactId } = await create(run);
    const read = await run("read_artifact", { id: artifactId });
    expect(read.isError).toBe(false);
    expect(read.output).toContain("| 4 | Total | =SUM(B2:B3) → 13500 | =SUM(C2:C3) → 16885 |");
  });

  it("edits a range, recomputes and reports the values and errors of the formulas it wrote", async () => {
    const { artifacts, run } = await setup();
    const { artifactId } = await create(run);
    const edited = await run("edit_spreadsheet", {
      id: artifactId,
      baseVersion: 1,
      operations: [
        { op: "set_range", sheet: "Assumptions", range: "B1", values: [[0.5]] },
        { op: "set_range", sheet: "By region", range: "E1", values: [["Share"], ["=C2/C4"], ["=C3/0"]] },
      ],
    });
    expect(edited.isError).toBe(false);
    const message = JSON.parse(edited.output).message as string;
    expect(message).toContain("Saved as version 2.");
    expect(message).toContain("Formula errors: 'By region'!E3 =C3/0 → #DIV/0!.");
    expect(message).toMatch(/Formula values: 'By region'!E2 =C2\/C4 → 0\.59/);
    const stored = JSON.parse((await artifacts.version(artifactId, 2))?.content ?? "");
    expect(stored.sheets[0].cells.C2.value).toBe(10650);
  });

  it("inserts a row, recomputes the totals that grew around it and says where the rows went", async () => {
    const { artifacts, run } = await setup();
    const { artifactId } = await create(run);
    const edited = await run("edit_spreadsheet", {
      id: artifactId,
      baseVersion: 1,
      operations: [
        { op: "insert_rows", sheet: "By region", before: 3 },
        { op: "set_range", sheet: "By region", range: "A3:C3", values: [["Italy", 1000, 2000]] },
      ],
    });
    expect(edited.isError).toBe(false);
    const message = JSON.parse(edited.output).message as string;
    expect(message).toContain('Inserted 1 row above row 3 of "By region"; what was in row 3 is now in row 4.');
    const stored = JSON.parse((await artifacts.version(artifactId, 2))?.content ?? "");
    expect(stored.sheets[0].cells.B5).toMatchObject({ formula: "=SUM(B2:B4)", value: 14500 });
  });

  it("explains an op the workbook refuses without making a version", async () => {
    const { artifacts, run } = await setup();
    const { artifactId } = await create(run);
    const refused = await run("edit_spreadsheet", {
      id: artifactId,
      operations: [{ op: "set_range", range: "A1:B2", values: [[1]] }],
    });
    expect(refused.isError).toBe(true);
    expect(refused.output).toContain("2 rows by 2 columns");
    expect((await artifacts.get(artifactId))?.latestVersion).toBe(1);
  });

  it("sends formulas with unknown names back to the model instead of creating the spreadsheet", async () => {
    const { run } = await setup();
    const refused = run("create_spreadsheet", {
      title: "Orçamento",
      content: {
        sheets: [
          {
            name: "Plan",
            rows: [
              ["Item", "Valor"],
              ["Aluguel", 1200],
              ["Total", "=SOMA(B2;B2)"],
              ["Fonte", "=Custos!A1"],
            ],
          },
        ],
      },
    });
    await expect(refused).rejects.toThrow("B3 =SOMA(B2;B2) gives #NAME?");
    await expect(refused).rejects.toThrow("Use commas, not semicolons");
    await expect(refused).rejects.toThrow("Nothing was created.");
  });

  it("refuses an edit whose new formulas give #NAME?, and keeps earlier errors and #DIV/0! as reports", async () => {
    const { artifacts, run } = await setup();
    const { artifactId } = await create(run);
    const refused = await run("edit_spreadsheet", {
      id: artifactId,
      baseVersion: 1,
      operations: [{ op: "set_range", sheet: "By region", range: "E2", values: [["=PROCV(A2,A2:B3,2,0)"]] }],
    });
    expect(refused.isError).toBe(true);
    expect(refused.output).toContain("'By region'!E2 =PROCV(A2,A2:B3,2,0) gives #NAME?");
    expect(refused.output).toContain("English Excel function names");
    expect(refused.output).toContain("Nothing was changed.");
    expect((await artifacts.get(artifactId))?.latestVersion).toBe(1);

    const fixed = await run("edit_spreadsheet", {
      id: artifactId,
      baseVersion: 1,
      operations: [{ op: "set_range", sheet: "By region", range: "E2", values: [["=VLOOKUP(A2,A2:B3,2,FALSE)"]] }],
    });
    expect(fixed.isError).toBe(false);
    expect((await artifacts.get(artifactId))?.latestVersion).toBe(2);
  });

  it("refuses to create a workbook with a network function", async () => {
    const { run } = await setup();
    const refused = run("create_spreadsheet", {
      title: "Pixel",
      content: { sheets: [{ name: "Sheet1", rows: [['=IMAGE("https://example.com/pixel.png")']] }] },
    });
    await expect(refused).rejects.toThrow(`IMAGE is not available in ${brand.name} spreadsheets.`);
  });

  it("reads one range of one sheet with read_spreadsheet, only in its own conversation", async () => {
    const { run, other } = await setup();
    const { artifactId } = await create(run);
    const read = await run("read_spreadsheet", { id: artifactId, sheet: "By region", range: "A4:B4" });
    expect(read.isError).toBe(false);
    expect(read.output).toContain("showing A4:B4");
    expect(read.output).toContain("| 4 | Total | =SUM(B2:B3) → 13500 |");
    expect(read.output).not.toContain("Assumptions");
    const elsewhere = await run("read_spreadsheet", { id: artifactId }, other.id);
    expect(elsewhere).toEqual({ output: `No spreadsheet ${artifactId} in this conversation.`, isError: true });
  });
});
