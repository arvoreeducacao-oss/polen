import { describe, expect, it } from "vitest";
import { videoSpec } from "../editable/video.ts";
import { videoCountingSource } from "./counting.ts";
import { videoDrawing, videoDrawingPainter } from "./drawing.ts";
import { VideoEditError, VideoOperation, applyVideoOperations, buildVideo, videoModelView } from "./edit.ts";
import {
  Video,
  momentAt,
  sceneStarts,
  videoDeck,
  videoFileIds,
  videoSceneName,
  videoSearchText,
  videoSeconds,
  videoSize,
} from "./video.ts";

const input: Parameters<typeof buildVideo>[0] = {
  css: ".cover{background:url(moss-file:file_0123456789abcdef)}",
  scenes: [
    { name: "Opening", seconds: 3.6, html: '<section class="cover"><h1>Northwind in 2027</h1></section>' },
    { name: "", seconds: 3.4, html: "<p>Orders <b data-count>1,200</b></p>", transition: "push" },
    { name: "End", seconds: 4, html: '<img src="moss-file:file_fedcba9876543210" alt="">' },
  ],
};

function ids() {
  let next = 0;
  return () => `s_scene${(next += 1)}`;
}

const video = buildVideo(input, ids());
const same = (text: string) => Promise.resolve(text);
const added = () => "s_added";
const noData = () => Promise.reject(new Error("No file here."));
const operation = (value: unknown) => VideoOperation.parse(value);

describe("Video", () => {
  it("lines the scenes up in time", () => {
    expect(videoSeconds(video)).toBe(11);
    expect(sceneStarts(video)).toEqual([0, 3.6, 7]);
    expect(momentAt(video, 0)).toEqual({ index: 0, at: 0 });
    expect(momentAt(video, 3.6)).toEqual({ index: 1, at: 0 });
    expect(momentAt(video, 20)).toEqual({ index: 2, at: 4 });
    expect(videoSize(video)).toEqual({ width: 1920, height: 1080 });
    expect(videoSize({ format: "portrait" })).toEqual({ width: 1080, height: 1920 });
  });

  it("refuses two scenes with one id and more than three minutes", () => {
    expect(Video.safeParse({ ...video, scenes: [video.scenes[0], video.scenes[0]] }).success).toBe(false);
    const long = Array.from({ length: 4 }, (_, at) => ({ ...video.scenes[0]!, id: `s_long${at}`, seconds: 50 }));
    expect(Video.safeParse({ ...video, scenes: long }).success).toBe(false);
  });

  it("shares its files, its names and its words", () => {
    expect(videoFileIds(video)).toEqual(["file_0123456789abcdef", "file_fedcba9876543210"]);
    const renamed = videoSpec.files?.rename(video, new Map([["file_fedcba9876543210", "file_aaaaaaaaaaaaaaaa"]]));
    expect(renamed?.scenes[2]?.html).toContain("file_aaaaaaaaaaaaaaaa");
    expect(videoSceneName(video.scenes[1]!)).toBe("Orders 1,200");
    expect(videoSearchText(video)).toContain("Northwind in 2027");
    expect(videoDeck(video).slides[1]).toMatchObject({ id: "s_scene2", transition: "push", notes: "" });
  });
});

describe("applyVideoOperations", () => {
  it("changes a text, a length, the order and the canvas", async () => {
    const next = await applyVideoOperations(
      video,
      [
        operation({ op: "replace_in_scene", index: 1, find: "in 2027", replace: "next year" }),
        operation({ op: "update_scene", index: 1, seconds: 4.6 }),
        operation({ op: "insert_scene", index: 2, html: "<h1>New</h1>", seconds: 2, name: "New" }),
        operation({ op: "move_scene", index: 4, to: 1 }),
        operation({ op: "delete_scene", index: 3 }),
        operation({ op: "set_format", format: "portrait" }),
      ],
      same,
      added,
      noData,
    );
    expect(next.scenes.map((scene) => scene.id)).toEqual(["s_scene3", "s_scene1", "s_scene2"]);
    expect(next.scenes[1]).toMatchObject({ seconds: 4.6 });
    expect(next.scenes[1]?.html).toContain("next year");
    expect(next.format).toBe("portrait");
  });

  it("says which operation failed, and never passes three minutes", async () => {
    await expect(
      applyVideoOperations(video, [operation({ op: "update_scene", index: 9, seconds: 2 })], same, added, noData),
    ).rejects.toThrow("Op 1 (update_scene): There is no scene 9; the video has 3.");
    const long = Array.from({ length: 3 }, () => operation({ op: "insert_scene", html: "<p>x</p>", seconds: 60 }));
    let next = 0;
    await expect(applyVideoOperations(video, long, same, () => `s_more${(next += 1)}`, noData)).rejects.toBeInstanceOf(
      VideoEditError,
    );
  });

  it("shows the model each scene with its time", () => {
    const view = videoModelView(video);
    expect(view).toContain("3 scenes, 11 seconds, 1920 x 1080 (landscape).");
    expect(view).toContain("Scene 2 · id s_scene2 · starts at 3.6 s · lasts 3.4 s · transition push");
  });
});

