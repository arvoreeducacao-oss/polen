import { crc32, deflateSync, inflateSync } from "node:zlib";

const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export const icnsEntries = [
  { type: "ic04", size: 16 },
  { type: "ic11", size: 32 },
  { type: "ic05", size: 32 },
  { type: "ic12", size: 64 },
  { type: "ic07", size: 128 },
  { type: "ic13", size: 256 },
  { type: "ic08", size: 256 },
  { type: "ic14", size: 512 },
  { type: "ic09", size: 512 },
  { type: "ic10", size: 1024 },
];

export const icoSizes = [16, 24, 32, 48, 64, 128, 256];

function chunks(png) {
  if (!png.subarray(0, 8).equals(pngSignature)) throw new Error("Not a PNG file.");
  const found = [];
  let offset = 8;
  while (offset < png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.toString("latin1", offset + 4, offset + 8);
    found.push({ type, data: png.subarray(offset + 8, offset + 8 + length) });
    offset += 12 + length;
  }
  return found;
}

function paeth(left, up, upLeft) {
  const estimate = left + up - upLeft;
  const toLeft = Math.abs(estimate - left);
  const toUp = Math.abs(estimate - up);
  const toUpLeft = Math.abs(estimate - upLeft);
  if (toLeft <= toUp && toLeft <= toUpLeft) return left;
  return toUp <= toUpLeft ? up : upLeft;
}

export function decodePng(png) {
  const all = chunks(png);
  const header = all.find((chunk) => chunk.type === "IHDR")?.data;
  if (!header) throw new Error("The PNG has no header.");
  const width = header.readUInt32BE(0);
  const height = header.readUInt32BE(4);
  const [bitDepth, colorType, , , interlace] = header.subarray(8, 13);
  if (bitDepth !== 8 || (colorType !== 6 && colorType !== 2) || interlace !== 0) {
    throw new Error("Only 8-bit RGB or RGBA PNG files without interlacing are supported.");
  }
  const channels = colorType === 6 ? 4 : 3;
  const packed = inflateSync(Buffer.concat(all.filter((chunk) => chunk.type === "IDAT").map((chunk) => chunk.data)));
  const stride = width * channels;
  const rows = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const filter = packed[y * (stride + 1)];
    const source = packed.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x += 1) {
      const left = x >= channels ? rows[y * stride + x - channels] : 0;
      const up = y > 0 ? rows[(y - 1) * stride + x] : 0;
      const upLeft = x >= channels && y > 0 ? rows[(y - 1) * stride + x - channels] : 0;
      const predictor = [0, left, up, (left + up) >> 1, paeth(left, up, upLeft)][filter];
      if (predictor === undefined) throw new Error("The PNG uses an unknown filter.");
      rows[y * stride + x] = (source[x] + predictor) & 0xff;
    }
  }
  const rgba = Buffer.alloc(width * height * 4);
  for (let pixel = 0; pixel < width * height; pixel += 1) {
    rows.copy(rgba, pixel * 4, pixel * channels, pixel * channels + channels);
    if (channels === 3) rgba[pixel * 4 + 3] = 255;
  }
  return { width, height, rgba };
}

function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "latin1");
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, tail]);
}

export function encodePng({ width, height, rgba }) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    rgba.copy(rows, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  return Buffer.concat([
    pngSignature,
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

export function cropPng(png, size) {
  const { width, height, rgba } = decodePng(png);
  if (width < size || height < size) throw new Error(`The drawing is ${width}x${height}, smaller than ${size}.`);
  const cropped = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y += 1) rgba.copy(cropped, y * size * 4, y * width * 4, y * width * 4 + size * 4);
  return encodePng({ width: size, height: size, rgba: cropped });
}

const argbTypes = new Set(["ic04", "ic05"]);

export function icnsRunLength(bytes) {
  const out = [];
  let index = 0;
  while (index < bytes.length) {
    let run = 1;
    while (index + run < bytes.length && run < 130 && bytes[index + run] === bytes[index]) run += 1;
    if (run >= 3) {
      out.push(run + 125, bytes[index]);
      index += run;
      continue;
    }
    const start = index;
    while (index < bytes.length && index - start < 128) {
      if (index + 2 < bytes.length && bytes[index] === bytes[index + 1] && bytes[index] === bytes[index + 2]) {
        break;
      }
      index += 1;
    }
    out.push(index - start - 1, ...bytes.subarray(start, index));
  }
  return Buffer.from(out);
}

function argbData(png) {
  const { width, height, rgba } = decodePng(png);
  const planes = [3, 0, 1, 2].map((channel) => {
    const plane = Buffer.alloc(width * height);
    for (let pixel = 0; pixel < width * height; pixel += 1) plane[pixel] = rgba[pixel * 4 + channel];
    return icnsRunLength(plane);
  });
  return Buffer.concat([Buffer.from("ARGB", "latin1"), ...planes]);
}

export function icnsFile(images) {
  const entries = images.map(({ type, png }) => {
    const data = argbTypes.has(type) ? argbData(png) : png;
    const head = Buffer.alloc(8);
    head.write(type, 0, "latin1");
    head.writeUInt32BE(data.length + 8, 4);
    return Buffer.concat([head, data]);
  });
  const head = Buffer.alloc(8);
  head.write("icns", 0, "latin1");
  head.writeUInt32BE(8 + entries.reduce((total, entry) => total + entry.length, 0), 4);
  return Buffer.concat([head, ...entries]);
}

function bitmapEntry(png) {
  const { width, height, rgba } = decodePng(png);
  const info = Buffer.alloc(40);
  info.writeUInt32LE(40, 0);
  info.writeInt32LE(width, 4);
  info.writeInt32LE(height * 2, 8);
  info.writeUInt16LE(1, 12);
  info.writeUInt16LE(32, 14);
  const pixels = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const from = (y * width + x) * 4;
      const to = ((height - 1 - y) * width + x) * 4;
      pixels[to] = rgba[from + 2];
      pixels[to + 1] = rgba[from + 1];
      pixels[to + 2] = rgba[from];
      pixels[to + 3] = rgba[from + 3];
    }
  }
  const maskStride = Math.ceil(width / 32) * 4;
  return Buffer.concat([info, pixels, Buffer.alloc(maskStride * height)]);
}

export function icoFile(images) {
  const sorted = [...images].sort((a, b) => a.size - b.size);
  const bodies = sorted.map(({ size, png }) => (size >= 256 ? png : bitmapEntry(png)));
  const directory = Buffer.alloc(6 + 16 * sorted.length);
  directory.writeUInt16LE(0, 0);
  directory.writeUInt16LE(1, 2);
  directory.writeUInt16LE(sorted.length, 4);
  let offset = directory.length;
  sorted.forEach(({ size }, index) => {
    const at = 6 + index * 16;
    directory.writeUInt8(size >= 256 ? 0 : size, at);
    directory.writeUInt8(size >= 256 ? 0 : size, at + 1);
    directory.writeUInt16LE(1, at + 4);
    directory.writeUInt16LE(32, at + 6);
    directory.writeUInt32LE(bodies[index].length, at + 8);
    directory.writeUInt32LE(offset, at + 12);
    offset += bodies[index].length;
  });
  return Buffer.concat([directory, ...bodies]);
}
