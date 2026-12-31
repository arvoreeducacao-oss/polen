import { ArtifactToolResult, parseEditableContent, videoSpec, type Video } from "@polen/shared";
import { afterEach, describe, expect, it } from "vitest";
import type { ToolHandler } from "../../../../chat/turn-runner.ts";
import { ArtifactRepository } from "../../artifacts/repository.ts";
import { artifactTools } from "../../artifacts/tools.ts";
import { testEngine, type TestEngine } from "../../test/engine.ts";
import { testMp3 } from "../../sound/test-mp3.ts";
import { editableKindFor } from "../registry.ts";
import { previewVideoCreate, previewVideoEdit, videoKind, videoLiveFocus } from "./video-kind.ts";
import { videoGuideToolName } from "./video-guide.ts";

let current: TestEngine | null = null;

afterEach(() => {
  current?.close();
  current = null;
});

const launch = {
  css: ".polen-slide{background:#0e1a14;color:#fff}",
  scenes: [
    { name: "Opening", seconds: 3, html: "<h1>Northwind in 2027</h1>" },
    { name: "Growth", seconds: 4, html: "<p><b data-count>1,200</b> orders</p>", transition: "push" },
  ],
};

async function setup() {
  current = await testEngine();
  const { repository, files } = current.engine.services;
  const artifacts = new ArtifactRepository(current.engine.database.db);
  const tools: ToolHandler[] = [
    ...artifactTools({ artifacts, chats: repository }),
    ...videoKind.tools({ artifacts, chats: repository, files }),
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
  const stored = async (artifactId: string, version: number): Promise<Video> => {
    const parsed = parseEditableContent(videoSpec, (await artifacts.version(artifactId, version))?.content ?? "");
    if (!parsed.ok) throw new Error(parsed.message);
    return parsed.content;
  };
  let seq = 0;
  const attach = async (name: string, mime: string, text: string, role: "user" | "assistant" = "user") => {
    const file = await files.save({ name, mime, bytes: new TextEncoder().encode(text) });
    seq += 1;
    await repository.insertMessage({
      conversationId: conversation.id,
      seq,
      role,
      status: "done",
      model: null,
      modelLabel: null,
      connectionLabel: null,
      compareGroup: null,
      parts: [{ type: "attachment", fileId: file.id, name, mime, size: file.size }],
    });
  };
  return { tools, run, stored, attach };
}

describe("video kind", () => {
  it("takes the length of a sound from its file, and refuses one it does not have", async () => {
    const { run, stored } = await setup();
    const files = current?.engine.services.files;
    const bytes = testMp3(3);
    const voice = await files?.save({ name: "voice.mp3", mime: "audio/mpeg", bytes });
    const page = await files?.save({ name: "page.txt", mime: "text/plain", bytes });
    const heard = (file: string | undefined) => ({
      ...launch,
      sounds: [{ file, kind: "voice", at: 1, label: "Orders doubled" }],
    });
    await expect(run("create_video", { title: "Year", content: heard(page?.id) })).rejects.toThrow("There is no sound");
    const made = await run("create_video", { title: "Year", content: heard(voice?.id) });
    const { artifactId } = ArtifactToolResult.parse(JSON.parse(made.output));
    expect((await stored(artifactId, 1)).sounds).toMatchObject([
      { file: voice?.id, kind: "voice", at: 1, seconds: 3, volume: 1 },
    ]);
    const edited = await run("edit_video", {
      id: artifactId,
      operations: [
        { op: "set_sounds", sounds: [] },
        { op: "set_sounds", index: 2, sounds: [{ file: voice?.id, kind: "voice", at: 2 }] },
      ],
    });
    expect(edited.output).toContain("is cut 1.0 s before its end");
    const second = await stored(artifactId, 2);
    expect(second.sounds).toBeUndefined();
    expect(second.scenes[1]?.sounds).toHaveLength(1);
  });

  it("reads the rows of an attached file, and of one an analysis wrote", async () => {
    const { run, stored, attach } = await setup();
    await attach("orders.csv", "text/csv", "city,buyer\nOslo,Ada\nLima,Bruno\n");
    await attach("small.csv", "text/csv", "city,total\nOslo,3\n", "assistant");
    const content = {
      ...launch,
      data: [{ name: "orders", file: "/data/Orders.csv", columns: ["city"] }],
      code: "const cities = data.orders.map((order) => order.city);",
    };
    const missing = run("create_video", {
      title: "Cities",
      content: { ...content, data: [{ name: "a", file: "b.csv" }] },
    });
    await expect(missing).rejects.toThrow("The files are: orders.csv, small.csv.");
    const made = await run("create_video", { title: "Cities", content });
    const { artifactId } = ArtifactToolResult.parse(JSON.parse(made.output));
    expect((await stored(artifactId, 1)).data).toEqual([
      { name: "orders", file: "orders.csv", columns: ["city"], count: 2, rows: '[["Oslo"],["Lima"]]' },
    ]);
    const edited = await run("edit_video", {
      id: artifactId,
      operations: [{ op: "set_data", data: { name: "totals", file: "small.csv" } }],
    });
    expect(edited.isError).toBe(false);
    expect((await stored(artifactId, 2)).data?.map(({ name }) => name)).toEqual(["orders", "totals"]);
  });

  it("gives the model a guide, a tool to make a video and one to change it", async () => {
    const { tools, run } = await setup();
    expect(editableKindFor("video")).toBe(videoKind);
    const names = tools.map((tool) => tool.definition.name);
    expect(names).toEqual(expect.arrayContaining([videoGuideToolName, "create_video", "edit_video"]));
    const guide = await run(videoGuideToolName, {});
    expect(guide.isError).toBe(false);
    expect(guide.output).toContain("data-count");
  });

  it("makes a video, changes one scene and says how long it is", async () => {
    const { run, stored } = await setup();
    const made = await run("create_video", { title: "Northwind in 2027", content: launch });
    expect(made.isError).toBe(false);
    const { artifactId } = ArtifactToolResult.parse(JSON.parse(made.output));
    const edited = await run("edit_video", {
      id: artifactId,
      operations: [{ op: "replace_in_scene", index: 2, find: "1,200", replace: "1,500" }],
    });
    expect(edited.isError).toBe(false);
    const video = await stored(artifactId, 2);
    expect(video.scenes.map((scene) => scene.name)).toEqual(["Opening", "Growth"]);
    expect(video.scenes[1]?.html).toContain("1,500");
    const read = await run("read_artifact", { id: artifactId });
    expect(read.output).toContain("Growth");
  });

  it("refuses a video that is too long and says why", async () => {
    const { run } = await setup();
    const scenes = Array.from({ length: 4 }, () => ({ name: "Long", seconds: 50, html: "<h1>Long</h1>" }));
    await expect(run("create_video", { title: "Too long", content: { css: "", scenes } })).rejects.toThrow(
      "a video has at most 180",
    );
  });
});

const dots = {
  css: launch.css,
  code: "const where = points.grid(400, { x: 200, y: 200, width: 800, height: 600 });",
  scenes: [
    { name: "Title", seconds: 2, html: "<h1>Northwind</h1>" },
    { name: "Dots", seconds: 3, html: "", draw: "ctx.fillStyle = '#fff'; dots(ctx, where, 3);" },
  ],
};

describe("scenes drawn in code", () => {
  it("keeps the drawing and changes one piece of it", async () => {
    const { run, stored } = await setup();
    const made = await run("create_video", { title: "Dots", content: dots });
    const { artifactId } = ArtifactToolResult.parse(JSON.parse(made.output));
    await run("edit_video", {
      id: artifactId,
      operations: [
        { op: "replace_in_scene", index: 2, find: "where, 3", replace: "where, 5" },
        { op: "replace_in_code", find: "400", replace: "900" },
      ],
    });
    const video = await stored(artifactId, 2);
    expect(video.code).toContain("points.grid(900");
    expect(video.scenes[1]?.draw).toContain("where, 5");
  });

  it("refuses code that does not parse and says which one", async () => {
    const { run } = await setup();
    const [title, drawn] = dots.scenes;
    const broken = { ...dots, scenes: [title, { ...drawn, draw: "dots(ctx, where" }] };
    await expect(run("create_video", { title: "Broken", content: broken })).rejects.toThrow(
      "The draw of scene 2 does not parse",
    );
    await expect(run("create_video", { title: "Broken", content: { ...dots, code: "const = 2" } })).rejects.toThrow(
      "The code does not parse",
    );
  });

  it("shows a draft without the drawing that is still being written", () => {
    const [title, drawn] = dots.scenes;
    const half = previewVideoCreate({ ...dots, scenes: [title, { ...drawn, draw: "dots(ctx, whe" }] })?.content;
    expect(half?.scenes.map((scene) => scene.draw)).toEqual([undefined]);
    const words = { ...drawn, html: "<p>Dots</p>" };
    const started = previewVideoCreate({ ...dots, scenes: [title, { ...words, draw: "dots(ctx, whe" }] })?.content;
    expect(started?.scenes).toHaveLength(2);
    expect(started?.scenes[1]?.draw).toBeUndefined();
    expect(previewVideoCreate(dots)?.content.scenes[1]?.draw).toContain("dots(ctx, where, 3)");
    expect(previewVideoCreate({ ...dots, code: "const where = poi(" })?.content.code).toBeUndefined();
  });
});

describe("a video while the model writes it", () => {
  it("shows the scenes that are already whole", () => {
    const draft = previewVideoCreate({ css: launch.css, scenes: [launch.scenes[0], { name: "Growth" }] });
    expect(draft?.content.scenes).toHaveLength(1);
    expect(draft?.activity).toEqual({ code: "making_scene", current: 1, total: null });
    expect(previewVideoCreate({ css: "" })).toBeNull();
  });

  it("follows the scene an edit is on", () => {
    const video = previewVideoCreate(launch)!.content;
    const draft = previewVideoEdit(video, [
      { op: "update_scene", index: 2, seconds: 6 },
      { op: "update_scene", index: "no" },
    ]);
    expect(draft?.content.scenes[1]?.seconds).toBe(6);
    expect(draft?.focus).toBe(video.scenes[1]?.id);
    expect(videoLiveFocus(video, { op: "update_scene", index: 2, seconds: 6 })).toEqual({
      slide: { slideId: video.scenes[1]?.id, selected: [] },
    });
    expect(videoLiveFocus(video, { op: "set_css", css: "" })).toBeNull();
  });
});