describe("counting", () => {
  type Node = { textContent: string; childElementCount: number; getAttribute: (name: string) => string | null };
  type Counting = { size: number; at: (milliseconds: number) => void; restore: () => void };
  const counting = new Function(`return ${videoCountingSource}`)() as (root: {
    querySelectorAll: () => Node[];
  }) => Counting;

  function count(text: string, attributes: Record<string, string> = {}) {
    const node: Node = { textContent: text, childElementCount: 0, getAttribute: (name) => attributes[name] ?? null };
    return { node, clock: counting({ querySelectorAll: () => [node] }) };
  }

  it("counts up in the format the number is written in and ends on the text itself", () => {
    const { node, clock } = count("R$ 12.480 raised");
    clock.at(0);
    expect(node.textContent).toBe("R$ 0 raised");
    clock.at(500);
    expect(node.textContent).toBe("R$ 10.920 raised");
    clock.at(1000);
    expect(node.textContent).toBe("R$ 12.480 raised");
  });

  it("keeps decimals, waits for its delay and starts from another number", () => {
    const { node, clock } = count("98,5%", {
      "data-count-delay": "1",
      "data-count-seconds": "2",
      "data-count-from": "90",
    });
    clock.at(900);
    expect(node.textContent).toBe("90,0%");
    clock.at(2000);
    expect(node.textContent).toBe("97,4%");
    clock.restore();
    expect(node.textContent).toBe("98,5%");
  });

  it("tells a thousand from a decimal", () => {
    for (const text of ["1,234.50", "1.234,50", "0.125", "1 200 300", "42"]) {
      const { node, clock } = count(text);
      clock.at(999.99);
      clock.at(1000);
      expect(node.textContent).toBe(text);
      clock.at(0);
      expect(Number(node.textContent.replace(/\D/g, ""))).toBe(0);
    }
    const decimal = count("0.125");
    decimal.clock.at(500);
    expect(decimal.node.textContent).toBe("0.109");
  });

  it("leaves text without a number alone", () => {
    expect(count("many").clock.size).toBe(0);
  });
});

