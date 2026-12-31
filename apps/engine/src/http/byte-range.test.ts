import { expect, it } from "vitest";
import { byteRange, streamPart, wholeFile } from "./byte-range.ts";

it("reads the part of a file a player asks for", () => {
  expect(byteRange("bytes=0-1", 100)).toEqual({ start: 0, end: 1 });
  expect(byteRange("bytes=90-", 100)).toEqual({ start: 90, end: 99 });
  expect(byteRange("bytes=-5", 100)).toEqual({ start: 95, end: 99 });
  expect(byteRange("bytes=50-500", 100)).toEqual({ start: 50, end: 99 });
});

it("answers with the whole file when nothing useful was asked", () => {
  expect(byteRange(undefined, 100)).toBeNull();
  expect(byteRange("bytes=-", 100)).toBeNull();
  expect(byteRange("bytes=0-1,5-9", 100)).toBeNull();
});

it("refuses a part that is not in the file", () => {
  expect(byteRange("bytes=100-", 100)).toBe("unsatisfiable");
  expect(byteRange("bytes=0-", 0)).toBe("unsatisfiable");
});

it("streams only the asked part, a piece at a time", async () => {
  const file = new Uint8Array(100).map((_, index) => index);
  const asked: [number, number][] = [];
  const read = async (start: number, length: number) => {
    asked.push([start, length]);
    return file.subarray(start, start + length);
  };
  const part = await new Response(streamPart(read, { start: 10, end: 34 }, 10)).arrayBuffer();
  expect([...new Uint8Array(part)]).toEqual([...file.subarray(10, 35)]);
  expect(asked).toEqual([
    [10, 10],
    [20, 10],
    [30, 5],
  ]);
  expect((await new Response(streamPart(read, wholeFile(0))).arrayBuffer()).byteLength).toBe(0);
});

it("breaks the answer when the file shrank meanwhile", async () => {
  const empty = async () => new Uint8Array(0);
  await expect(new Response(streamPart(empty, { start: 0, end: 9 })).arrayBuffer()).rejects.toThrow();
});
