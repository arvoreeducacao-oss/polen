import { afterEach, describe, expect, it } from "vitest";
import { ArtifactToolResult, HtmlDeck, deckSpec, parseEditableContent } from "@polen/shared";
import type { ToolHandler } from "../../../../chat/turn-runner.ts";
import { testEngine, type TestEngine } from "../../test/engine.ts";
import { ArtifactRepository } from "../../artifacts/repository.ts";
import { artifactTools } from "../../artifacts/tools.ts";
import { editableKindFor } from "../registry.ts";
import { deckModelView } from "@polen/shared";
import { applyDeckOperations, deckInstructions, deckKind, deckLiveFocus } from "./deck-kind.ts";

let current: TestEngine | null = null;
const pixel = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);

afterEach(() => {
  current?.close();
  current = null;
});

const kickoff = {
  css: ".moss-slide{background:#0e1a14;color:#f3f5f0;font-family:Inter,sans-serif} h1{font:600 104px/1 Fraunces,serif}",
  slides: [
    { html: '<h1 class="rise">What we close by September 30</h1>', transition: "fade" },
    {
      html: '<h1>Three plays</h1><div data-step="1">Expand in accounts</div><div data-step="2">Win back on price</div>',
      notes: "One click per play.",
    },
  ],
};

async function setup() {
  current = await testEngine();
  const { repository, files } = current.engine.services;
  const artifacts = new ArtifactRepository(current.engine.database.db);
  const tools: ToolHandler[] = [
    ...artifactTools({ artifacts, chats: repository }),
    ...deckKind.tools({ artifacts, chats: repository, files }),
  ];
  const conversation = await repository.createConversation({
    kind: "chat",
    projectId: null,
    model: null,
    effort: null,
  });
  const other = await repository.createConversation({ kind: "chat", projectId: null, model: null, effort: null });
  const image = async (conversationId: string) => {
    const file = await files.save({ name: "storefront.png", mime: "image/png", bytes: pixel, origin: "generated" });
    const artifact = await artifacts.create({
      conversationId,
      projectId: null,
      title: "Northwind storefront",
      kind: "image",
      language: null,
      content: "A storefront in the rain",
      fileId: file.id,
    });
    return { ...artifact, fileId: file.id };
  };
  const run = (name: string, input: unknown) => {
    const tool = tools.find((candidate) => candidate.definition.name === name);
    if (!tool) throw new Error(name);
    return tool.run(input, { conversationId: conversation.id, signal: new AbortController().signal });
  };
  const stored = async (artifactId: string, version: number) => {
    const parsed = parseEditableContent(deckSpec, (await artifacts.version(artifactId, version))?.content ?? "");
    if (!parsed.ok) throw new Error(parsed.message);
    return parsed.content;
  };
  return { tools, run, image, stored, conversation, other, files };
}

async function created(run: (name: string, input: unknown) => Promise<{ output: string; isError: boolean }>) {
  const result = await run("create_deck", { title: "Q3 sales kickoff", content: kickoff });
  expect(result.isError).toBe(false);
  return ArtifactToolResult.parse(JSON.parse(result.output));
}

const noImages = { conversationId: "conv_x", signal: new AbortController().signal, imageFile: async () => null };

function deck(): HtmlDeck {
  return HtmlDeck.parse({
    schemaVersion: 1,
    css: "",
    slides: [
      { id: "s_aaaa", html: "<h1>One</h1>" },
      { id: "s_bbbb", html: "<h1>Two</h1><p>Two</p>" },
      { id: "s_cccc", html: "<h1>Three</h1>" },
    ],
  });
}

