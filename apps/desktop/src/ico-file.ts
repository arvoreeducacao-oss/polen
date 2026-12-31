export const icoSizes = [16, 24, 32, 48, 64, 128, 256] as const;

export function icoFile(images: readonly { size: number; png: Buffer }[]): Buffer {
  const sorted = [...images].sort((left, right) => left.size - right.size);
  const directory = Buffer.alloc(6 + 16 * sorted.length);
  directory.writeUInt16LE(0, 0);
  directory.writeUInt16LE(1, 2);
  directory.writeUInt16LE(sorted.length, 4);
  let offset = directory.length;
  sorted.forEach(({ size, png }, index) => {
    const at = 6 + index * 16;
    directory.writeUInt8(size >= 256 ? 0 : size, at);
    directory.writeUInt8(size >= 256 ? 0 : size, at + 1);
    directory.writeUInt16LE(1, at + 4);
    directory.writeUInt16LE(32, at + 6);
    directory.writeUInt32LE(png.length, at + 8);
    directory.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });
  return Buffer.concat([directory, ...sorted.map((image) => image.png)]);
}