describe("drawing", () => {
  const drawn = buildVideo(
    {
      css: "",
      code: "const where = points.grid(4, { x: 0, y: 0, width: 200, height: 200 });\nconst accent = '#ff0000';",
      scenes: [
        { name: "Title", seconds: 2, html: "<h1>Northwind</h1>" },
        {
          name: "Dots",
          seconds: 4,
          html: "",
          draw: 'ctx.fillStyle = accent; dots(ctx, where, 1); tell("a", t, scene);',
        },
        {
          name: "Photo",
          seconds: 3,
          html: "",
          draw: 'ctx.drawImage(picture("moss-file:file_0123456789abcdef"), 0, 0);',
        },
      ],
    },
    ids(),
  );

  function painted(source: string, job: Record<string, unknown>) {
    const said: unknown[] = [];
    const rects: number[][] = [];
    class Context {
      fillStyle = "";
      matrix: number[] = [];
      setTransform(...matrix: number[]) {
        this.matrix = matrix;
      }
      beginPath() {}
      fill() {}
      rect(...rect: number[]) {
        rects.push(rect);
      }
    }
    const context = new Context();
    const canvas = { width: 0, height: 0 };
    const scope = ["tell", `return (${videoDrawingPainter})(${source}, () => { throw new Error("no picture") })`];
    const paint = new Function(...scope)((...values: unknown[]) => said.push(values)) as (
      canvas: object,
      context: object,
      job: object,
    ) => void;
    paint(canvas, context, {
      draw: 0,
      index: 1,
      seconds: 4,
      start: 2,
      t: 1,
      width: 1920,
      height: 1080,
      scale: 0.5,
      ...job,
    });
    return { said, rects, canvas, context };
  }

  it("draws a scene from its own time, at the scale the screen asks for", () => {
    const drawing = videoDrawing(drawn);
    expect(drawing?.places).toEqual([
      null,
      { draw: 0, index: 1, seconds: 4, start: 2 },
      { draw: 1, index: 2, seconds: 3, start: 6 },
    ]);
    const { said, rects, canvas, context } = painted(drawing?.source ?? "", { t: 9 });
    expect(said).toEqual([["a", 4, { index: 1, seconds: 4, part: 1, time: 6, width: 1920, height: 1080 }]]);
    expect(rects).toEqual([
      [49, 49, 2, 2],
      [149, 49, 2, 2],
      [49, 149, 2, 2],
      [149, 149, 2, 2],
    ]);
    expect(canvas).toEqual({ width: 960, height: 540 });
    expect(context.matrix).toEqual([0.5, 0, 0, 0.5, 0, 0]);
    expect(() => painted(drawing?.source ?? "", { draw: 1 })).toThrow("no picture");
  });

  it("carries only one scene's drawing for its still, and nothing when no scene draws", () => {
    expect(videoDrawing(drawn, 2)?.places).toEqual([{ draw: 0, index: 2, seconds: 3, start: 6 }]);
    expect(videoDrawing(drawn, 2)?.source).not.toContain("tell(");
    expect(videoDrawing(drawn, 0)).toBeNull();
    expect(videoDrawing(video)).toBeNull();
  });

  it("finds the files a drawing uses and shows its code to the model", () => {
    expect(videoFileIds(drawn)).toEqual(["file_0123456789abcdef"]);
    const renamed = videoSpec.files?.rename(drawn, new Map([["file_0123456789abcdef", "file_bbbbbbbbbbbbbbbb"]]));
    expect(renamed?.scenes[2]?.draw).toContain("file_bbbbbbbbbbbbbbbb");
    expect(videoModelView(drawn)).toContain("const accent = '#ff0000';");
    expect(videoModelView(drawn)).toContain("dots(ctx, where, 1)");
  });

  it("changes the shared code and one piece of a drawing", async () => {
    const next = await applyVideoOperations(
      drawn,
      [
        operation({ op: "replace_in_code", find: "#ff0000", replace: "#00ff00" }),
        operation({ op: "replace_in_scene", index: 2, find: "where, 1)", replace: "where, 2)" }),
        operation({ op: "update_scene", index: 3, html: "<p>Photo</p>", draw: "" }),
      ],
      same,
      added,
      noData,
    );
    expect(next.code).toContain("#00ff00");
    expect(next.scenes[1]?.draw).toContain("where, 2)");
    expect(next.scenes[2]?.draw).toBeUndefined();
    await expect(
      applyVideoOperations(
        drawn,
        [operation({ op: "replace_in_code", find: "nowhere", replace: "" })],
        same,
        added,
        noData,
      ),
    ).rejects.toThrow("the code has nothing matching find");
    expect(() => buildVideo({ css: "", scenes: [{ name: "", seconds: 2, html: "" }] })).toThrow("needs html or draw");
    const emptied = [
      operation({ op: "update_scene", index: 1, html: " " }),
      operation({ op: "update_scene", index: 2, html: "", draw: "" }),
    ];
    for (const change of emptied) {
      await expect(applyVideoOperations(drawn, [change], same, added, noData)).rejects.toThrow("needs html or draw");
    }
  });

  it("has helpers that give the same picture every time", () => {
    const helpers = new Function(
      `return ${videoDrawing({ ...drawn, code: "return [{ points, fly, keys, mix, random, during, ease }];" })?.source}()`,
    )()[0] as {
      points: {
        disc: (count: number, at: object) => Float32Array;
        line: (count: number, corners: number[][]) => Float32Array;
      };
      fly: (from: Float32Array, to: Float32Array, part: number) => Float32Array;
      keys: (t: number, stops: unknown[]) => unknown;
      mix: (from: string, to: string, part: number) => string;
      random: (seed: number) => number;
      during: (t: number, start: number, seconds: number) => number;
      ease: { linear: (part: number) => number };
    };
    const line = helpers.points.line(5, [
      [0, 0],
      [100, 0],
      [100, 100],
    ]);
    expect([...line]).toEqual([0, 0, 50, 0, 100, 0, 100, 50, 100, 100]);
    const disc = helpers.points.disc(5, { x: 0, y: 0, radius: 10 });
    expect([...helpers.fly(line, disc, 0)]).toEqual([...line]);
    helpers.fly(line, disc, 1).forEach((value, at) => expect(value).toBeCloseTo(disc[at]!, 4));
    expect([...helpers.fly(line, disc, 0.4)]).toEqual([...helpers.fly(line, disc, 0.4)]);
    expect(
      helpers.keys(0.5, [
        [0, [0, 10]],
        [1, [10, 20], helpers.ease.linear],
      ]),
    ).toEqual([5, 15]);
    expect(helpers.mix("#000", "#ffffff", 0.5)).toBe("rgba(128,128,128,1)");
    expect(helpers.random(3)).toBe(helpers.random(3));
    expect(new Set(Array.from({ length: 200 }, (_, seed) => helpers.random(seed))).size).toBeGreaterThan(195);
    expect(helpers.during(5, 1, 2)).toBe(1);
  });
});
