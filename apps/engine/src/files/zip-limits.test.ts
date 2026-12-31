import { deflateRawSync } from "node:zlib";
import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { Workbook } from "@polen/shared/spreadsheet";
import { workbookToXlsx } from "@polen/shared/spreadsheet/office-files";
import { zipInflatesWithin } from "./zip-limits.ts";

type ZipEntry = { name: string; content: Buffer; declaredSize?: number; comment?: Buffer };

function zipOf(
  input: ZipEntry | ZipEntry[],
  { prefix = Buffer.alloc(0), listedEntries }: { prefix?: Buffer; listedEntries?: number } = {},
): Uint8Array {
  const entries = Array.isArray(input) ? input : [input];
  const records: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = prefix.byteLength;
  for (const entry of entries) {
    const name = Buffer.from(entry.name);
    const data = deflateRawSync(entry.content);
    const declared = entry.declaredSize ?? entry.content.byteLength;
    const comment = entry.comment ?? Buffer.alloc(0);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.byteLength, 18);
    local.writeUInt32LE(declared, 22);
    local.writeUInt16LE(name.byteLength, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(data.byteLength, 20);
    central.writeUInt32LE(declared, 24);
    central.writeUInt16LE(name.byteLength, 28);
    central.writeUInt16LE(comment.byteLength, 32);
    central.writeUInt32LE(offset, 42);
    records.push(local, name, data);
    directory.push(central, name, comment);
    offset += local.byteLength + name.byteLength + data.byteLength;
  }
  const directoryBytes = Buffer.concat(directory);
  const listed = listedEntries ?? entries.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(listed, 8);
  end.writeUInt16LE(listed, 10);
  end.writeUInt32LE(directoryBytes.byteLength, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([prefix, ...records, directoryBytes, end]));
}

const sheet = (size: number) => Buffer.alloc(size, "a");

describe("zipInflatesWithin", () => {
  it("lets a workbook through and refuses it under a smaller budget", () => {
    const workbook = Workbook.parse({
      schemaVersion: 1,
      sheets: [{ id: "sheet-1", name: "Pipeline", cells: { A1: { value: "Northwind" }, B1: { value: 4200 } } }],
    });
    const bytes = workbookToXlsx(workbook);
    expect(zipInflatesWithin(bytes)).toBe(true);
    expect(zipInflatesWithin(bytes, 100)).toBe(false);
  });

  it("measures what an entry really inflates to, not the size it declares", () => {
    const honest = zipOf({ name: "xl/worksheets/sheet1.xml", content: sheet(2_000_000) });
    const lying = zipOf({ name: "xl/worksheets/sheet1.xml", content: sheet(2_000_000), declaredSize: 10 });
    expect(zipInflatesWithin(honest, 3_000_000)).toBe(true);
    expect(zipInflatesWithin(honest, 1_000_000)).toBe(false);
    expect(zipInflatesWithin(lying, 1_000_000)).toBe(false);
  });

  it("refuses a cut zip and leaves files that are not zips to their own checks", () => {
    const whole = zipOf({ name: "xl/workbook.xml", content: sheet(1_000) });
    expect(zipInflatesWithin(whole.subarray(0, whole.byteLength - 10))).toBe(false);
    expect(zipInflatesWithin(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 1, 2, 3]))).toBe(true);
    expect(zipInflatesWithin(new TextEncoder().encode("Northwind quarterly notes"))).toBe(true);
  });

  it("finds a zip that starts after other bytes and refuses it", () => {
    const prefix = Buffer.from("Northwind quarterly notes\n");
    const placed = zipOf({ name: "word/document.xml", content: sheet(2_000_000) }, { prefix });
    expect(Object.keys(unzipSync(placed))).toEqual(["word/document.xml"]);
    expect(zipInflatesWithin(placed, 1_000_000)).toBe(false);
    expect(zipInflatesWithin(placed)).toBe(false);
    const shifted = new Uint8Array(
      Buffer.concat([prefix, zipOf({ name: "word/document.xml", content: sheet(2_000_000) })]),
    );
    expect(zipInflatesWithin(shifted)).toBe(false);
  });

  it("refuses a central directory with more entries than the end record lists", () => {
    const entries = [
      { name: "word/document.xml", content: sheet(1_000) },
      { name: "word/styles.xml", content: sheet(2_000_000) },
    ];
    expect(zipInflatesWithin(zipOf(entries), 3_000_000)).toBe(true);
    expect(zipInflatesWithin(zipOf(entries, { listedEntries: 1 }), 3_000_000)).toBe(false);
  });

  it("refuses an archive with a zip64 locator before its end record", () => {
    const locator = Buffer.alloc(20);
    locator.writeUInt32LE(0x07064b50, 0);
    const plain = zipOf({ name: "word/document.xml", content: sheet(1_000), comment: Buffer.alloc(20) });
    const marked = zipOf({ name: "word/document.xml", content: sheet(1_000), comment: locator });
    expect(zipInflatesWithin(plain)).toBe(true);
    expect(zipInflatesWithin(marked)).toBe(false);
  });
});
