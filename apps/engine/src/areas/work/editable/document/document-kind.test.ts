import { afterEach, describe, expect, it } from "vitest";
import {
  ArtifactToolResult,
  documentCellContent,
  documentInlineText,
  documentSpec,
  parseEditableContent,
  type DocumentContent,
} from "@polen/shared";
import type { ToolHandler } from "../../../../chat/turn-runner.ts";
import { ArtifactRepository } from "../../artifacts/repository.ts";
import { artifactTools } from "../../artifacts/tools.ts";
import { testEngine, type TestEngine } from "../../test/engine.ts";
import { applyDocumentEdit, documentKind } from "./document-kind.ts";
import {
  DocumentOperation,
  applyDocumentOperations,
  blockLabels,
  documentOutline,
  markdownToBlocks,
} from "@polen/shared/document-edit";

const text = (value: string, styles: Record<string, boolean> = {}) => ({ type: "text" as const, text: value, styles });

describe("markdownToBlocks", () => {
  it("turns Markdown into the editor's blocks with inline styles", () => {
    const blocks = markdownToBlocks(
      [
        "# Q3 kickoff",
        "",
        "Northwind starts on **Monday** with *care*, ~~not~~ `now`. See [the plan](https://example.com/plan).",
        "",
        "> Ship small.",
        "",
        "---",
      ].join("\n"),
    );
    expect(blocks.map((block) => block.type)).toEqual(["heading", "paragraph", "quote", "divider"]);
    expect(blocks[0]).toMatchObject({ props: { level: 1 }, content: [text("Q3 kickoff")] });
    expect(blocks[1]?.content).toEqual([
      text("Northwind starts on "),
      text("Monday", { bold: true }),
      text(" with "),
      text("care", { italic: true }),
      text(", "),
      text("not", { strike: true }),
      text(" "),
      text("now", { code: true }),
      text(". See "),
      { type: "link", href: "https://example.com/plan", content: [text("the plan")] },
      text("."),
    ]);
    expect(new Set(blocks.map((block) => block.id)).size).toBe(4);
  });

  it("reads inline code inside emphasis as code alone, which is the only way the editor opens it", () => {
    const [paragraph] = markdownToBlocks("Run *`pnpm test`* and **`pnpm lint`** first.");
    expect(paragraph?.content).toEqual([
      text("Run "),
      text("pnpm test", { code: true }),
      text(" and "),
      text("pnpm lint", { code: true }),
      text(" first."),
    ]);
  });

  it("nests list items, keeps task state and numbering, and reads code and tables", () => {
    const blocks = markdownToBlocks(
      [
        "3. Hire",
        "4. Train",
        "   - [x] Book the room",
        "",
        "```ts",
        "const goal = 2.4;",
        "```",
        "",
        "| Region | Target |",
        "| --- | --- |",
        "| South | $1.2M |",
      ].join("\n"),
    );
    expect(blocks.map((block) => block.type)).toEqual(["numberedListItem", "numberedListItem", "codeBlock", "table"]);
    expect(blocks[0]?.props).toEqual({ start: 3 });
    expect(blocks[1]?.children).toEqual([
      expect.objectContaining({ type: "checkListItem", props: { checked: true }, content: [text("Book the room")] }),
    ]);
    expect(blocks[2]).toMatchObject({ props: { language: "ts" }, content: [text("const goal = 2.4;")] });
    expect(blocks[3]?.content).toMatchObject({
      type: "tableContent",
      headerRows: 1,
      rows: [
        { cells: [{ content: [text("Region")] }, { content: [text("Target")] }] },
        { cells: [{ content: [text("South")] }, { content: [text("$1.2M")] }] },
      ],
    });
  });

  it("keeps only safe links and never makes images or raw HTML", () => {
    const blocks = markdownToBlocks(
      "[run](javascript:alert(1)) ![logo](https://example.com/logo.png) <b>bold</b>\n\n<script>x</script>",
    );
    expect(blocks[0]?.content).toEqual([
      text("run "),
      { type: "link", href: "https://example.com/logo.png", content: [text("logo")] },
      text(" <b>bold</b>"),
    ]);
    expect(blocks[1]).toMatchObject({ type: "paragraph", content: [text("<script>x</script>")] });
    const stored = parseEditableContent(documentSpec, JSON.stringify({ schemaVersion: 1, blocks }));
    expect(stored.ok).toBe(true);
  });
});

