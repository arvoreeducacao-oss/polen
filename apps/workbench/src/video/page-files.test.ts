import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import {
  addressOfPage,
  byteRange,
  clearPlaceFor,
  fileInFolder,
  maxPartBytes,
  pathOfAddress,
  readServed,
} from "./page-files.ts";

const folders: string[] = [];

afterEach(() => {
  for (const path of folders.splice(0)) rmSync(path, { recursive: true, force: true });
});

function folder() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "polen-video-")));
  folders.push(base);
  const root = join(base, "chat");
  mkdirSync(join(root, "work"), { recursive: true });
  writeFileSync(join(root, "work", "my page.html"), "<html></html>");
  writeFileSync(join(base, "secret.txt"), "secret");
  symlinkSync(join(base, "secret.txt"), join(root, "work", "link.txt"));
  return root;
}

it("gives the page an address and finds the file behind it", async () => {
  const root = folder();
  const address = await addressOfPage(root, "work/my page.html");
  expect(address).toBe("http://video.invalid/work/my%20page.html");
  expect(await fileInFolder(root, pathOfAddress(address ?? "") ?? "")).toBe(join(root, "work", "my page.html"));
  expect(await addressOfPage(root, "work/none.html")).toBeNull();
});

it("never serves a file outside the folder", async () => {
  const root = folder();
  expect(await fileInFolder(root, "../secret.txt")).toBeNull();
  expect(await fileInFolder(root, "work/link.txt")).toBeNull();
  expect(await fileInFolder(root, "work")).toBeNull();
  expect(pathOfAddress("https://example.com/work/my%20page.html")).toBeNull();
  expect(pathOfAddress("file:///etc/passwd")).toBeNull();
});

it("reads the range a player asks for", () => {
  expect(byteRange("bytes=0-", 100)).toEqual({ start: 0, end: 99 });
  expect(byteRange("bytes=10-19", 100)).toEqual({ start: 10, end: 19 });
  expect(byteRange("bytes=-10", 100)).toEqual({ start: 90, end: 99 });
  expect(byteRange("bytes=200-", 100)).toBeNull();
  expect(byteRange(undefined, 100)).toBeNull();
});

it("reads only the part a player asks for, a few megabytes at a time", async () => {
  const root = folder();
  const clip = join(root, "work", "clip.mp4");
  writeFileSync(clip, Buffer.alloc(maxPartBytes + 10, 7));
  const part = await readServed(clip, "bytes=2-4");
  expect(part).toEqual({ size: maxPartBytes + 10, range: { start: 2, end: 4 }, body: Buffer.from([7, 7, 7]) });
  const open = await readServed(clip, "bytes=0-");
  expect(open.range).toEqual({ start: 0, end: maxPartBytes - 1 });
  expect(open.body).toHaveLength(maxPartBytes);
  expect((await readServed(clip, undefined)).body).toHaveLength(maxPartBytes + 10);
});

it("saves the video only inside the folder, even through a link", async () => {
  const root = folder();
  const outside = join(root, "..", "elsewhere");
  mkdirSync(outside);
  symlinkSync(outside, join(root, "output"));
  expect(await clearPlaceFor(root, join(root, "output", "deep", "video.mp4"))).toBe(false);
  expect(existsSync(join(outside, "deep"))).toBe(false);
  symlinkSync(join(root, "..", "secret.txt"), join(root, "video.mp4"));
  expect(await clearPlaceFor(root, join(root, "video.mp4"))).toBe(true);
  expect(existsSync(join(root, "video.mp4"))).toBe(false);
  expect(existsSync(join(root, "..", "secret.txt"))).toBe(true);
  expect(await clearPlaceFor(root, join(root, "made", "video.mp4"))).toBe(true);
  expect(existsSync(join(root, "made"))).toBe(true);
});
