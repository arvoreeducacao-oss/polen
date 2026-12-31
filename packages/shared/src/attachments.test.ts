import { describe, expect, it } from "vitest";
import { attachmentKind, checkAttachment, maxAttachmentBytes, maxImageAttachmentBytes } from "./attachments.ts";

const megabyte = 1024 * 1024;
const text = new TextEncoder().encode("name: northwind\n");

describe("checkAttachment", () => {
  it("accepts every common kind of file", () => {
    for (const [name, type] of [
      ["spec.pdf", "application/pdf"],
      ["policy.docx", ""],
      ["march.xlsx", ""],
      ["old.xls", "application/vnd.ms-excel"],
      ["refunds.csv", "text/csv"],
      ["review.pptx", ""],
      ["notes.md", ""],
      ["totals.ts", ""],
      ["Dockerfile", ""],
      ["screen.png", "image/png"],
      ["logo.svg", "image/svg+xml"],
      ["logs.zip", "application/zip"],
    ] as const) {
      expect(checkAttachment({ name, type, size: 1000 }, null), name).toBeNull();
    }
  });

  it("reads an unknown file as text only when its first bytes are text", () => {
    expect(checkAttachment({ name: "Taskfile", type: "", size: 16 }, text)).toBeNull();
    expect(checkAttachment({ name: "model.bin", type: "", size: 4 }, new Uint8Array([0, 1, 2, 3]))).toEqual({
      reason: "unsupported",
    });
  });

  it("refuses video, audio and images the models cannot see, even when they start like text", () => {
    expect(checkAttachment({ name: "demo.mov", type: "video/quicktime", size: 10 }, text)).toEqual({
      reason: "unsupported",
    });
    expect(checkAttachment({ name: "call.mp3", type: "audio/mpeg", size: 10 }, text)).toEqual({
      reason: "unsupported",
    });
    expect(checkAttachment({ name: "photo.heic", type: "image/heic", size: 10 }, null)).toEqual({
      reason: "unsupported",
    });
  });

  it("points old Office files to the newer format", () => {
    expect(checkAttachment({ name: "contract.doc", type: "application/msword", size: 10 }, null)).toEqual({
      reason: "old_format",
      newerExtension: ".docx",
    });
    expect(checkAttachment({ name: "deck.ppt", type: "", size: 10 }, null)).toEqual({
      reason: "old_format",
      newerExtension: ".pptx",
    });
  });

  it("keeps images to 5 MB and everything else to 30 MB", () => {
    expect(checkAttachment({ name: "photo.jpg", type: "image/jpeg", size: 12 * megabyte }, null)).toEqual({
      reason: "too_large",
      kind: "image",
      limitBytes: maxImageAttachmentBytes,
    });
    expect(checkAttachment({ name: "scan.pdf", type: "application/pdf", size: 29 * megabyte }, null)).toBeNull();
    expect(checkAttachment({ name: "dump.zip", type: "", size: 31 * megabyte }, null)).toEqual({
      reason: "too_large",
      kind: "zip",
      limitBytes: maxAttachmentBytes,
    });
  });

  it("tells the kind by type or by extension", () => {
    expect(attachmentKind({ name: "a.bin", type: "application/pdf" })).toBe("pdf");
    expect(attachmentKind({ name: "budget.ods", type: "" })).toBe("spreadsheet");
    expect(attachmentKind({ name: "a.bin", type: "" })).toBeNull();
  });
});