describe("deckLiveFocus", () => {
  const slide = (id: string) => ({ id, html: `<h1>${id}</h1>`, notes: "", transition: "none" as const });
  const deck = HtmlDeck.parse({
    schemaVersion: 1,
    css: "",
    slides: [slide("s_cover"), slide("s_plan"), slide("s_close")],
  });

  it("points at the slide the model is writing, the last one when it goes past the end", () => {
    expect(deckLiveFocus(deck, { op: "update_slide", index: 2, html: "<h1>Plan</h1>" })).toEqual({
      slide: { slideId: "s_plan", selected: [] },
    });
    expect(deckLiveFocus(deck, { op: "insert_slide", index: 9, html: "<h1>Q&A</h1>" })).toEqual({
      slide: { slideId: "s_close", selected: [] },
    });
    expect(deckLiveFocus(deck, { op: "move_slide", index: 1, to: 2 })).toEqual({
      slide: { slideId: "s_plan", selected: [] },
    });
  });

  it("points nowhere for the theme or a transition on every slide", () => {
    expect(deckLiveFocus(deck, { op: "set_css", css: "" })).toBeNull();
    expect(deckLiveFocus(deck, { op: "set_transition_all", transition: "fade" })).toBeNull();
  });
});

describe("deck kind", () => {
  it("is registered with tools whose input schema has no unions", async () => {
    const { tools } = await setup();
    expect(editableKindFor("deck")).toBe(deckKind);
    for (const name of ["create_deck", "edit_deck"]) {
      const schema = JSON.stringify(tools.find((tool) => tool.definition.name === name)?.definition.inputSchema);
      expect(schema).not.toContain("anyOf");
      expect(schema).not.toContain("oneOf");
    }
  });

  it("creates a deck and the AI reads back the theme and each slide's html", async () => {
    const { run, stored } = await setup();
    const { artifactId, kind } = await created(run);
    expect(kind).toBe("deck");
    const content = await stored(artifactId, 1);
    expect(content.slides).toHaveLength(2);
    expect(content.slides[0]?.transition).toBe("fade");
    expect(content.slides[1]?.notes).toBe("One click per play.");
    const read = await run("read_artifact", { id: artifactId });
    expect(read.output).toContain("Theme CSS:");
    expect(read.output).toContain("Slide 2 · id s_");
    expect(read.output).toContain("2 builds");
    expect(read.output).toContain("Notes: One click per play.");
  });

  it("replaces one piece of a slide as a new version and keeps the rest", async () => {
    const { run, stored } = await setup();
    const { artifactId } = await created(run);
    const edited = await run("edit_deck", {
      id: artifactId,
      baseVersion: 1,
      operations: [{ op: "replace_in_slide", index: 2, find: "Win back on price", replace: "Win back on service" }],
    });
    expect(edited.isError).toBe(false);
    expect(JSON.parse(edited.output)).toMatchObject({ version: 2, message: "Saved as version 2. 1 change applied." });
    const content = await stored(artifactId, 2);
    expect(content.slides[1]?.html).toContain("Win back on service");
    expect(content.slides[1]?.notes).toBe("One click per play.");
  });

  it("explains an operation that does not fit", async () => {
    const { run } = await setup();
    const { artifactId } = await created(run);
    expect(await run("edit_deck", { id: artifactId, operations: [{ op: "delete_slide", index: 5 }] })).toMatchObject({
      output: expect.stringContaining("Op 1 (delete_slide): There is no slide 5; the presentation has 2."),
      isError: true,
    });
  });

  it("puts an image of this conversation on a slide and refuses one from another", async () => {
    const { run, image, stored, conversation, other } = await setup();
    const mine = await image(conversation.id);
    const theirs = await image(other.id);
    const result = await run("create_deck", {
      title: "Store",
      content: { css: "", slides: [{ html: `<img src="moss-image:${mine.id}" alt="The Northwind store">` }] },
    });
    expect(result.isError).toBe(false);
    const { artifactId } = ArtifactToolResult.parse(JSON.parse(result.output));
    expect((await stored(artifactId, 1)).slides[0]?.html).toBe(
      `<img src="moss-file:${mine.fileId}" alt="The Northwind store">`,
    );
    const refused = await run("edit_deck", {
      id: artifactId,
      operations: [{ op: "set_css", css: `.moss-slide{background:url(moss-image:${theirs.id})}` }],
    });
    expect(refused).toMatchObject({
      output: expect.stringContaining(`Op 1 (set_css): ${theirs.id} is not an image from this conversation.`),
      isError: true,
    });
  });

  it("places a stored image it was given by its file id, such as a skill's logo", async () => {
    const { run, stored, files } = await setup();
    const logo = await files.save({ name: "logo.png", mime: "image/png", bytes: pixel, origin: "generated" });
    const created = await run("create_deck", {
      title: "Northwind kickoff",
      content: { css: "", slides: [{ html: `<img src="moss-file:${logo.id}">` }] },
    });
    expect(created.isError).toBe(false);
    const id = /art_[0-9a-z]+/.exec(created.output)?.[0] ?? "";
    expect((await stored(id, 1)).slides[0]?.html).toContain(`moss-file:${logo.id}`);
  });

  it("refuses a file id the AI made up", async () => {
    const { run } = await setup();
    const refused = await run("create_deck", {
      title: "Store",
      content: { css: "", slides: [{ html: '<img src="moss-file:file_0123456789abcdef">' }] },
    });
    expect(refused.isError).toBe(true);
    expect(refused.output).toContain("file_0123456789abcdef");
  });
});