const sample = (): DocumentContent => ({
  schemaVersion: 1,
  blocks: [
    { id: "aaaa1111-head", type: "heading", props: { level: 2, textColor: "blue" }, content: [text("Goals")] },
    {
      id: "bbbb2222-item",
      type: "bulletListItem",
      content: [text("Hire")],
      children: [{ id: "cccc3333-sub", type: "paragraph", content: [text("Two people")] }],
    },
    { id: "dddd4444-end", type: "paragraph", content: [text("Questions?")] },
  ],
});

describe("images inside a Markdown table", () => {
  it("turns a stored image in a cell into an image cell and keeps any other image as a link", () => {
    const [table] = markdownToBlocks(
      "| Point | Print |\n| --- | --- |\n| Banner | ![banner](moss-file:file_0123456789abcdef) |\n| Menu | ![menu](https://example.com/m.png) |",
    );
    const content = table?.content;
    if (!content || Array.isArray(content)) throw new Error("expected a table");
    const cellOf = (row: number) => {
      const found = content.rows[row]?.cells[1];
      return found && !Array.isArray(found) ? found.content : found;
    };
    expect(cellOf(1)).toEqual([{ type: "text", text: "banner", styles: { imageFile: "file_0123456789abcdef" } }]);
    expect(cellOf(2)).toMatchObject([{ type: "link", href: "https://example.com/m.png" }]);
  });
});

describe("documentOutline", () => {
  it("shows every block with a short id, nested blocks indented", () => {
    const outline = documentOutline(sample());
    expect(outline.split("\n").slice(2)).toEqual([
      "[aaaa1111] {color=blue} ## Goals",
      "[bbbb2222] - Hire",
      "  [cccc3333] Two people",
      "[dddd4444] Questions?",
    ]);
    expect(documentOutline({ schemaVersion: 1, blocks: [] })).toBe("The document is empty.");
  });

  it("lengthens the labels until they are unique", () => {
    const labels = blockLabels([
      { id: "abcdefgh-1111", type: "paragraph" },
      { id: "abcdefgh-2222", type: "paragraph" },
    ]);
    expect([...labels.values()]).toEqual(["abcdefgh-111", "abcdefgh-222"]);
  });
});

describe("applyDocumentOperations", () => {
  it("replaces one block in place, keeping its id, its look and what is nested under it", () => {
    const outcome = applyDocumentOperations(sample(), [
      { type: "replace", block: "aaaa1111", markdown: "## Goals for Q3" },
      { type: "replace", block: "[bbbb2222]", markdown: "- Hire **two** people" },
    ]);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const [heading, item] = outcome.content.blocks;
    expect(heading).toMatchObject({ id: "aaaa1111-head", props: { level: 2, textColor: "blue" } });
    expect(heading?.content).toEqual([text("Goals for Q3")]);
    expect(item).toMatchObject({ id: "bbbb2222-item", children: [expect.objectContaining({ id: "cccc3333-sub" })] });
    expect(outcome.summary).toBe("Changed 2 blocks.");
  });

  it("inserts, appends and deletes at the right places", () => {
    const outcome = applyDocumentOperations(sample(), [
      { type: "insert_after", block: "cccc3333", markdown: "Start in May." },
      { type: "insert_before", block: "aaaa1111", markdown: "# Kickoff" },
      { type: "delete", block: "dddd4444" },
      { type: "append", markdown: "- Owners\n- Dates" },
    ]);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const outline = documentOutline(outcome.content).split("\n").slice(2);
    expect(outline.map((line) => line.replace(/\[[^\]]+\] /, ""))).toEqual([
      "# Kickoff",
      "{color=blue} ## Goals",
      "- Hire",
      "  Two people",
      "  Start in May.",
      "- Owners",
      "- Dates",
    ]);
    expect(outcome.summary).toBe("Added 4 blocks, removed 1 block.");
  });

  it("explains a missing or ambiguous block and empty Markdown", () => {
    const missing = applyDocumentOperations(sample(), [{ type: "delete", block: "ffff9999" }]);
    expect(missing).toEqual({
      ok: false,
      message: "Operation 1: there is no block ffff9999. Read the document again for the current ids.",
    });
    const twins: DocumentContent = {
      schemaVersion: 1,
      blocks: [
        { id: "abc-1", type: "paragraph" },
        { id: "abc-2", type: "paragraph" },
      ],
    };
    expect(applyDocumentOperations(twins, [{ type: "delete", block: "abc" }])).toMatchObject({
      ok: false,
      message: expect.stringContaining("more than one block starts with abc"),
    });
    expect(applyDocumentOperations(sample(), [{ type: "replace", block: "aaaa1111", markdown: "   " }])).toMatchObject({
      ok: false,
      message: expect.stringContaining("Use delete"),
    });
  });

  it("does not touch the content it was given", () => {
    const content = sample();
    applyDocumentOperations(content, [{ type: "replace_all", markdown: "# New" }]);
    expect(content).toEqual(sample());
  });

  it("keeps the page width the person chose", () => {
    const outcome = applyDocumentOperations({ ...sample(), layout: { width: "wide" } }, [
      { type: "replace", block: "aaaa1111", markdown: "## Goals for Q3" },
    ]);
    expect(outcome.ok && outcome.content.layout).toEqual({ width: "wide" });
  });
});

