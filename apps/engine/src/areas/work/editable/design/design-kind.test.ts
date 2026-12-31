import { afterEach, describe, expect, it } from "vitest";
import { ArtifactToolResult, Design, designModelView, designSpec, parseEditableContent } from "@polen/shared";
import type { ToolHandler } from "../../../../chat/turn-runner.ts";
import { testEngine, type TestEngine } from "../../test/engine.ts";
import { ArtifactRepository } from "../../artifacts/repository.ts";
import { artifactInstructions, artifactTools } from "../../artifacts/tools.ts";
import { editableKindFor, editableKinds } from "../registry.ts";
import {
  applyDesignOperations,
  designFromInput,
  designInstructions,
  designKind,
  designLiveFocus,
} from "./design-kind.ts";

let current: TestEngine | null = null;
const pixel = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);

afterEach(() => {
  current?.close();
  current = null;
});

const signUp = {
  css: ":root{--accent:#b93d12} .moss-frame{background:#fff8f1;font-family:Inter,sans-serif} .cta{background:var(--accent);color:#fff}",
  start: "Welcome",
  frames: [
    {
      name: "Welcome",
      html: '<h1>Plan a week of meals</h1><button class="cta" data-link="Create account">Get started</button>',
    },
    {
      name: "Create account",
      html: '<h1>Create your account</h1><button class="cta" data-link="Week">Create account</button>',
    },
    { name: "Week", device: "desktop", y: 1000, html: "<h1>Your week</h1>" },
  ],
};