describe("applyDeckOperations", () => {
  const ids = () => {
    let count = 0;
    return () => `s_new${++count}`;
  };

  it("inserts, moves and deletes slides by position", async () => {
    const next = await applyDeckOperations(
      deck(),
      [
        { op: "insert_slide", index: 2, html: "<h1>New</h1>", transition: "push" },
        { op: "move_slide", index: 4, to: 1 },
        { op: "delete_slide", index: 3 },
      ],
      noImages,
      ids(),
    );
    expect(next.slides.map((slide) => slide.id)).toEqual(["s_cccc", "s_aaaa", "s_bbbb"]);
    const inserted = await applyDeckOperations(deck(), [{ op: "insert_slide", html: "<h1>End</h1>" }], noImages, ids());
    expect(inserted.slides.at(-1)).toEqual({ id: "s_new1", html: "<h1>End</h1>", notes: "", transition: "none" });
  });

  it("refuses a find that is missing or appears twice", async () => {
    await expect(
      applyDeckOperations(deck(), [{ op: "replace_in_slide", index: 2, find: "Two", replace: "2" }], noImages),
    ).rejects.toThrow("Op 1 (replace_in_slide): find appears more than once in slide 2. Send a longer piece.");
    await expect(
      applyDeckOperations(deck(), [{ op: "replace_in_slide", index: 1, find: "Nine", replace: "9" }], noImages),
    ).rejects.toThrow("Slide 1 has no html matching find.");
  });

  it("keeps at least one slide and gives every slide one transition", async () => {
    const single = HtmlDeck.parse({ schemaVersion: 1, slides: [{ id: "s_aaaa", html: "<h1>One</h1>" }] });
    await expect(applyDeckOperations(single, [{ op: "delete_slide", index: 1 }], noImages)).rejects.toThrow(
      "keeps at least one slide",
    );
    const next = await applyDeckOperations(deck(), [{ op: "set_transition_all", transition: "zoom" }], noImages);
    expect(new Set(next.slides.map((slide) => slide.transition))).toEqual(new Set(["zoom"]));
  });

  it("updates notes without touching the html", async () => {
    const next = await applyDeckOperations(deck(), [{ op: "update_slide", index: 1, notes: "Open slow." }], noImages);
    expect(next.slides[0]).toEqual({ id: "s_aaaa", html: "<h1>One</h1>", notes: "Open slow.", transition: "none" });
  });
});

describe("deck guide for the model", () => {
  it("names the fonts, the canvas and builds, and carries a reference example", () => {
    expect(deckInstructions).toContain("1920 x 1080");
    expect(deckInstructions).toContain("data-step");
    expect(deckInstructions).toContain("Fraunces");
    expect(deckInstructions).toContain("Reference example: a theme and four slides");
    expect(deckInstructions).toContain("when the person asks for slides, a deck or a presentation, call create_deck");
    expect(deckInstructions).toContain(
      "Use create_presentation instead only when the person asks for a PowerPoint they will edit",
    );
  });

  it("shows a slide without builds or notes plainly", () => {
    const view = deckModelView(deck());
    expect(view).toContain("3 slides, each 1920 x 1080.");
    expect(view).toContain("Slide 1 · id s_aaaa\n```html\n<h1>One</h1>\n```");
  });
});