let current: TestEngine | null = null;

afterEach(() => {
  current?.close();
  current = null;
});

describe("document tools", () => {
  it("creates a document from Markdown, shows it to the model with ids and edits one block", async () => {
    current = await testEngine();
    const { repository } = current.engine.services;
    const artifacts = new ArtifactRepository(current.engine.database.db);
    const tools: ToolHandler[] = [
      ...artifactTools({ artifacts, chats: repository }),
      ...documentKind.tools({ artifacts, chats: repository, files: current.engine.services.files }),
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

    const created = await run("create_document", {
      title: "Kickoff plan",
      content: "# Kickoff plan\n\nWe start on Monday.",
    });
    expect(created.isError).toBe(false);
    const { artifactId } = ArtifactToolResult.parse(JSON.parse(created.output));

    const read = await run("read_artifact", { id: artifactId });
    expect(read.isError).toBe(false);
    expect(read.output).toContain('"Kickoff plan" (document, version 1 of 1)');
    const paragraph = /\[([^\]]+)\] We start on Monday\./.exec(read.output)?.[1];
    expect(paragraph).toBeTruthy();

    const edited = await run("edit_document", {
      id: artifactId,
      baseVersion: 1,
      operations: [{ type: "replace", block: paragraph, markdown: "We start on **Tuesday**." }],
    });
    expect(edited.isError).toBe(false);
    expect(JSON.parse(edited.output)).toMatchObject({ version: 2, message: "Saved as version 2. Changed 1 block." });
    expect(edited.parts?.[0]).toMatchObject({
      version: 2,
      change: { unit: "block", changed: 1, added: 0, removed: 0 },
    });
    const stored = await artifacts.version(artifactId, 2);
    const parsed = parseEditableContent(documentSpec, stored?.content ?? "");
    expect(parsed.ok && parsed.content.blocks[1]?.content).toEqual([
      text("We start on "),
      text("Tuesday", { bold: true }),
      text("."),
    ]);

    const update = await run("update_artifact", { id: artifactId, content: "# nope" });
    expect(update).toMatchObject({ isError: true, output: expect.stringContaining("edit_document") });

    const guessed = await run("edit_document", {
      id: artifactId,
      operations: JSON.stringify([{ type: "replace", block: "paragraph-2", markdown: "We start on Wednesday." }]),
    });
    expect(guessed.isError).toBe(true);
    expect(guessed.output).toContain("Operation 1: there is no block paragraph-2.");
    expect(guessed.output).toContain("Nothing was changed.");
    expect(guessed.output).toContain("The document as it is now, version 2:");
    const shown = /\[([^\]]+)\] We start on \*\*Tuesday\*\*\./.exec(guessed.output)?.[1];
    expect(shown).toBeTruthy();
    const retried = await run("edit_document", {
      id: artifactId,
      baseVersion: 2,
      operations: [{ type: "replace", block: shown, markdown: "We start on Wednesday." }],
    });
    expect(retried.isError).toBe(false);
  });
});

