import { describe, expect, it } from "vitest";
import { connectorFileName, findResultFiles, maxFileNameChars, readBase64 } from "./result-files.ts";

const xlsxMime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const workbookBytes = Buffer.concat([Buffer.from("PK\u0003\u0004"), Buffer.alloc(4096, 7)]);
const workbookBase64 = workbookBytes.toString("base64");
const limits = { maxBytes: 1024 * 1024 };

function driveDownload(content: string) {
  return { id: "file-northwind-q3", title: "Q3 pipeline", mimeType: xlsxMime, content };
}

describe("readBase64", () => {
  it("decodes standard, url-safe and wrapped base64 and reports the size", () => {
    expect(readBase64(Buffer.from("Northwind").toString("base64"), 100)?.bytes?.toString()).toBe("Northwind");
    expect(readBase64(Buffer.from([251, 255, 254]).toString("base64url"), 100)?.bytes).toEqual(
      Buffer.from([251, 255, 254]),
    );
    const wrapped = workbookBase64.replace(/(.{76})/g, "$1\r\n");
    expect(readBase64(wrapped, 1024 * 1024)?.bytes).toEqual(workbookBytes);
    expect(readBase64(workbookBase64, 10)).toEqual({ size: workbookBytes.byteLength, bytes: null });
  });

  it("refuses text that is not base64", () => {
    expect(readBase64("Pipeline review for Northwind, third quarter.", 100)).toBeNull();
    expect(readBase64("abcde", 100)).toBeNull();
    expect(readBase64("ab=c", 100)).toBeNull();
    expect(readBase64("abc", 100)).toBeNull();
  });
});

describe("connectorFileName", () => {
  it("keeps one plain name with an extension from the type when it has none", () => {
    expect(connectorFileName("Q3 pipeline", xlsxMime)).toBe("Q3 pipeline.xlsx");
    expect(connectorFileName("Budget 2026.xlsx", xlsxMime)).toBe("Budget 2026.xlsx");
    expect(connectorFileName("Notes v1.2", "text/plain; charset=utf-8")).toBe("Notes v1.2.txt");
    expect(connectorFileName("../../etc/passwd", "application/octet-stream")).toBe("passwd");
    expect(connectorFileName("..\\..\\.env", "text/plain")).toBe("env.txt");
    expect(connectorFileName('...a<b>:"c|d?e*\u0000', "text/csv")).toBe("a_b___c_d_e_.csv");
    expect(connectorFileName(null, "application/pdf")).toBe("file.pdf");
    expect(connectorFileName("Lic\u0327o\u0303es.xlsx", xlsxMime)).toBe("Li\u00e7\u00f5es.xlsx");
    expect(connectorFileName("   ", "application/octet-stream")).toBe("file");
  });

  it("caps the length and keeps the extension", () => {
    const name = connectorFileName(`${"a".repeat(400)}.xlsx`, xlsxMime);
    expect(name.length).toBe(maxFileNameChars);
    expect(name.endsWith("a.xlsx")).toBe(true);
  });
});

describe("findResultFiles", () => {
  it("finds a binary resource and replaces it with the note", () => {
    const result = {
      content: [
        { type: "text", text: "Here is the report." },
        {
          type: "resource",
          resource: { uri: "drive://files/Q3%20report.pdf?rev=2", mimeType: "application/pdf", blob: "JVBERi0xLjcK" },
        },
      ],
    };
    const found = findResultFiles(result, limits);
    expect(found.files).toEqual([
      { name: "Q3 report.pdf", mime: "application/pdf", size: 9, bytes: Buffer.from("%PDF-1.7\n") },
    ]);
    expect(found.withNotes(["[saved]"])).toEqual({
      content: [
        { type: "text", text: "Here is the report." },
        { type: "text", text: "[saved]" },
      ],
    });
  });

  it("finds base64 content in JSON text and structured content once, and keeps the other fields", () => {
    const download = driveDownload(workbookBase64);
    const result = {
      content: [{ type: "text", text: JSON.stringify(download, null, 2) }],
      structuredContent: download,
    };
    const found = findResultFiles(result, limits);
    expect(found.files).toHaveLength(1);
    expect(found.files[0]).toMatchObject({ name: "Q3 pipeline.xlsx", mime: xlsxMime, size: workbookBytes.byteLength });
    expect(found.files[0]?.bytes).toEqual(workbookBytes);
    const rewritten = found.withNotes(["[saved Q3 pipeline.xlsx]"]);
    const expected = { ...download, content: "[saved Q3 pipeline.xlsx]" };
    expect(rewritten.structuredContent).toEqual(expected);
    expect(rewritten.content).toEqual([{ type: "text", text: JSON.stringify(expected) }]);
    expect(JSON.stringify(rewritten)).not.toContain(workbookBase64.slice(0, 200));
  });

  it("accepts the bytes under data or blob and the name under name", () => {
    const viaData = { mimeType: "text/csv", name: "leads", data: Buffer.alloc(2048, 65).toString("base64") };
    expect(findResultFiles({ structuredContent: viaData }, limits).files[0]).toMatchObject({
      name: "leads.csv",
      size: 2048,
    });
    const viaBlob = { mimeType: "application/zip", blob: Buffer.alloc(2048, 1).toString("base64") };
    expect(findResultFiles({ structuredContent: viaBlob }, limits).files[0]).toMatchObject({ name: "file.zip" });
  });

  it("leaves ordinary JSON, invalid base64 and tiny payloads alone", () => {
    const plain = {
      id: "doc-northwind",
      title: "Kickoff notes",
      mimeType: "text/plain",
      content: "Iara opened the kickoff. ".repeat(200),
    };
    const invalid = driveDownload(`${workbookBase64.slice(0, 4000)}$$`);
    const tiny = driveDownload(Buffer.from("small").toString("base64"));
    const noType = { title: "Q3 pipeline", content: workbookBase64 };
    for (const value of [plain, invalid, tiny, noType]) {
      const result = { content: [{ type: "text", text: JSON.stringify(value) }], structuredContent: value };
      const found = findResultFiles(result, limits);
      expect(found.files).toEqual([]);
      expect(found.withNotes([])).toEqual(result);
    }
    const notJson = { content: [{ type: "text", text: workbookBase64 }] };
    expect(findResultFiles(notJson, limits).files).toEqual([]);
  });

  it("keeps a file over the limit out without decoding it", () => {
    const found = findResultFiles({ structuredContent: driveDownload(workbookBase64) }, { maxBytes: 1024 });
    expect(found.files).toEqual([
      { name: "Q3 pipeline.xlsx", mime: xlsxMime, size: workbookBytes.byteLength, bytes: null },
    ]);
    expect(found.withNotes(["[too large]"]).structuredContent).toMatchObject({ content: "[too large]" });
  });
});
