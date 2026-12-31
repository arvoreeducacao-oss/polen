export type ByteRange = { start: number; end: number };

export function byteRange(header: string | undefined, size: number): ByteRange | "unsatisfiable" | null {
  const asked = /^bytes=(\d*)-(\d*)$/.exec(header ?? "");
  if (!asked || (!asked[1] && !asked[2])) return null;
  const start = asked[1] ? Number(asked[1]) : Math.max(0, size - Number(asked[2]));
  const end = asked[1] && asked[2] ? Math.min(Number(asked[2]), size - 1) : size - 1;
  return start < size && start <= end ? { start, end } : "unsatisfiable";
}

export const wholeFile = (size: number): ByteRange => ({ start: 0, end: size - 1 });

export function streamPart(
  read: (start: number, length: number) => Promise<Uint8Array>,
  part: ByteRange,
  chunkBytes = 4 * 1024 * 1024,
): ReadableStream<Uint8Array<ArrayBuffer>> {
  let next = part.start;
  return new ReadableStream({
    pull: async (controller) => {
      if (next > part.end) {
        controller.close();
        return;
      }
      const bytes = await read(next, Math.min(chunkBytes, part.end - next + 1));
      if (bytes.byteLength === 0) throw new Error("the file ended before its size");
      next += bytes.byteLength;
      controller.enqueue(new Uint8Array(bytes));
    },
  });
}