async function setup() {
  current = await testEngine();
  const { repository, files } = current.engine.services;
  const artifacts = new ArtifactRepository(current.engine.database.db);
  const tools: ToolHandler[] = [
    ...artifactTools({ artifacts, chats: repository }),
    ...designKind.tools({ artifacts, chats: repository, files }),
  ];
  const conversation = await repository.createConversation({
    kind: "chat",
    projectId: null,
    model: null,
    effort: null,
  });
  const other = await repository.createConversation({ kind: "chat", projectId: null, model: null, effort: null });
  const image = async (conversationId: string) => {
    const file = await files.save({ name: "dish.png", mime: "image/png", bytes: pixel, origin: "generated" });
    const artifact = await artifacts.create({
      conversationId,
      projectId: null,
      title: "Miso tofu",
      kind: "image",
      language: null,
      content: "A bowl of miso tofu",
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
    const parsed = parseEditableContent(designSpec, (await artifacts.version(artifactId, version))?.content ?? "");
    if (!parsed.ok) throw new Error(parsed.message);
    return parsed.content;
  };
  return { tools, run, image, stored, conversation, other };
}

async function created(run: (name: string, input: unknown) => Promise<{ output: string; isError: boolean }>) {
  const result = await run("create_design", { title: "Northwind Meals sign-up", content: signUp });
  expect(result.isError).toBe(false);
  return ArtifactToolResult.parse(JSON.parse(result.output));
}

const noImages = { conversationId: "conv_x", signal: new AbortController().signal, imageFile: async () => null };

function ids() {
  let count = 0;
  return () => `f_new${++count}`;
}

function twoFrames(): Design {
  return Design.parse({
    schemaVersion: 1,
    css: "",
    start: "f_aaaa",
    frames: [
      { id: "f_aaaa", name: "Sign in", device: "phone", x: 0, y: 0, width: 375, height: 812, html: "<h1>Sign in</h1>" },
      {
        id: "f_bbbb",
        name: "Inbox",
        device: "phone",
        x: 455,
        y: 0,
        width: 375,
        height: 812,
        html: "<p>Inbox</p><p>Inbox</p>",
      },
    ],
  });
}

describe("designLiveFocus", () => {
  const frame = (id: string, name: string) => ({
    id,
    name,
    device: "phone" as const,
    x: 0,
    y: 0,
    width: 390,
    height: 844,
    html: "",
  });
  const design = Design.parse({
    schemaVersion: 1,
    css: "",
    start: "f_home",
    frames: [frame("f_home", "Home"), frame("f_cart", "Cart")],
  });

  it("points at the screen the model is writing, by id or by name, and at a screen it just added", () => {
    expect(designLiveFocus(design, { op: "update_frame", frame: "Cart" })).toEqual({
      slide: { slideId: "f_cart", selected: [] },
    });
    expect(designLiveFocus(design, { op: "move_frame", frame: "f_home" })).toEqual({
      slide: { slideId: "f_home", selected: [] },
    });
    expect(designLiveFocus(design, { op: "add_frame" })).toEqual({ slide: { slideId: "f_cart", selected: [] } });
  });

  it("points nowhere for the css or a screen it cannot find", () => {
    expect(designLiveFocus(design, { op: "set_css" })).toBeNull();
    expect(designLiveFocus(design, { op: "update_frame", frame: "Checkout" })).toBeNull();
  });
});

describe("design kind", () => {
  it("is registered with tools whose input schema has no unions, and the AI is told when to use it", async () => {
    const { tools } = await setup();
    expect(editableKindFor("design")).toBe(designKind);
    for (const name of ["create_design", "edit_design"]) {
      const schema = JSON.stringify(tools.find((tool) => tool.definition.name === name)?.definition.inputSchema);
      expect(schema).not.toContain("anyOf");
      expect(schema).not.toContain("oneOf");
    }
    expect(artifactInstructions(editableKinds)).toContain("design (create_design)");
    for (const words of [
      "create_design makes a design, for a mockup, a UI",
      "a prototype",
      '"design mode"',
      "create_deck for slides",
      ".polen-frame",
    ]) {
      expect(designInstructions).toContain(words);
    }
    expect(designInstructions).toContain("Design guide for screens");
  });

  it("creates frames at their sizes, in a row, links them by name and starts on the named frame", async () => {
    const { run, stored } = await setup();
    const { artifactId, kind } = await created(run);
    expect(kind).toBe("design");
    const design = await stored(artifactId, 1);
    const [welcome, account, week] = design.frames;
    expect(welcome).toMatchObject({ name: "Welcome", device: "phone", x: 0, y: 0, width: 375, height: 812 });
    expect(account).toMatchObject({ x: 455, y: 0 });
    expect(week).toMatchObject({ device: "desktop", width: 1440, height: 900, x: 910, y: 1000 });
    expect(design.start).toBe(welcome?.id);
    expect(welcome?.html).toContain(`data-link="${account?.id}"`);
    expect(account?.html).toContain(`data-link="${week?.id}"`);
  });

  it("lets the AI read every frame with its place, size and links", async () => {
    const { run } = await setup();
    const { artifactId } = await created(run);
    const read = await run("read_artifact", { id: artifactId });
    expect(read.output).toContain("3 frames. The prototype starts on Welcome (f_");
    expect(read.output).toContain("Design CSS:");
    expect(read.output).toMatch(
      /Frame #1 · id f_\w+ · "Welcome" · phone 375 x 812 · at 0, 0 · links to Create account \(f_\w+\)/,
    );
    expect(read.output).toContain("Frame #3 · id f_");
    expect(read.output).toContain("desktop 1440 x 900 · at 910, 1000");
  });

  it("changes one piece of a frame by name as a new version and keeps the rest", async () => {
    const { run, stored } = await setup();
    const { artifactId } = await created(run);
    const edited = await run("edit_design", {
      id: artifactId,
      baseVersion: 1,
      operations: [
        {
          op: "replace_in_frame",
          frame: "create account",
          find: "Create your account",
          replace: "Join Northwind Meals",
        },
      ],
    });
    expect(edited.isError).toBe(false);
    expect(JSON.parse(edited.output)).toMatchObject({ version: 2, message: "Saved as version 2. 1 change applied." });
    const design = await stored(artifactId, 2);
    expect(design.frames[1]?.html).toContain("Join Northwind Meals");
    expect(design.frames[0]?.html).toContain("Get started");
  });

  it("explains a frame that does not exist", async () => {
    const { run } = await setup();
    const { artifactId } = await created(run);
    const refused = await run("edit_design", {
      id: artifactId,
      operations: [{ op: "delete_frame", frame: "Checkout" }],
    });
    expect(refused.isError).toBe(true);
    expect(refused.output).toMatch(
      /^Op 1 \(delete_frame\): There is no frame "Checkout". The frames are: #1 Welcome \(f_/,
    );
  });

  it("accepts the pending image placeholder under the Pólen prefix too", async () => {
    const { run, image, stored, conversation } = await setup();
    const mine = await image(conversation.id);
    const result = await run("create_design", {
      title: "Dish",
      content: { css: "", frames: [{ name: "Dish", html: `<img src="polen-image:${mine.id}" alt="Miso tofu">` }] },
    });
    expect(result.isError).toBe(false);
    const { artifactId } = ArtifactToolResult.parse(JSON.parse(result.output));
    expect((await stored(artifactId, 1)).frames[0]?.html).toBe(`<img src="moss-file:${mine.fileId}" alt="Miso tofu">`);
  });

  it("puts an image of this conversation in a frame and refuses one from another", async () => {
    const { run, image, stored, conversation, other } = await setup();
    const mine = await image(conversation.id);
    const theirs = await image(other.id);
    const result = await run("create_design", {
      title: "Dish",
      content: { css: "", frames: [{ name: "Dish", html: `<img src="moss-image:${mine.id}" alt="Miso tofu">` }] },
    });
    expect(result.isError).toBe(false);
    const { artifactId } = ArtifactToolResult.parse(JSON.parse(result.output));
    expect((await stored(artifactId, 1)).frames[0]?.html).toBe(`<img src="moss-file:${mine.fileId}" alt="Miso tofu">`);
    const refused = await run("edit_design", {
      id: artifactId,
      operations: [{ op: "set_css", css: `.moss-frame{background:url(moss-image:${theirs.id})}` }],
    });
    expect(refused).toMatchObject({
      output: expect.stringContaining(`Op 1 (set_css): ${theirs.id} is not an image from this conversation.`),
      isError: true,
    });
  });
});

describe("applyDesignOperations", () => {
  it("adds, duplicates, moves, resizes and deletes frames, and keeps the start on a frame", async () => {
    const next = await applyDesignOperations(
      twoFrames(),
      [
        { op: "add_frame", name: "Inbox · empty", html: "<p>Nothing here yet</p>" },
        { op: "duplicate_frame", frame: "Inbox", name: "Inbox · error" },
        { op: "move_frame", frame: "f_aaaa", x: -500, y: 40 },
        { op: "resize_frame", frame: "Inbox", device: "tablet" },
        { op: "resize_frame", frame: "Inbox · empty", width: 1280, height: 3200 },
        { op: "delete_frame", frame: "Sign in" },
      ],
      noImages,
      ids(),
    );
    expect(next.frames.map((frame) => [frame.id, frame.name])).toEqual([
      ["f_bbbb", "Inbox"],
      ["f_new1", "Inbox · empty"],
      ["f_new2", "Inbox · error"],
    ]);
    expect(next.frames[0]).toMatchObject({ device: "tablet", width: 834, height: 1194 });
    expect(next.frames[1]).toMatchObject({ device: "custom", width: 1280, height: 3200, x: 910, y: 0 });
    expect(next.frames[2]).toMatchObject({ x: 1365, y: 0, html: "<p>Inbox</p><p>Inbox</p>" });
    expect(next.start).toBe("f_bbbb");
  });

  it("links by name across frames and sets the start", async () => {
    const next = await applyDesignOperations(
      twoFrames(),
      [
        { op: "update_frame", frame: "Sign in", html: '<button data-link="Inbox">Sign in</button>' },
        { op: "set_start", frame: "Inbox" },
      ],
      noImages,
      ids(),
    );
    expect(next.frames[0]?.html).toBe('<button data-link="f_bbbb">Sign in</button>');
    expect(next.start).toBe("f_bbbb");
  });

  it("refuses a find that is missing or appears twice, and keeps one frame", async () => {
    await expect(
      applyDesignOperations(
        twoFrames(),
        [{ op: "replace_in_frame", frame: "Inbox", find: "Inbox", replace: "Mail" }],
        noImages,
      ),
    ).rejects.toThrow('Op 1 (replace_in_frame): find appears more than once in frame "Inbox". Send a longer piece.');
    await expect(
      applyDesignOperations(
        twoFrames(),
        [{ op: "replace_in_frame", frame: "Inbox", find: "Outbox", replace: "Mail" }],
        noImages,
      ),
    ).rejects.toThrow('Op 1 (replace_in_frame): Frame "Inbox" has no html matching find. Read it again.');
    await expect(
      applyDesignOperations(
        twoFrames(),
        [
          { op: "delete_frame", frame: "Inbox" },
          { op: "delete_frame", frame: "Sign in" },
        ],
        noImages,
      ),
    ).rejects.toThrow("Op 2 (delete_frame): A design keeps at least one frame.");
  });

  it("asks for an id when two frames share a name", async () => {
    const twins = await applyDesignOperations(
      twoFrames(),
      [{ op: "duplicate_frame", frame: "Inbox", name: "Inbox" }],
      noImages,
      ids(),
    );
    await expect(applyDesignOperations(twins, [{ op: "set_start", frame: "Inbox" }], noImages)).rejects.toThrow(
      'Op 1 (set_start): More than one frame is named "Inbox". Use its id.',
    );
  });
});

describe("sections, numbers and routes", () => {
  function sectionIds() {
    let count = 0;
    return () => `s_new${++count}`;
  }

  it("upgrades a design of the first format with numbers in frame order and no sections", () => {
    const design = twoFrames();
    expect(design.schemaVersion).toBe(2);
    expect(design.sections).toEqual([]);
    expect(design.frames.map((frame) => frame.number)).toEqual([1, 2]);
  });

  it("keeps a frame's number when another is deleted and numbers the next frame after the highest", async () => {
    const changed = await applyDesignOperations(
      twoFrames(),
      [
        { op: "delete_frame", frame: "Sign in" },
        { op: "add_frame", name: "Outbox", html: "<p>Outbox</p>" },
      ],
      noImages,
      ids(),
    );
    expect(changed.frames.map((frame) => [frame.name, frame.number])).toEqual([
      ["Inbox", 2],
      ["Outbox", 3],
    ]);
    const byNumber = await applyDesignOperations(changed, [{ op: "set_start", frame: "#3" }], noImages);
    expect(byNumber.start).toBe(changed.frames[1]?.id);
  });

  it("makes a section from a name, lays its frames on one row and starts the next section below", async () => {
    const changed = await applyDesignOperations(
      twoFrames(),
      [
        { op: "update_frame", frame: "Sign in", section: "Sign in", route: "/sign-in" },
        { op: "add_frame", name: "Forgot password", section: "Sign in", html: "<h1>Forgot</h1>" },
        { op: "add_frame", name: "Week", section: "Plan", html: "<h1>Week</h1>" },
      ],
      noImages,
      ids(),
      sectionIds(),
    );
    expect(changed.sections).toEqual([
      { id: "s_new1", name: "Sign in" },
      { id: "s_new2", name: "Plan" },
    ]);
    const [signIn, inbox, forgot, week] = changed.frames;
    expect(signIn).toMatchObject({ section: "s_new1", route: "/sign-in", number: 1 });
    expect(inbox?.section ?? null).toBeNull();
    expect(forgot).toMatchObject({ section: "s_new1", x: 455, y: 0, number: 3 });
    expect(week).toMatchObject({ section: "s_new2", x: 0, y: 812 + 600, number: 4 });
  });

  it("renames and deletes a section and keeps its frames", async () => {
    const grouped = await applyDesignOperations(
      twoFrames(),
      [{ op: "update_frame", frame: "Inbox", section: "Mail" }],
      noImages,
      ids(),
      sectionIds(),
    );
    const renamed = await applyDesignOperations(
      grouped,
      [{ op: "rename_section", section: "Mail", name: "Messages" }],
      noImages,
    );
    expect(renamed.sections).toEqual([{ id: "s_new1", name: "Messages" }]);
    const deleted = await applyDesignOperations(renamed, [{ op: "delete_section", section: "s_new1" }], noImages);
    expect(deleted.sections).toEqual([]);
    expect(deleted.frames).toHaveLength(2);
    expect(deleted.frames[1]?.section).toBeNull();
    await expect(
      applyDesignOperations(deleted, [{ op: "rename_section", section: "Mail", name: "Inbox" }], noImages),
    ).rejects.toThrow('Op 1 (rename_section): There is no section "Mail". The sections are: none.');
  });

  it("shows sections, numbers and routes to the AI", async () => {
    const changed = await applyDesignOperations(
      twoFrames(),
      [{ op: "update_frame", frame: "Inbox", section: "Mail", route: "/inbox" }],
      noImages,
      ids(),
      sectionIds(),
    );
    const view = designModelView(changed);
    expect(view).toContain("Sections: Mail (s_new1).");
    expect(view).toContain('Frame #2 · id f_bbbb · "Inbox" · section Mail · route /inbox · phone 375 x 812');
  });

  it("creates a design with sections in the order the frames name them", async () => {
    const design = await designFromInput(
      {
        css: "",
        frames: [
          { name: "Cart", section: "Checkout", html: "<h1>Cart</h1>" },
          { name: "Pay", section: "Checkout", route: "/pay", html: "<h1>Pay</h1>" },
          { name: "Orders", section: "Account", html: "<h1>Orders</h1>" },
        ],
      },
      noImages,
      ids(),
    );
    expect(design.sections?.map((section) => section.name)).toEqual(["Checkout", "Account"]);
    expect(design.frames.map((frame) => [frame.number, frame.x, frame.y, frame.route ?? ""])).toEqual([
      [1, 0, 0, ""],
      [2, 455, 0, "/pay"],
      [3, 0, 812 + 600, ""],
    ]);
  });
});

describe("designFromInput", () => {
  it("refuses a start that names no frame", async () => {
    await expect(
      designFromInput(
        { css: "", start: "Checkout", frames: [{ name: "Cart", html: "<h1>Cart</h1>" }] },
        noImages,
        ids(),
      ),
    ).rejects.toThrow("start names no frame. The frames are: #1 Cart (f_new1).");
  });

  it("marks a link to a frame that is gone when the AI reads the design", () => {
    const design = twoFrames();
    const view = designModelView({
      ...design,
      frames: [{ ...design.frames[0]!, html: '<a data-link="f_gone">Next</a>' }, design.frames[1]!],
    });
    expect(view).toContain("links to f_gone (missing)");
  });
});

describe("components", () => {
  function componentIds() {
    let count = 0;
    return () => `c_new${++count}`;
  }
  const buttonHtml = '<button class="cta"><span data-slot="label">Save</span></button>';

  it("makes a component, fills the copies frames name, and rewrites every copy when it changes", async () => {
    const made = await applyDesignOperations(
      twoFrames(),
      [
        { op: "set_component", component: "Primary button", html: buttonHtml },
        {
          op: "update_frame",
          frame: "Sign in",
          html: '<div data-component="Primary button" data-link="Inbox"><span data-slot="label">Sign in</span></div>',
        },
        { op: "update_frame", frame: "Inbox", html: '<p>Inbox</p><div data-component="c_new1"></div>' },
      ],
      noImages,
      ids(),
      undefined,
      componentIds(),
    );
    expect(made.components).toEqual([{ id: "c_new1", name: "Primary button", html: buttonHtml }]);
    expect(made.frames[0]?.html).toBe(
      '<button data-component="c_new1" class="cta" data-link="f_bbbb"><span data-slot="label">Sign in</span></button>',
    );
    const changed = await applyDesignOperations(
      made,
      [
        {
          op: "set_component",
          component: "Primary button",
          name: "Main button",
          html: '<button class="cta wide"><b data-slot="label">Save</b></button>',
        },
      ],
      noImages,
      ids(),
      undefined,
      componentIds(),
    );
    expect(changed.components?.[0]).toMatchObject({ id: "c_new1", name: "Main button" });
    expect(changed.frames[0]?.html).toBe(
      '<button data-component="c_new1" class="cta wide" data-link="f_bbbb"><b data-slot="label">Sign in</b></button>',
    );
    expect(changed.frames[1]?.html).toBe(
      '<p>Inbox</p><button data-component="c_new1" class="cta wide"><b data-slot="label">Save</b></button>',
    );
    expect(designModelView(changed)).toContain('Component c_new1 · "Main button" · used in 2 frames');
  });

  it("refuses a copy of a component that does not exist and a component that is not one element", async () => {
    await expect(
      applyDesignOperations(
        twoFrames(),
        [{ op: "add_frame", name: "Footer", html: '<div data-component="Footer"></div>' }],
        noImages,
        ids(),
      ),
    ).rejects.toThrow('Op 1 (add_frame): There is no component "Footer". The components are: none.');
    await expect(
      applyDesignOperations(
        twoFrames(),
        [{ op: "set_component", component: "Two", html: "<p>a</p><p>b</p>" }],
        noImages,
        ids(),
      ),
    ).rejects.toThrow("must be one root element");
  });

  it("deletes a component and keeps its copies as plain html", async () => {
    const made = await applyDesignOperations(
      twoFrames(),
      [
        { op: "set_component", component: "Primary button", html: buttonHtml },
        { op: "update_frame", frame: "Inbox", html: '<div data-component="Primary button"></div>' },
        { op: "delete_component", component: "Primary button" },
      ],
      noImages,
      ids(),
      undefined,
      componentIds(),
    );
    expect(made.components).toEqual([]);
    expect(made.frames[1]?.html).toBe(buttonHtml);
  });

  it("creates a design with components its frames use", async () => {
    const design = await designFromInput(
      {
        css: "",
        components: [{ name: "Tab bar", html: '<nav class="tabs"><a data-link="Home">Home</a></nav>' }],
        frames: [
          { name: "Home", html: '<div data-component="Tab bar"></div>' },
          { name: "Search", html: '<div data-component="Tab bar"></div>' },
        ],
      },
      noImages,
      ids(),
    );
    expect(design.components?.map((component) => component.name)).toEqual(["Tab bar"]);
    expect(design.frames[1]?.html).toMatch(
      /^<nav data-component="c_[0-9a-z]+" class="tabs"><a data-link="f_new1">Home<\/a><\/nav>$/,
    );
  });
});