describe("images in documents", () => {
  it("turns Pólen images in Markdown into image blocks and keeps images from the web as links", () => {
    const blocks = markdownToBlocks(
      [
        "Our moodboard: ![Sunset](art_0123456789abcdef) ![Logo](moss-file:file_0123456789abcdef)",
        "",
        "![Web](https://example.com/a.png)",
        "",
        "- Mood",
        "  ![Bay](artifact:art_fedcba9876543210)",
      ].join("\n"),
    );
    expect(blocks.map((block) => block.type)).toEqual(["paragraph", "image", "image", "paragraph", "bulletListItem"]);
    expect(blocks[1]?.props).toMatchObject({ url: "artifact:art_0123456789abcdef", caption: "Sunset" });
    expect(blocks[2]?.props).toMatchObject({ url: "moss-file:file_0123456789abcdef", caption: "Logo" });
    expect(blocks[3]?.content).toEqual([{ type: "link", href: "https://example.com/a.png", content: [text("Web")] }]);
    expect(blocks[4]?.children).toEqual([
      expect.objectContaining({
        type: "image",
        props: expect.objectContaining({ url: "artifact:art_fedcba9876543210" }),
      }),
    ]);
  });

  it("lets the AI place an image it generated in this chat and refuses one it did not", async () => {
    current = await testEngine();
    const { repository, files } = current.engine.services;
    const artifacts = new ArtifactRepository(current.engine.database.db);
    const tools = [
      ...artifactTools({ artifacts, chats: repository }),
      ...documentKind.tools({ artifacts, chats: repository, files }),
    ];
    const conversation = await repository.createConversation({
      kind: "chat",
      projectId: null,
      model: null,
      effort: null,
    });
    const other = await repository.createConversation({ kind: "chat", projectId: null, model: null, effort: null });
    const generate = async (conversationId: string) => {
      const file = await files.save({ name: "sunset.png", mime: "image/png", bytes: new Uint8Array([1, 2, 3]) });
      return artifacts.create({
        conversationId,
        projectId: null,
        title: "Sunset",
        kind: "image",
        language: null,
        content: "a sunset",
        fileId: file.id,
      });
    };
    const run = (name: string, input: unknown) => {
      const tool = tools.find((candidate) => candidate.definition.name === name);
      if (!tool) throw new Error(name);
      return tool.run(input, { conversationId: conversation.id, signal: new AbortController().signal });
    };
    const mine = await generate(conversation.id);
    const theirs = await generate(other.id);
    const fileId = (await artifacts.version(mine.id, 1))?.fileId;

    const created = await run("create_document", {
      title: "Moodboard",
      content: `# Moodboard\n\n![Sunset](${mine.id})`,
    });
    expect(created.isError).toBe(false);
    const { artifactId } = ArtifactToolResult.parse(JSON.parse(created.output));
    const stored = parseEditableContent(documentSpec, (await artifacts.version(artifactId, 1))?.content ?? "");
    expect(stored.ok && stored.content.blocks[1]?.props).toMatchObject({
      url: `moss-file:${fileId}`,
      caption: "Sunset",
    });

    const read = await run("read_artifact", { id: artifactId });
    expect(read.output).toContain(`![Sunset](moss-file:${fileId})`);

    const refused = await run("edit_document", {
      id: artifactId,
      operations: [{ type: "append", markdown: `![Bay](${theirs.id})` }],
    });
    expect(refused).toMatchObject({ isError: true, output: expect.stringContaining(`There is no image ${theirs.id}`) });
    const madeUp = await run("edit_document", {
      id: artifactId,
      operations: [{ type: "append", markdown: "![Bay](moss-file:file_0000000000000000)" }],
    });
    expect(madeUp).toMatchObject({ isError: true, output: expect.stringContaining("not a PNG, JPEG, GIF or WebP") });
  });
});

describe("mentions in a document", () => {
  const caio = { type: "mention" as const, props: { personId: "person_caio_01", name: "Caio Lemos" } };
  const people = new Map([
    ["rafa nunes", { personId: "person_rafa_01", name: "Rafa Nunes" }],
    ["ana lima", { personId: "person_ana_01", name: "Ana Lima" }],
  ]);
  const context = {
    conversationId: "conv_1",
    signal: new AbortController().signal,
    imageFile: async () => null,
    findPerson: async (name: string) => people.get(name.toLowerCase()) ?? null,
  };
  const content: DocumentContent = {
    schemaVersion: 1,
    blocks: [{ id: "intro0001", type: "paragraph", content: [text("Retest on iPhone, "), caio, text(".")] }],
  };

  it("shows a mention to the model as a person link, and keeps it when the block is replaced", async () => {
    expect(documentOutline(content)).toContain("Retest on iPhone, [@Caio Lemos](person:person_caio_01).");
    const outcome = await applyDocumentEdit(
      content,
      [{ type: "replace", block: "intro0001", markdown: "Retest today, [@Caio Lemos](person:person_caio_01)." }],
      context,
    );
    expect(outcome.ok && outcome.content.blocks[0]?.content).toEqual([text("Retest today, "), caio, text(".")]);
  });

  it("turns @[full name] into a mention of the one person with that name, and says who it could not find", async () => {
    const outcome = await applyDocumentEdit(
      content,
      [{ type: "append", markdown: "Ask @[Rafa Nunes] and @[Zeca Prado] for the logs." }],
      context,
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.content.blocks[1]?.content).toEqual([
      text("Ask "),
      { type: "mention", props: { personId: "person_rafa_01", name: "Rafa Nunes" } },
      text(" and @[Zeca Prado] for the logs."),
    ]);
    expect(outcome.summary).toContain('Nobody in the company matches "Zeca Prado"');
    expect(parseEditableContent(documentSpec, JSON.stringify(outcome.content)).ok).toBe(true);
  });
});

