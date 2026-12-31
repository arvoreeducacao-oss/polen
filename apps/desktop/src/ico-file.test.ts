import { describe, expect, it } from "vitest";
import { icoFile, icoSizes } from "./ico-file.ts";

describe("the Windows icon file", () => {
  it("lists every size in order and points each entry at its picture", () => {
    const images = [...icoSizes].reverse().map((size) => ({ size, png: Buffer.from(`png-${size}`) }));
    const file = icoFile(images);
    expect(file.readUInt16LE(2)).toBe(1);
    expect(file.readUInt16LE(4)).toBe(icoSizes.length);
    icoSizes.forEach((size, index) => {
      const at = 6 + index * 16;
      expect(file.readUInt8(at)).toBe(size === 256 ? 0 : size);
      const length = file.readUInt32LE(at + 8);
      const offset = file.readUInt32LE(at + 12);
      expect(file.subarray(offset, offset + length).toString()).toBe(`png-${size}`);
    });
  });
});
