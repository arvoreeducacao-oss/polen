import { describe, expect, it } from "vitest";
import {
  cropPng,
  decodePng,
  encodePng,
  icnsEntries,
  icnsFile,
  icnsRunLength,
  icoFile,
  icoSizes,
} from "./icon-files.mjs";

function square(size, color) {
  const rgba = Buffer.alloc(size * size * 4);
  for (let pixel = 0; pixel < size * size; pixel += 1) rgba.set(color, pixel * 4);
  return { width: size, height: size, rgba };
}

function expandRunLength(packed, length) {
  const out = [];
  let index = 0;
  while (out.length < length) {
    const control = packed[index];
    if (control >= 128) {
      for (let count = 0; count < control - 125; count += 1) out.push(packed[index + 1]);
      index += 2;
    } else {
      out.push(...packed.subarray(index + 1, index + 2 + control));
      index += control + 2;
    }
  }
  return Buffer.from(out);
}

describe("desktop icon files", () => {
  it("reads back the pixels of a PNG it wrote", () => {
    const image = square(3, [242, 181, 51, 255]);
    image.rgba.set([58, 38, 8, 128], 4 * 4);
    const decoded = decodePng(encodePng(image));
    expect(decoded.width).toBe(3);
    expect(decoded.height).toBe(3);
    expect([...decoded.rgba]).toEqual([...image.rgba]);
  });

  it("crops a drawing to the top left square of the icon size", () => {
    const canvas = square(8, [0, 0, 0, 0]);
    canvas.rgba.set([242, 181, 51, 255], 0);
    const cropped = decodePng(cropPng(encodePng(canvas), 2));
    expect(cropped.width).toBe(2);
    expect([...cropped.rgba.subarray(0, 4)]).toEqual([242, 181, 51, 255]);
    expect(() => cropPng(encodePng(canvas), 16)).toThrow("smaller than 16");
  });

  it("compresses an ARGB plane the way the macOS icon format reads it", () => {
    const plane = Buffer.from([...Array(140).fill(7), 1, 2, 3, 3, 4, ...Array(5).fill(9), 5]);
    expect([...expandRunLength(icnsRunLength(plane), plane.length)]).toEqual([...plane]);
  });

  it("packs every macOS size, with ARGB for 16 and 32 and PNG above", () => {
    const images = icnsEntries.map(({ type, size }) => ({ type, png: encodePng(square(size, [242, 181, 51, 255])) }));
    const file = icnsFile(images);
    expect(file.toString("latin1", 0, 4)).toBe("icns");
    expect(file.readUInt32BE(4)).toBe(file.length);
    const found = [];
    for (let offset = 8; offset < file.length; offset += file.readUInt32BE(offset + 4)) {
      found.push([file.toString("latin1", offset, offset + 4), file.toString("latin1", offset + 8, offset + 12)]);
    }
    expect(found.map(([type]) => type)).toEqual(icnsEntries.map(({ type }) => type));
    expect(Object.fromEntries(found)).toMatchObject({ ic04: "ARGB", ic05: "ARGB", ic10: "\u0089PNG" });
  });

  it("packs the Windows sizes as bitmaps below 256 and a PNG at 256", () => {
    const images = icoSizes.map((size) => ({ size, png: encodePng(square(size, [58, 38, 8, 255])) }));
    const file = icoFile(images);
    expect(file.readUInt16LE(2)).toBe(1);
    expect(file.readUInt16LE(4)).toBe(icoSizes.length);
    icoSizes.forEach((size, index) => {
      const entry = 6 + index * 16;
      expect(file.readUInt8(entry)).toBe(size >= 256 ? 0 : size);
      const length = file.readUInt32LE(entry + 8);
      const offset = file.readUInt32LE(entry + 12);
      expect(offset + length).toBeLessThanOrEqual(file.length);
      if (size >= 256) {
        expect(file.toString("latin1", offset + 1, offset + 4)).toBe("PNG");
      } else {
        expect(file.readUInt32LE(offset)).toBe(40);
        expect(file.readInt32LE(offset + 8)).toBe(size * 2);
        expect([...file.subarray(offset + 40, offset + 44)]).toEqual([8, 38, 58, 255]);
      }
    });
  });
});
