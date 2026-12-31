import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { maxImageAttachmentBytes } from "@polen/shared";
import { northwindPptx } from "../areas/work/editable/presentation/pptx-fixture.ts";
import { openDatabase } from "../db/client.ts";
import { FileService } from "./service.ts";

const wordMime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const pptxMime = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

function northwindDocx(): Uint8Array {
  return zipSync({
    "[Content_Types].xml": strToU8(
      '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    ),
    "_rels/.rels": strToU8(
      '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    ),
    "word/document.xml": strToU8(
      '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Northwind refunds within 30 days.</w:t></w:r></w:p></w:body></w:document>',
    ),
  });
}

function northwindPdf(): Uint8Array {
  const stream = "BT /F1 18 Tf 72 720 Td (Northwind invoice policy) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(body.length);
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) body += `${String(offset).padStart(10, "0")} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return strToU8(body);
}

async function service() {
  const { db } = await openDatabase({ memory: true });
  return new FileService({ db, dataDir: mkdtempSync(join(tmpdir(), "polen-attachments-")) });
}

async function blockFor(name: string, mime: string, bytes: Uint8Array) {
  const files = await service();
  const stored = await files.save({ name, mime, bytes });
  return { block: await files.toProviderBlock(stored.id), id: stored.id };
}

function textOf(block: unknown): string {
  return block && typeof block === "object" && "text" in block ? String(block.text) : "";
}

describe("attachments the model can read", () => {
  it("reads a Word document as text", async () => {
    const { block } = await blockFor("refunds.docx", wordMime, northwindDocx());
    expect(block).toMatchObject({ type: "file_text", name: "refunds.docx" });
    expect(textOf(block)).toContain("Northwind refunds within 30 days.");
  });

  it("keeps a PDF as a document and adds its text for models that cannot read PDFs", async () => {
    const { block } = await blockFor("policy.pdf", "application/pdf", northwindPdf());
    expect(block).toMatchObject({ type: "document", name: "policy.pdf", mime: "application/pdf", pages: 1 });
    expect(textOf(block)).toContain("Northwind invoice policy");
  });

  it("reads a PowerPoint deck slide by slide and says how to open it", async () => {
    const { block, id } = await blockFor("growth.pptx", pptxMime, northwindPptx());
    const text = textOf(block);
    expect(text).toContain("Slide 1");
    expect(text).toContain("Northwind growth plan");
    expect(text).toContain("Speaker notes: Open with the renewal list.");
    expect(text).toContain(`call open_presentation with file id ${id}`);
  });

  it("lists a zip archive and reads the small text files inside", async () => {
    const archive = zipSync({
      "logs/app.log": strToU8("Northwind worker started\n"),
      "logs/screen.png": new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]),
      "big.txt": strToU8("x".repeat(200 * 1024)),
    });
    const { block } = await blockFor("logs.zip", "application/zip", archive);
    const text = textOf(block);
    expect(text).toContain('Zip archive "logs.zip" with 3 files.');
    expect(text).toContain("- logs/screen.png (8 bytes)");
    expect(text).toContain('<file name="logs/app.log">\nNorthwind worker started');
    expect(text).not.toContain("xxxxxxxxxx");
  });

  it("sends a small image as an image and describes one that is too big", async () => {
    const small = await blockFor("screen.png", "image/png", new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
    expect(small.block).toMatchObject({ type: "image", mime: "image/png" });
    const big = await blockFor("photo.jpg", "", new Uint8Array(maxImageAttachmentBytes + 1));
    expect(big.block).toMatchObject({ type: "file_text" });
    expect(textOf(big.block)).toContain("Images go up to 5 MB");
  });

  it("reads code with an unknown extension as text and leaves real binaries out", async () => {
    const code = await blockFor("Taskfile", "application/octet-stream", strToU8("build:\n  run: make\n"));
    expect(textOf(code.block)).toBe("build:\n  run: make\n");
    const binary = await blockFor("model.bin", "application/octet-stream", new Uint8Array([0, 1, 2, 3]));
    expect(textOf(binary.block)).toContain("cannot read directly");
  });
});