describe("typed table columns in a document", () => {
  const people = new Map([
    ["rafa nunes", { personId: "person_rafa_01", name: "Rafa Nunes" }],
    ["ana lima", { personId: "person_ana_01", name: "Ana Lima" }],
  ]);
  const context = {
    conversationId: "conv_1",
    signal: new AbortController().signal,
    imageFile: async () => null,
    findPerson: async (name: string) => people.get(name.toLowerCase()) ?? null,
  };
  const cell = (value: string) => ({ type: "tableCell" as const, content: value ? [text(value)] : [] });
  const tasks: DocumentContent = {
    schemaVersion: 1,
    blocks: [
      {
        id: "table0001",
        type: "table",
        content: {
          type: "tableContent",
          headerRows: 1,
          rows: [
            { cells: [cell("Task"), cell("Status"), cell("Owner")] },
            { cells: [cell("Ship the invoice"), cell("Done"), cell("")] },
            { cells: [cell("Call Northwind"), cell("Doing"), cell("")] },
          ],
        },
      },
    ],
  };
  const tableOf = (content: DocumentContent) => {
    const found = content.blocks[0]?.content;
    if (!found || Array.isArray(found)) throw new Error("expected a table");
    return found;
  };
  const cellContent = (content: DocumentContent, row: number, column: number) => {
    const found = tableOf(content).rows[row]?.cells[column];
    return found && !Array.isArray(found) ? found.content : found;
  };

  async function typed(): Promise<DocumentContent> {
    const outcome = await applyDocumentEdit(
      tasks,
      [
        { type: "set_column", block: "table0001", column: "status", columnType: "option" },
        { type: "set_column", block: "table0001", column: 3, columnType: "person" },
      ],
      context,
    );
    if (!outcome.ok) throw new Error(outcome.message);
    return outcome.content;
  }

  it("types columns, lists them for the model and fills cells by option name and person", async () => {
    const content = await typed();
    expect(documentOutline(content)).toContain(
      "Columns: 1 Task (text) · 2 Status (option: Done, Doing) · 3 Owner (person)",
    );
    const filled = await applyDocumentEdit(
      content,
      [
        { type: "set_cell", block: "table0001", row: 1, column: "Status", value: "doing" },
        { type: "set_cell", block: "table0001", row: 2, column: "Owner", value: "@[Rafa Nunes]" },
      ],
      context,
    );
    expect(filled.ok).toBe(true);
    if (!filled.ok) return;
    expect(cellContent(filled.content, 1, 1)).toMatchObject([{ type: "text", text: "Doing" }]);
    expect(cellContent(filled.content, 2, 2)).toEqual([
      { type: "mention", props: { personId: "person_rafa_01", name: "Rafa Nunes", variant: "person" } },
    ]);
    expect(parseEditableContent(documentSpec, JSON.stringify(filled.content)).ok).toBe(true);
  });

  it("fills a person cell with more than one person, once each", async () => {
    const filled = await applyDocumentEdit(
      await typed(),
      [
        {
          type: "set_cell",
          block: "table0001",
          row: 1,
          column: "Owner",
          value: "@[Rafa Nunes] @[Ana Lima] @[Rafa Nunes]",
        },
      ],
      context,
    );
    expect(filled.ok).toBe(true);
    if (!filled.ok) return;
    expect(cellContent(filled.content, 1, 2)).toEqual([
      { type: "mention", props: { personId: "person_rafa_01", name: "Rafa Nunes", variant: "person" } },
      { type: "mention", props: { personId: "person_ana_01", name: "Ana Lima", variant: "person" } },
    ]);
    expect(documentOutline(filled.content)).toContain("[@Rafa Nunes](person:person_rafa_01)");
    expect(documentOutline(filled.content)).toContain("[@Ana Lima](person:person_ana_01)");
  });

  it("refuses an option that does not exist and names the ones that do", async () => {
    const outcome = await applyDocumentEdit(
      await typed(),
      [{ type: "set_cell", block: "table0001", row: 1, column: "Status", value: "Blocked" }],
      context,
    );
    expect(outcome).toMatchObject({ ok: false, message: expect.stringContaining("Its options are: Done, Doing") });
  });

  it("keeps the column types when the model rewrites the table and matches option names", async () => {
    const content = await typed();
    const outcome = await applyDocumentEdit(
      content,
      [
        {
          type: "replace",
          block: "table0001",
          markdown: [
            "| Task | Owner | Status |",
            "| --- | --- | --- |",
            "| Ship the invoice | Rafa Nunes | done |",
            "| Call Northwind | | Blocked |",
          ].join("\n"),
        },
      ],
      context,
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(tableOf(outcome.content).columns?.map((column) => column.type)).toEqual(["text", "person", "option"]);
    expect(cellContent(outcome.content, 1, 1)).toEqual([
      { type: "mention", props: { personId: "person_rafa_01", name: "Rafa Nunes", variant: "person" } },
    ]);
    expect(cellContent(outcome.content, 1, 2)).toMatchObject([{ type: "text", text: "Done" }]);
    expect(outcome.summary).toContain('"Blocked" is not an option of Status (options: Done, Doing)');
  });

  it("numbers an id column by itself, refuses to write in it, and numbers the rows the model adds", async () => {
    const numbered = await applyDocumentEdit(
      tasks,
      [{ type: "set_column", block: "table0001", column: "Owner", columnType: "id" }],
      context,
    );
    if (!numbered.ok) throw new Error(numbered.message);
    expect(cellContent(numbered.content, 1, 2)).toMatchObject([{ type: "text", text: "1" }]);
    expect(cellContent(numbered.content, 2, 2)).toMatchObject([{ type: "text", text: "2" }]);
    expect(documentOutline(numbered.content)).toContain("3 Owner (id)");

    const written = await applyDocumentEdit(
      numbered.content,
      [{ type: "set_cell", block: "table0001", row: 1, column: "Owner", value: "7" }],
      context,
    );
    expect(written).toMatchObject({ ok: false, message: expect.stringContaining("Owner is an ID column") });

    const grown = await applyDocumentEdit(
      numbered.content,
      [
        {
          type: "replace",
          block: "table0001",
          markdown: [
            "| Task | Status | Owner |",
            "| --- | --- | --- |",
            "| Ship the invoice | Done | 1 |",
            "| Call Northwind | Doing | 2 |",
            "| Send the contract | | |",
            "| Book the room | | 2 |",
          ].join("\n"),
        },
      ],
      context,
    );
    if (!grown.ok) throw new Error(grown.message);
    expect([1, 2, 3, 4].map((row) => cellContent(grown.content, row, 2))).toMatchObject([
      [{ text: "1" }],
      [{ text: "2" }],
      [{ text: "3" }],
      [{ text: "4" }],
    ]);
  });

  it("keeps each row id of a plain table with its row when the model moves the rows", async () => {
    const outcome = await applyDocumentEdit(
      tasks,
      [
        {
          type: "replace",
          block: "table0001",
          markdown: [
            "| Task | Status | Owner |",
            "| --- | --- | --- |",
            "| Call Northwind | Doing | |",
            "| Ship the invoice | Done | |",
          ].join("\n"),
        },
      ],
      context,
    );
    if (!outcome.ok) throw new Error(outcome.message);
    expect(tableOf(outcome.content).columns).toBeUndefined();
    expect(tableOf(outcome.content).rowIds).toEqual(["r00000", "r00002", "r00001"]);
  });

  it("gives typed rows ids and keeps each id with its row when the model moves the rows", async () => {
    const content = await typed();
    const ids = tableOf(content).rowIds ?? [];
    expect(ids).toHaveLength(3);
    const outcome = await applyDocumentEdit(
      content,
      [
        {
          type: "replace",
          block: "table0001",
          markdown: [
            "| Task | Status | Owner |",
            "| --- | --- | --- |",
            "| Call Northwind | Doing | |",
            "| Ship the invoice | Done | |",
            "| Send the contract | | |",
          ].join("\n"),
        },
      ],
      context,
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const moved = tableOf(outcome.content).rowIds ?? [];
    expect(moved.slice(0, 3)).toEqual([ids[0], ids[2], ids[1]]);
    expect(moved[3]).not.toBeUndefined();
    expect(ids).not.toContain(moved[3]);
    expect(parseEditableContent(documentSpec, JSON.stringify(outcome.content)).ok).toBe(true);
  });

  it("adds rows in place with typed cells and keeps the ids of the rows around them", async () => {
    const content = await typed();
    const ids = tableOf(content).rowIds ?? [];
    const outcome = await applyDocumentEdit(
      content,
      [
        {
          type: "insert_rows",
          block: "table0001",
          after: 1,
          rows: [
            ["Send the contract", "Doing", "@[Rafa Nunes]"],
            ["Plan the launch", "", ""],
          ],
        },
        { type: "insert_rows", block: "table0001", rows: [["Close the quarter", "Done"]] },
      ],
      context,
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.summary).toContain("added 3 table rows");
    const table = tableOf(outcome.content);
    expect(table.rows.map((row) => documentInlineText(documentCellContent(row.cells[0] ?? [])))).toEqual([
      "Task",
      "Ship the invoice",
      "Send the contract",
      "Plan the launch",
      "Call Northwind",
      "Close the quarter",
    ]);
    expect(cellContent(outcome.content, 2, 1)).toEqual(cellContent(content, 2, 1));
    expect(cellContent(outcome.content, 2, 2)).toEqual([
      { type: "mention", props: { personId: "person_rafa_01", name: "Rafa Nunes", variant: "person" } },
    ]);
    const after = table.rowIds ?? [];
    expect([after[0], after[1], after[4]]).toEqual([ids[0], ids[1], ids[2]]);
    expect(new Set(after).size).toBe(6);
    expect(parseEditableContent(documentSpec, JSON.stringify(outcome.content)).ok).toBe(true);
  });

  it("gives a new row its own id even when an empty row like it is already there", async () => {
    const content = await typed();
    const withEmpty = await applyDocumentEdit(
      content,
      [{ type: "insert_rows", block: "table0001", rows: [["", "", ""]] }],
      context,
    );
    if (!withEmpty.ok) throw new Error(withEmpty.message);
    const ids = tableOf(withEmpty.content).rowIds ?? [];
    const outcome = await applyDocumentEdit(
      withEmpty.content,
      [{ type: "insert_rows", block: "table0001", after: 2, rows: [["", "", ""]] }],
      context,
    );
    if (!outcome.ok) throw new Error(outcome.message);
    const after = tableOf(outcome.content).rowIds ?? [];
    expect([after[0], after[1], after[2], after[4]]).toEqual([ids[0], ids[1], ids[2], ids[3]]);
    expect(ids).not.toContain(after[3]);
  });

  it("refuses an option the column does not have in a new row, and a row past the end", async () => {
    const content = await typed();
    const unknown = await applyDocumentEdit(
      content,
      [{ type: "insert_rows", block: "table0001", rows: [["Plan the launch", "Blocked"]] }],
      context,
    );
    expect(unknown).toMatchObject({ ok: false, message: expect.stringContaining('"Blocked" is not an option') });
    const past = await applyDocumentEdit(
      content,
      [{ type: "insert_rows", block: "table0001", after: 9, rows: [["Plan the launch"]] }],
      context,
    );
    expect(past).toMatchObject({ ok: false, message: expect.stringContaining("has 2 rows under its header") });
  });

  it("refuses an insert_rows bigger than its cell or character limit", () => {
    const wide = Array.from({ length: 101 }, () => Array.from({ length: 100 }, () => "x"));
    const long = [Array.from({ length: 60 }, () => "x".repeat(10_000))];
    for (const rows of [wide.slice(0, 500), long]) {
      expect(DocumentOperation.safeParse({ type: "insert_rows", block: "table0001", rows }).success).toBe(false);
    }
    expect(DocumentOperation.safeParse({ type: "insert_rows", block: "table0001", rows: [["Plan"]] }).success).toBe(
      true,
    );
  });

  it("removes rows and keeps the ids of the rows that stay", async () => {
    const content = await typed();
    const ids = tableOf(content).rowIds ?? [];
    const outcome = await applyDocumentEdit(content, [{ type: "delete_rows", block: "table0001", rows: [1] }], context);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(tableOf(outcome.content).rows).toHaveLength(2);
    expect(tableOf(outcome.content).rowIds).toEqual([ids[0], ids[2]]);
  });

  it("drops the cells of options left out when the model sets the option list", async () => {
    const outcome = await applyDocumentEdit(
      await typed(),
      [
        {
          type: "set_column",
          block: "table0001",
          column: "Status",
          columnType: "option",
          options: ["Doing", "Blocked"],
        },
      ],
      context,
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(tableOf(outcome.content).columns?.[1]?.options?.map((option) => option.label)).toEqual(["Doing", "Blocked"]);
    expect(cellContent(outcome.content, 1, 1)).toEqual([]);
    expect(cellContent(outcome.content, 2, 1)).toMatchObject([{ type: "text", text: "Doing" }]);
  });
});

describe("date, checkbox, number and link columns in a document", () => {
  const context = {
    conversationId: "conv_1",
    signal: new AbortController().signal,
    imageFile: async () => null,
    findPerson: async () => null,
  };
  const cell = (value: string) => ({ type: "tableCell" as const, content: value ? [text(value)] : [] });
  const retests: DocumentContent = {
    schemaVersion: 1,
    blocks: [
      {
        id: "table0002",
        type: "table",
        content: {
          type: "tableContent",
          headerRows: 1,
          rows: [
            { cells: [cell("Point"), cell("Due"), cell("Done"), cell("Devices"), cell("PR")] },
            { cells: [cell("Search"), cell("2026-12-12"), cell(""), cell("3"), cell("")] },
          ],
        },
      },
    ],
  };
  const cellAt = (content: DocumentContent, row: number, column: number) => {
    const table = content.blocks[0]?.content;
    if (!table || Array.isArray(table)) throw new Error("expected a table");
    const found = table.rows[row]?.cells[column];
    return found && !Array.isArray(found) ? found.content : found;
  };

  it("types the columns and sets each kind of cell", async () => {
    const outcome = await applyDocumentEdit(
      retests,
      [
        { type: "set_column", block: "table0002", column: "Due", columnType: "date" },
        { type: "set_column", block: "table0002", column: "Done", columnType: "checkbox" },
        { type: "set_column", block: "table0002", column: "Devices", columnType: "number" },
        { type: "set_column", block: "table0002", column: "PR", columnType: "link" },
        { type: "set_cell", block: "table0002", row: 1, column: "Done", value: "yes" },
        {
          type: "set_cell",
          block: "table0002",
          row: 1,
          column: "PR",
          value: "[Search accepts typos](https://example.com/pull/482)",
        },
      ],
      context,
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(cellAt(outcome.content, 1, 1)).toEqual([
      { type: "text", text: "2026-12-12", styles: { date: "2026-12-12" } },
    ]);
    expect(cellAt(outcome.content, 1, 2)).toEqual([{ type: "text", text: "☑", styles: { check: "1" } }]);
    expect(cellAt(outcome.content, 1, 3)).toEqual([{ type: "text", text: "3", styles: {} }]);
    expect(cellAt(outcome.content, 1, 4)).toMatchObject([{ type: "link", href: "https://example.com/pull/482" }]);
    expect(documentOutline(outcome.content)).toContain(
      "2 Due (date) · 3 Done (checkbox) · 4 Devices (number) · 5 PR (link)",
    );
    expect(parseEditableContent(documentSpec, JSON.stringify(outcome.content)).ok).toBe(true);
  });

  it("refuses a date it cannot read", async () => {
    const outcome = await applyDocumentEdit(
      retests,
      [
        { type: "set_column", block: "table0002", column: "Due", columnType: "date" },
        { type: "set_cell", block: "table0002", row: 1, column: "Due", value: "next friday" },
      ],
      context,
    );
    expect(outcome).toMatchObject({ ok: false, message: expect.stringContaining("YYYY-MM-DD") });
  });

  it("turns a bare address into a link and refuses text without one", async () => {
    const typed = { type: "set_column" as const, block: "table0002", column: "PR", columnType: "link" as const };
    const address = await applyDocumentEdit(
      retests,
      [typed, { type: "set_cell", block: "table0002", row: 1, column: "PR", value: "https://example.com/pull/482" }],
      context,
    );
    expect(address.ok && cellAt(address.content, 1, 4)).toMatchObject([
      { type: "link", href: "https://example.com/pull/482" },
    ]);
    const plain = await applyDocumentEdit(
      retests,
      [typed, { type: "set_cell", block: "table0002", row: 1, column: "PR", value: "the search fix" }],
      context,
    );
    expect(plain).toMatchObject({ ok: false, message: expect.stringContaining("link cell") });
  });

  it("puts an image the document can show in an image cell and refuses any other address", async () => {
    const typed = { type: "set_column" as const, block: "table0002", column: "PR", columnType: "image" as const };
    const shown = await applyDocumentEdit(
      retests,
      [
        typed,
        {
          type: "set_cell",
          block: "table0002",
          row: 1,
          column: "PR",
          value: "![Search page](moss-file:file_0123456789abcdef)",
        },
      ],
      context,
    );
    expect(shown.ok && cellAt(shown.content, 1, 4)).toEqual([
      { type: "text", text: "Search page", styles: { imageFile: "file_0123456789abcdef" } },
    ]);
    expect(shown.ok && documentOutline(shown.content)).toContain("5 PR (image)");
    const outside = await applyDocumentEdit(
      retests,
      [typed, { type: "set_cell", block: "table0002", row: 1, column: "PR", value: "![x](https://example.com/a.png)" }],
      context,
    );
    expect(outside).toMatchObject({ ok: false, message: expect.stringContaining("image cell") });
  });
});
