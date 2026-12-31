import { Video, type VideoRender, type VideoRenderBody } from "@polen/shared";
import { describe, expect, it } from "vitest";
import { ApiError } from "../../../../lib/api.ts";
import { driveBlobOf, driveBlobUrl } from "../../../drive/drive-blobs.ts";
import { VideoDownloads, videoRenderBody, type VideoRenderServer } from "./downloads.ts";

const sha256 = "cd".repeat(32);
const video = Video.parse({
  schemaVersion: 1,
  css: "",
  scenes: [
    {
      id: "s_open0001",
      name: "Opening",
      seconds: 3,
      html: '<img src="polen-file:file_0123456789abcdef"><img src="polen-file:file_fedcba9876543210">',
    },
  ],
});
const shown = {
  title: " Northwind in 2027 ",
  video,
  imageSource: (id: string) =>
    id === "file_0123456789abcdef" ? `/api/files/${id}` : driveBlobUrl("item_0001", sha256),
};

const step = (state: VideoRender["state"], percent: number, problem: VideoRender["problem"] = null): VideoRender => ({
  id: "render_1",
  format: "mp4",
  state,
  percent,
  problem,
});

function setup(checks: (VideoRender | Error)[], start?: () => Promise<VideoRender>) {
  const seen: string[] = [];
  const saved: string[] = [];
  const canceled: string[] = [];
  const bodies: VideoRenderBody[] = [];
  let note: (() => void) | null = null;
  const server: VideoRenderServer = {
    start: async (body) => {
      bodies.push(body);
      return start ? await start() : step("waiting", 0);
    },
    check: async () => {
      const next = checks.shift() ?? step("done", 100);
      if (next instanceof Error) throw next;
      return next;
    },
    cancel: async (id) => canceled.push(id),
    save: (url) => saved.push(url),
    wait: (milliseconds) =>
      milliseconds > 5_000 ? new Promise((resolve) => (note = () => resolve())) : Promise.resolve(),
  };
  const downloads = new VideoDownloads(server);
  downloads.subscribe(() => {
    const now = downloads.get("art_1");
    seen.push(now ? `${now.state} ${now.percent}` : "closed");
  });
  const settled = () => new Promise((resolve) => setTimeout(resolve, 5));
  return { downloads, seen, saved, canceled, bodies, settled, endNote: () => note?.() };
}

describe("the download of a video", () => {
  it("follows the recording, saves the file once and lets the note go", async () => {
    const { downloads, seen, saved, settled, endNote } = setup([step("running", 40), step("running", 80)]);
    downloads.show("art_1", () => shown);
    void downloads.start("art_1", "mp4");
    await settled();
    expect(seen).toEqual(["preparing 0", "preparing 0", "preparing 40", "preparing 80", "ready 100"]);
    expect(saved).toEqual(["/api/videos/renders/render_1/file"]);
    endNote();
    await settled();
    expect(downloads.get("art_1")).toBeNull();
  });

  it("sends what is on screen and where each shared picture lives", () => {
    const body = videoRenderBody(shown, "gif");
    expect(body.title).toBe("Northwind in 2027");
    expect(body.pictures).toEqual({ file_fedcba9876543210: { itemId: "item_0001", sha256 } });
    expect(driveBlobOf("/api/files/file_0123456789abcdef")).toBeNull();
  });

  it("waits for the video to be on screen when it was asked for somewhere else", async () => {
    const { downloads, bodies, settled } = setup([]);
    downloads.whenShown("art_1", "gif");
    await settled();
    expect(bodies).toHaveLength(0);
    downloads.show("art_1", () => shown);
    await settled();
    expect(bodies.map((body) => body.format)).toEqual(["gif"]);
  });

  it("stops the recording when the person cancels", async () => {
    const { downloads, saved, canceled, settled } = setup([], () => new Promise(() => undefined));
    downloads.show("art_1", () => shown);
    void downloads.start("art_1", "mp4");
    downloads.cancel("art_1");
    await settled();
    expect(downloads.get("art_1")).toBeNull();
    expect(saved).toEqual([]);
    const late = setup([step("running", 10)]);
    late.downloads.show("art_1", () => shown);
    const run = late.downloads.start("art_1", "mp4");
    late.downloads.cancel("art_1");
    await run;
    expect(late.canceled).toEqual(["render_1"]);
    expect(late.saved).toEqual([]);
    expect(canceled).toEqual([]);
  });

  it("goes on through a short outage and says what went wrong otherwise", async () => {
    const outage = setup([new ApiError(0, "offline"), step("running", 50), step("done", 100)]);
    outage.downloads.show("art_1", () => shown);
    void outage.downloads.start("art_1", "mp4");
    await outage.settled();
    expect(outage.saved).toHaveLength(1);

    const cases: [(VideoRender | Error)[], (() => Promise<VideoRender>) | undefined, string][] = [
      [[step("failed", 0, "missing_picture")], undefined, "missing_picture"],
      [[step("failed", 0)], undefined, "not_recorded"],
      [[new ApiError(404, "not_found")], undefined, "not_recorded"],
      [[], () => Promise.reject(new ApiError(409, "cloud_only")), "cloud_only"],
      [[], () => Promise.reject(new ApiError(429, "busy")), "busy"],
    ];
    for (const [checks, start, problem] of cases) {
      const failed = setup(checks, start);
      failed.downloads.show("art_1", () => shown);
      await failed.downloads.start("art_1", "mp4");
      expect(failed.downloads.get("art_1")).toMatchObject({ state: "failed", problem });
    }
  });
});
