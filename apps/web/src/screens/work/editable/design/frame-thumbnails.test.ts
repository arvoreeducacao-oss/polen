import { describe, expect, it } from "vitest";
import {
  byDistanceTo,
  FrameThumbnails,
  frameImagesKey,
  frameThumbnailKey,
  frameThumbnailSize,
  frameThumbnailTier,
  frameThumbnailTierKey,
  readyPictureLanes,
  textKey,
  type ThumbnailJob,
} from "./frame-thumbnails.ts";

const frame = (html: string, width = 375, height = 812) => ({ html, width, height });

function testStore(limit = 600, decode: (url: string) => Promise<unknown> = () => Promise.resolve()) {
  const dropped: string[] = [];
  let made = 0;
  let now = 0;
  const waits: number[] = [];
  const store = new FrameThumbnails({
    makeUrl: () => `blob:thumb-${(made += 1)}`,
    dropUrl: (url) => dropped.push(url),
    decode,
    limit,
    pause: () => Promise.resolve(),
    clock: () => now,
    wait: (ms) => {
      waits.push(ms);
      now += ms;
      return Promise.resolve();
    },
  });
  return { store, dropped, waits, setNow: (value: number) => (now = value) };
}

const job = (key: string, order: string[], fail = false): ThumbnailJob => ({
  key,
  render: () => {
    order.push(key);
    return fail ? Promise.reject(new Error("render_failed")) : Promise.resolve(new Blob([key]));
  },
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("frame thumbnail keys", () => {
  it("change when the frame, its size or the design style change, and only then", () => {
    const css = textKey(".card{color:red}");
    const key = frameThumbnailKey(css, frame("<p>Hi</p>"));
    expect(frameThumbnailKey(css, frame("<p>Hi</p>"))).toBe(key);
    expect(frameThumbnailKey(css, frame("<p>Hello</p>"))).not.toBe(key);
    expect(frameThumbnailKey(css, frame("<p>Hi</p>", 390))).not.toBe(key);
    expect(frameThumbnailKey(textKey(".card{color:blue}"), frame("<p>Hi</p>"))).not.toBe(key);
  });

  it("draws a picture as wide as its tier, at most twice the frame, keeping the frame's shape", () => {
    expect(frameThumbnailSize({ width: 1366, height: 990 })).toEqual({ width: 320, height: 232 });
    expect(frameThumbnailSize({ width: 100, height: 200 })).toEqual({ width: 200, height: 400 });
    expect(frameThumbnailSize({ width: 1366, height: 990 }, 1920)).toEqual({ width: 1920, height: 1392 });
    expect(frameThumbnailSize({ width: 375, height: 812 }, 1920)).toEqual({ width: 750, height: 1624 });
  });

  it("picks the smallest tier that covers the frame's pixels on screen", () => {
    expect(frameThumbnailTier(60, 2)).toBe(320);
    expect(frameThumbnailTier(400, 2)).toBe(960);
    expect(frameThumbnailTier(700, 2)).toBe(1920);
    expect(frameThumbnailTier(3000, 2)).toBe(1920);
  });

  it("change when an image of the frame gets another address, so a picture drawn without it is drawn again", () => {
    const html = '<img src="moss-file:file_0123456789abcdef" alt="">';
    const local = frameImagesKey("", { html }, (id) => `/api/files/${id}`);
    const inDrive = frameImagesKey("", { html }, (id) => `/api/drive/items/item_1/blobs/${id}`);
    expect(local).not.toBe("");
    expect(inDrive).not.toBe(local);
    expect(frameImagesKey("", { html: "<p>Hi</p>" }, (id) => id)).toBe("");
    expect(frameImagesKey(".a{background:url(moss-file:file_0123456789abcdef)}", { html: "" }, (id) => id)).not.toBe(
      "",
    );
  });

  it("orders frames from the closest to the middle of the screen", () => {
    const frames = [
      { id: "far", x: 4000, y: 0, width: 100, height: 100 },
      { id: "near", x: 0, y: 0, width: 100, height: 100 },
      { id: "middle", x: 900, y: 0, width: 100, height: 100 },
    ];
    expect(byDistanceTo(frames, { x: 50, y: 50 }).map((item) => item.id)).toEqual(["near", "middle", "far"]);
  });
});

describe("frame thumbnails", () => {
  it("draws one frame at a time, in the order asked, and tells who listens", async () => {
    const { store } = testStore();
    const order: string[] = [];
    let heard = 0;
    store.subscribe(() => (heard += 1));
    store.request([job("a", order), job("b", order), job("a", order)]);
    await settle();
    expect(order).toEqual(["a", "b"]);
    expect(store.url("a")).toBe("blob:thumb-1");
    expect(store.url("b")).toBe("blob:thumb-2");
    expect(heard).toBe(2);
  });

  it("does not draw again a thumbnail it has, nor one that failed", async () => {
    const { store } = testStore();
    const order: string[] = [];
    store.request([job("a", order), job("broken", order, true)]);
    await settle();
    store.request([job("a", order), job("broken", order), job("c", order)]);
    await settle();
    expect(order).toEqual(["a", "broken", "c"]);
    expect(store.url("broken")).toBeUndefined();
  });

  it("tells which frame has no picture because drawing it failed, and lets listeners know", async () => {
    const { store } = testStore();
    const order: string[] = [];
    let heard = 0;
    store.subscribe(() => (heard += 1));
    store.request([
      job(frameThumbnailTierKey("ok", 320), order),
      job(frameThumbnailTierKey("broken", 320), order, true),
    ]);
    await settle();
    expect(store.failureCount()).toBe(1);
    expect(store.hasFailed("broken")).toBe(true);
    expect(store.hasFailed("ok")).toBe(false);
    expect(store.hasFailed("never-asked")).toBe(false);
    expect(heard).toBe(2);
  });

  it("follows the newest request, so frames that left the screen wait", async () => {
    const { store } = testStore();
    const order: string[] = [];
    store.request([job("a", order), job("b", order), job("c", order)]);
    store.request([job("c", order), job("a", order)]);
    await settle();
    expect(order).toEqual(["a", "c"]);
  });

  it("waits while the canvas moves, and draws once it has been still for a moment", async () => {
    const { store, waits } = testStore();
    const order: string[] = [];
    store.hold();
    store.request([job("a", order)]);
    await settle();
    expect(waits).toEqual([150]);
    expect(order).toEqual(["a"]);
  });

  it("draws a request that arrives while the last job is finishing", async () => {
    const { store } = testStore();
    const order: string[] = [];
    store.request([
      {
        key: "a",
        render: () => {
          order.push("a");
          store.request([job("b", order)]);
          return Promise.resolve(new Blob(["a"]));
        },
      },
    ]);
    await settle();
    await settle();
    expect(order).toEqual(["a", "b"]);
    expect(store.url("b")).toBe("blob:thumb-2");
  });

  it("shows the sharpest picture it has for a frame, the needed tier first", async () => {
    const { store } = testStore();
    const order: string[] = [];
    store.request([job(frameThumbnailTierKey("f", 320), order)]);
    await settle();
    expect(store.best("f", 1920)).toBe("blob:thumb-1");
    store.request([job(frameThumbnailTierKey("f", 1920), order)]);
    await settle();
    expect(store.best("f", 1920)).toBe("blob:thumb-2");
    expect(store.best("f", 320)).toBe("blob:thumb-1");
    expect(store.best("f", 960)).toBe("blob:thumb-2");
    expect(store.best("other", 320)).toBeUndefined();
  });

  it("keeps the newest thumbnails and frees the oldest past its limit", async () => {
    const { store, dropped } = testStore(2);
    const order: string[] = [];
    store.request([job("a", order), job("b", order), job("c", order)]);
    await settle();
    expect(store.url("a")).toBeUndefined();
    expect(store.url("c")).toBe("blob:thumb-3");
    expect(dropped).toEqual(["blob:thumb-1"]);
  });
});

describe("pictures the Drive already has", () => {
  const asked = (key: string, order: string[], answer: () => Promise<Blob | null>): ThumbnailJob => ({
    ...job(key, order),
    ready: answer,
  });

  it("come several at a time, never more than the lanes allow", async () => {
    const { store } = testStore();
    const drawn: string[] = [];
    const answers: (() => void)[] = [];
    const jobs = Array.from({ length: readyPictureLanes + 4 }, (_, index) =>
      asked(`f${index}`, drawn, () => new Promise((resolve) => answers.push(() => resolve(new Blob(["ready"]))))),
    );
    store.request(jobs);
    store.request(jobs);
    await settle();
    expect(answers).toHaveLength(readyPictureLanes);
    answers[0]?.();
    await settle();
    expect(answers).toHaveLength(readyPictureLanes + 1);
    for (const answer of answers) answer();
    await settle();
    for (const answer of answers) answer();
    await settle();
    expect(jobs.every((each) => store.url(each.key))).toBe(true);
    expect(drawn).toEqual([]);
  });

  it("are drawn here when the Drive does not have them, without holding back the ones it has", async () => {
    const { store } = testStore();
    const drawn: string[] = [];
    let release: () => void = () => undefined;
    store.request([
      {
        key: "missing",
        ready: () => Promise.resolve(null),
        render: () => {
          drawn.push("missing");
          return new Promise((resolve) => (release = () => resolve(new Blob(["drawn"]))));
        },
      },
      asked("refused", drawn, () => Promise.reject(new Error("offline"))),
      asked("kept", drawn, () => Promise.resolve(new Blob(["ready"]))),
    ]);
    await settle();
    expect(drawn).toEqual(["missing"]);
    expect(store.url("kept")).toBeDefined();
    release();
    await settle();
    expect(drawn).toEqual(["missing", "refused"]);
    expect(store.url("missing")).toBeDefined();
    expect(store.url("refused")).toBeDefined();
  });

  it("are asked for once, even past the number of pictures kept", async () => {
    const { store } = testStore(2);
    const answered: string[] = [];
    store.request(
      ["a", "b", "c", "d"].map((key) =>
        asked(key, [], () => {
          answered.push(key);
          return Promise.resolve(new Blob(["ready"]));
        }),
      ),
    );
    await settle();
    expect(answered).toEqual(["a", "b", "c", "d"]);
    expect(store.url("a")).toBeUndefined();
    expect(store.url("d")).toBeDefined();
  });

  it("are drawn here when the one that comes is of another size, so the frame never stretches it", async () => {
    const shapes: Record<string, { naturalWidth: number; naturalHeight: number }> = {
      "blob:thumb-1": { naturalWidth: 960, naturalHeight: 2079 },
      "blob:thumb-2": { naturalWidth: 960, naturalHeight: 1230 },
    };
    const { store, dropped } = testStore(600, async (url) => shapes[url]);
    const order: string[] = [];
    const resized = frame("<p>Hi</p>", 572, 733);
    store.request([
      { ...job("a@960", order), size: frameThumbnailSize(resized, 960), ready: async () => new Blob(["old size"]) },
    ]);
    await settle();
    expect(order).toEqual(["a@960"]);
    expect(dropped).toEqual(["blob:thumb-1"]);
    expect(store.url("a@960")).toBe("blob:thumb-2");
  });

  it("wait while the canvas moves", async () => {
    const { store, waits } = testStore();
    store.hold();
    store.request([asked("a", [], () => Promise.resolve(new Blob(["ready"])))]);
    await settle();
    expect(waits).toEqual([150]);
    expect(store.url("a")).toBeDefined();
  });
});

describe("a picture that replaces another", () => {
  it("shows only once the browser has it ready to draw, so the frame never goes blank in between", async () => {
    let finish: () => void = () => undefined;
    const { store } = testStore(600, () => new Promise<void>((resolve) => (finish = resolve)));
    store.request([job("a", [])]);
    await settle();
    expect(store.url("a")).toBeUndefined();
    finish();
    await settle();
    expect(store.url("a")).toBe("blob:thumb-1");
  });

  it("is let go when the browser cannot draw it", async () => {
    const { store, dropped } = testStore(600, () => Promise.reject(new Error("broken")));
    store.request([job("a", [])]);
    await settle();
    expect(store.url("a")).toBeUndefined();
    expect(dropped).toEqual(["blob:thumb-1"]);
  });
});
