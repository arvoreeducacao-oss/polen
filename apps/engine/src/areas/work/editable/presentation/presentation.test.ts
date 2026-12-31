import { afterEach, describe, expect, it } from "vitest";
import { ArtifactToolResult, applyDeckOps, blankDeck, parseDeck, presentationSpec, type DeckOp } from "@polen/shared";
import type { ToolHandler } from "../../../../chat/turn-runner.ts";
import { testEngine, type TestEngine } from "../../test/engine.ts";
import { ArtifactRepository } from "../../artifacts/repository.ts";
import { artifactTools } from "../../artifacts/tools.ts";
import { editableKindFor } from "../registry.ts";
import { presentationInstructions, presentationKind, presentationLiveFocus } from "./presentation.ts";
import { northwindPptx } from "./pptx-fixture.ts";

let current: TestEngine | null = null;
const pixel = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);

afterEach(() => {
  current?.close();
  current = null;
});

const kickoff = {
  theme: "moss",
  footer: "Northwind · July 8",
  slides: [
    { layout: "title", kicker: "Q3 sales kickoff", title: "What we close by September 30" },
    {
      layout: "three_columns",
      title: "Three plays for Q3",
      items: [
        { heading: "Expand in accounts", body: "The 40 accounts that renew before December." },
        { heading: "Win back on price", body: "Teams we lost to price in Q1." },
        { heading: "Partner channels", body: "Two partners in Spain." },
      ],
      notes: "Open with the renewal list.",
    },
  ],
};

async function setup() {
  current = await testEngine();
  const { repository, files } = current.engine.services;
  const artifacts = new ArtifactRepository(current.engine.database.db);
  const tools: ToolHandler[] = [
    ...artifactTools({ artifacts, chats: repository }),
    ...presentationKind.tools({ artifacts, chats: repository, files }),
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
  return { artifacts, tools, run, image, conversation, other };
}

describe("presentation kind", () => {
  it("is registered with tools whose input schema has no unions", async () => {
    const { tools } = await setup();
    expect(editableKindFor("presentation")).toBe(presentationKind);
    const names = tools.map((tool) => tool.definition.name);
    expect(names).toContain("create_presentation");
    expect(names).toContain("edit_presentation");
    for (const name of ["create_presentation", "edit_presentation"]) {
      const schema = JSON.stringify(tools.find((tool) => tool.definition.name === name)?.definition.inputSchema);
      expect(schema).not.toContain("anyOf");
      expect(schema).not.toContain("oneOf");
    }
  });

  it("creates a deck the person can open, and the AI reads it back as an outline", async () => {
    const { artifacts, run } = await setup();
    const created = await run("create_presentation", { title: "Q3 sales kickoff", content: kickoff });
    expect(created.isError).toBe(false);
    const { artifactId, kind } = ArtifactToolResult.parse(JSON.parse(created.output));
    expect(kind).toBe("presentation");
    const stored = await artifacts.version(artifactId, 1);
    const deck = parseDeck(stored?.content ?? "");
    expect(deck.slides.map((slide) => slide.layout)).toEqual(["title", "three_columns"]);
    const read = await run("read_artifact", { id: artifactId });
    expect(read.output).toContain("Slide 2 · three_columns");
    expect(read.output).toContain("items.2.heading: Win back on price");
  });

  it("changes one text as a new version and keeps the rest", async () => {
    const { artifacts, run } = await setup();
    const created = ArtifactToolResult.parse(
      JSON.parse((await run("create_presentation", { title: "Q3", content: kickoff })).output),
    );
    const edited = await run("edit_presentation", {
      id: created.artifactId,
      baseVersion: 1,
      operations: [{ op: "set_text", index: 2, path: "items.2.body", text: "Teams we lost to price in Q1 and Q2." }],
    });
    expect(edited.isError).toBe(false);
    expect(JSON.parse(edited.output)).toMatchObject({ version: 2, message: "Saved as version 2. 1 change applied." });
    const deck = parseDeck((await artifacts.version(created.artifactId, 2))?.content ?? "");
    expect(deck.slides[1]?.items[1]?.body).toBe("Teams we lost to price in Q1 and Q2.");
    expect(deck.slides[1]?.notes).toBe("Open with the renewal list.");
  });

  it("tells the model the ids of the elements an edit added", async () => {
    const { run } = await setup();
    const created = ArtifactToolResult.parse(
      JSON.parse((await run("create_presentation", { title: "Q3", content: kickoff })).output),
    );
    const edited = await run("edit_presentation", {
      id: created.artifactId,
      baseVersion: 1,
      operations: [
        {
          op: "add_element",
          index: 2,
          element: { kind: "text", frame: { x: 96, y: 630, w: 600, h: 40 }, text: "Fri" },
        },
        { op: "duplicate_slide", index: 2 },
      ],
    });
    expect(edited.isError).toBe(false);
    expect(JSON.parse(edited.output).message).toMatch(
      /^Saved as version 2\. 2 changes applied\. New elements on slide 2: e_\w+; slide 3: e_\w+\.$/,
    );
  });

  it("returns the deck's own explanation when an operation does not fit", async () => {
    const { run } = await setup();
    const created = ArtifactToolResult.parse(
      JSON.parse((await run("create_presentation", { title: "Q3", content: kickoff })).output),
    );
    expect(
      await run("edit_presentation", { id: created.artifactId, operations: [{ op: "delete_slide", index: 5 }] }),
    ).toMatchObject({
      output: expect.stringContaining("Op 1 (delete_slide): There is no slide 5; the presentation has 2."),
      isError: true,
    });
  });

  it("refuses a create input that is not a deck", async () => {
    const { run } = await setup();
    const refused = await run("create_presentation", { title: "Q3", content: { slides: [{ layout: "hero" }] } });
    expect(refused.isError).toBe(true);
    expect(refused.output).toContain("content.slides.0.layout");
  });
});

describe("presentation instructions", () => {
  it("keep the structured kind for presentations people will edit in PowerPoint", () => {
    expect(presentationInstructions).toContain(
      "call create_presentation only when the person asks for a presentation they will edit in PowerPoint",
    );
    expect(presentationInstructions).toContain("call open_presentation");
  });
});

describe("presentationLiveFocus", () => {
  const start = applyDeckOps(blankDeck("s_cover"), [
    { op: "insert_slide", slide: { layout: "bullets", title: "Plan" } },
    { op: "insert_slide", slide: { layout: "closing", title: "Thanks" } },
  ]);
  const focusAfter = (operation: DeckOp) => presentationLiveFocus(applyDeckOps(start, [operation]), operation);
  const ids = start.slides.map((slide) => slide.id);

  it("points at the slide the model changed and the piece it touched", () => {
    expect(focusAfter({ op: "set_text", index: 2, path: "title", text: "Plan for Q3" })).toEqual({
      slide: { slideId: ids[1], selected: [] },
    });
    expect(focusAfter({ op: "place", index: 2, target: "heading", frame: { x: 96, y: 60, w: 900, h: 180 } })).toEqual({
      slide: { slideId: ids[1], selected: ["heading"] },
    });
  });

  it("selects an element the model just added", () => {
    const operation: DeckOp = {
      op: "add_element",
      index: 3,
      element: { kind: "shape", shape: "rect", frame: { x: 100, y: 100, w: 200, h: 120 } },
    };
    const deck = applyDeckOps(start, [operation]);
    const added = deck.slides[2]?.elements.at(-1)?.id;
    expect(added).toMatch(/^e_/);
    expect(presentationLiveFocus(deck, operation)).toEqual({ slide: { slideId: ids[2], selected: [added] } });
  });

  it("follows a new or moved slide and lands next to a deleted one", () => {
    const inserted = applyDeckOps(start, [
      { op: "insert_slide", index: 2, slide: { layout: "section", title: "Why" } },
    ]);
    expect(presentationLiveFocus(inserted, { op: "insert_slide", index: 2 })).toEqual({
      slide: { slideId: inserted.slides[1]?.id, selected: [] },
    });
    expect(focusAfter({ op: "move_slide", index: 1, to: 3 })).toEqual({ slide: { slideId: ids[0], selected: [] } });
    expect(focusAfter({ op: "delete_slide", index: 3 })).toEqual({ slide: { slideId: ids[1], selected: [] } });
  });

  it("lands on the last slide when the model inserts or moves past the end", () => {
    const appended = applyDeckOps(start, [
      { op: "insert_slide", index: 9, slide: { layout: "section", title: "Q&A" } },
    ]);
    expect(presentationLiveFocus(appended, { op: "insert_slide", index: 9 })).toEqual({
      slide: { slideId: appended.slides.at(-1)?.id, selected: [] },
    });
    expect(focusAfter({ op: "move_slide", index: 1, to: 9 })).toEqual({ slide: { slideId: ids[0], selected: [] } });
  });

  it("follows a copied slide or element and selects what was lined up", () => {
    const copiedSlide = applyDeckOps(start, [{ op: "duplicate_slide", index: 2 }]);
    expect(copiedSlide.slides[2]?.id).not.toBe(ids[1]);
    expect(presentationLiveFocus(copiedSlide, { op: "duplicate_slide", index: 2 })).toEqual({
      slide: { slideId: copiedSlide.slides[2]?.id, selected: [] },
    });
    const withShape = applyDeckOps(start, [
      { op: "add_element", index: 2, element: { kind: "shape", frame: { x: 100, y: 100, w: 200, h: 120 } } },
    ]);
    const shape = withShape.slides[1]?.elements[0]?.id ?? "";
    const copied = applyDeckOps(withShape, [{ op: "duplicate_element", index: 2, target: shape }]);
    expect(presentationLiveFocus(copied, { op: "duplicate_element", index: 2, target: shape })).toEqual({
      slide: { slideId: ids[1], selected: [copied.slides[1]?.elements[1]?.id] },
    });
    const aligned: DeckOp = { op: "align", index: 2, targets: ["heading", shape], edge: "left" };
    expect(presentationLiveFocus(applyDeckOps(withShape, [aligned]), aligned)).toEqual({
      slide: { slideId: ids[1], selected: ["heading", shape] },
    });
  });

  it("points nowhere for a change to the whole deck", () => {
    expect(focusAfter({ op: "set_deck", theme: "moss" })).toBeNull();
  });
});

describe("presentation images", () => {
  it("puts an image the AI made in this conversation on a slide, by its artifact id", async () => {
    const { artifacts, run, image, conversation } = await setup();
    const picture = await image(conversation.id);
    const created = await run("create_presentation", {
      title: "Q3",
      content: {
        slides: [
          { layout: "image_text", title: "Our store", image: { artifactId: picture.id, alt: "The Northwind store" } },
        ],
      },
    });
    expect(created.isError).toBe(false);
    const { artifactId } = ArtifactToolResult.parse(JSON.parse(created.output));
    const deck = parseDeck((await artifacts.version(artifactId, 1))?.content ?? "");
    expect(deck.slides[0]?.image).toEqual({ fileId: picture.fileId, alt: "The Northwind store", fit: "cover" });
  });

  it("refuses an image from another conversation and a file id the AI made up", async () => {
    const { run, image, other } = await setup();
    const foreign = await image(other.id);
    await expect(
      run("create_presentation", {
        title: "Q3",
        content: { slides: [{ layout: "image_text", image: { artifactId: foreign.id } }] },
      }),
    ).rejects.toThrow(`Slide 1: ${foreign.id} is not an image from this conversation.`);
    await expect(
      run("create_presentation", {
        title: "Q3",
        content: { slides: [{ layout: "image_text", image: { fileId: foreign.fileId } }] },
      }),
    ).rejects.toThrow(`${foreign.fileId} is not in this presentation`);
  });

  it("lists the images of a deck and renames them when they come back from the Drive", async () => {
    const { artifacts, run, image, conversation } = await setup();
    const picture = await image(conversation.id);
    const created = ArtifactToolResult.parse(
      JSON.parse(
        (
          await run("create_presentation", {
            title: "Q3",
            content: {
              slides: [
                { layout: "title", title: "Q3" },
                { layout: "image_text", image: { artifactId: picture.id } },
              ],
            },
          })
        ).output,
      ),
    );
    const deck = parseDeck((await artifacts.version(created.artifactId, 1))?.content ?? "");
    const files = presentationSpec.files!;
    expect(files.ids(deck)).toEqual([picture.fileId]);
    const renamed = files.rename(deck, new Map([[picture.fileId, "file_0123456789abcdef"]]));
    expect(files.ids(renamed)).toEqual(["file_0123456789abcdef"]);
    expect(renamed.slides[1]?.image?.alt).toBe(deck.slides[1]?.image?.alt);
    expect(renamed.slides[0]).toEqual(deck.slides[0]);
  });

  it("lets an edit keep an image the deck already has, but not bring in a new file id", async () => {
    const { artifacts, run, image, conversation } = await setup();
    const picture = await image(conversation.id);
    const created = ArtifactToolResult.parse(
      JSON.parse(
        (
          await run("create_presentation", {
            title: "Q3",
            content: { slides: [{ layout: "image_text", title: "Store", image: { artifactId: picture.id } }] },
          })
        ).output,
      ),
    );
    const kept = await run("edit_presentation", {
      id: created.artifactId,
      operations: [{ op: "update_slide", index: 1, slide: { image: { fileId: picture.fileId, fit: "contain" } } }],
    });
    expect(kept.isError).toBe(false);
    const deck = parseDeck((await artifacts.version(created.artifactId, 2))?.content ?? "");
    expect(deck.slides[0]?.image?.fit).toBe("contain");
    const swapped = await run("edit_presentation", {
      id: created.artifactId,
      operations: [{ op: "update_slide", index: 1, slide: { image: { fileId: "file_secret0000000001" } } }],
    });
    expect(swapped).toMatchObject({
      output: expect.stringContaining(
        "Op 1 (update_slide): file_secret0000000001 is not in this presentation. For a new image, send artifactId with the id of an image artifact from this conversation.",
      ),
      isError: true,
    });
  });
});

describe("free elements through the AI tools", () => {
  it("places an image the AI made as an element, moves a layout piece and reads both back", async () => {
    const { artifacts, run, image, conversation } = await setup();
    const picture = await image(conversation.id);
    const created = ArtifactToolResult.parse(
      JSON.parse((await run("create_presentation", { title: "Q3", content: kickoff })).output),
    );
    const edited = await run("edit_presentation", {
      id: created.artifactId,
      operations: [
        {
          op: "add_element",
          index: 2,
          element: {
            kind: "image",
            frame: { x: 960, y: 48, w: 224, h: 126 },
            image: { artifactId: picture.id, alt: "The Northwind store" },
          },
        },
        { op: "place", index: 2, target: "heading", frame: { x: 96, y: 48, w: 820, h: 204 } },
      ],
    });
    expect(edited.isError).toBe(false);
    const deck = parseDeck((await artifacts.version(created.artifactId, 2))?.content ?? "");
    const [element] = deck.slides[1]?.elements ?? [];
    expect(element?.image?.fileId).toBe(picture.fileId);
    expect(deck.slides[1]?.placements.heading?.frame?.w).toBe(820);
    const read = await run("read_artifact", { id: created.artifactId });
    expect(read.output).toContain(`${element?.id} · image at x 960, y 48, 224 x 126`);
    expect(read.output).toContain("moved pieces: heading at x 96, y 48, 820 x 204");
  });

  it("refuses an element image that is not from this conversation", async () => {
    const { run, image, other } = await setup();
    const foreign = await image(other.id);
    const created = ArtifactToolResult.parse(
      JSON.parse((await run("create_presentation", { title: "Q3", content: kickoff })).output),
    );
    const refused = await run("edit_presentation", {
      id: created.artifactId,
      operations: [
        {
          op: "add_element",
          index: 1,
          element: { kind: "image", frame: { x: 0, y: 0, w: 200, h: 100 }, image: { artifactId: foreign.id } },
        },
      ],
    });
    expect(refused).toMatchObject({
      output: expect.stringContaining(`Op 1 (add_element): ${foreign.id} is not an image from this conversation.`),
      isError: true,
    });
  });
});

describe("open_presentation", () => {
  async function attach(conversationId: string, fileId: string) {
    const { repository } = current!.engine.services;
    await repository.insertMessage({
      conversationId,
      seq: await repository.nextSeq(conversationId),
      role: "user",
      parts: [
        {
          type: "attachment",
          fileId,
          name: "Northwind board review.pptx",
          mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
          size: 100,
        },
        { type: "text", text: "Open this so I can fix the numbers." },
      ],
      status: "done",
      model: null,
      modelLabel: null,
      connectionLabel: null,
      compareGroup: null,
    });
  }

  it("opens an attached PowerPoint as a presentation with free slides and its pictures stored in Pólen", async () => {
    const { artifacts, run, conversation } = await setup();
    const { files } = current!.engine.services;
    const pptx = await files.save({
      name: "Northwind board review.pptx",
      mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      bytes: northwindPptx(),
      conversationId: conversation.id,
    });
    await attach(conversation.id, pptx.id);
    const opened = await run("open_presentation", { fileId: pptx.id });
    expect(opened.isError).toBe(false);
    const result = ArtifactToolResult.parse(JSON.parse(opened.output));
    expect(result.title).toBe("Northwind board review");
    expect(opened.output).toContain("Kept as pictures");
    expect(opened.output).toContain("3D Model 7 (slide 1)");
    const deck = parseDeck((await artifacts.version(result.artifactId, 1))?.content ?? "");
    expect(deck.slides[0]?.layout).toBe("free");
    expect(deck.slides[0]?.background).toBe("#0F2A3D");
    expect(deck.slides[0]?.notes).toBe("Open with the renewal list.");
    expect(deck.slides[0]?.transition).toBe("push");
    const picture = deck.slides[0]?.elements.find((element) => element.kind === "image" && !element.keptAs);
    const stored = await files.get(picture?.image?.fileId ?? "");
    expect(stored?.mime).toBe("image/png");
    expect(stored?.conversationId).toBe(conversation.id);
  });

  it("refuses a file that was not attached in this conversation and explains a locked one", async () => {
    const { run, conversation } = await setup();
    const { files } = current!.engine.services;
    const loose = await files.save({ name: "Other.pptx", mime: "application/octet-stream", bytes: northwindPptx() });
    expect(await run("open_presentation", { fileId: loose.id })).toEqual({
      output: `${loose.id} is not a file attached in this conversation.`,
      isError: true,
    });
    const locked = await files.save({
      name: "Locked.pptx",
      mime: "application/octet-stream",
      bytes: new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]),
    });
    await attach(conversation.id, locked.id);
    const refused = await run("open_presentation", { fileId: locked.id });
    expect(refused.isError).toBe(true);
    expect(refused.output).toContain("Locked.pptx is protected with a password.");
  });
});
