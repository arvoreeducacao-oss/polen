import { describe, expect, it } from "vitest";
import { translate, type MessageKey } from "@polen/shared/i18n";
import { ApiError } from "../lib/api.ts";
import { attachmentRefusal, refusalText, uploadFailureText } from "./attachment-refusals.tsx";
import { brand } from "@polen/shared/brand";

const t = (key: MessageKey, vars?: Record<string, string | number>) => translate("en", key, vars);

function file(name: string, type: string, bytes: Uint8Array<ArrayBuffer> | number) {
  const content = typeof bytes === "number" ? new Uint8Array(bytes) : bytes;
  return new File([content], name, { type });
}

describe("attachment refusals", () => {
  it("says why a video, an old Word file and a big photo were not attached", async () => {
    const video = file("demo.mov", "video/quicktime", 10);
    const old = file("contract.doc", "application/msword", 10);
    const photo = file("office-photo.jpg", "image/jpeg", 6 * 1024 * 1024);
    const messages = await Promise.all(
      [video, old, photo].map(async (item) => {
        const refusal = await attachmentRefusal(item);
        return refusal ? refusalText(t, item, refusal) : null;
      }),
    );
    expect(messages).toEqual([
      `demo.mov was not attached: ${brand.name} does not read this kind of file yet. PDF, Word, Excel, CSV, PowerPoint, text, code, images and zip work.`,
      `contract.doc was not attached: ${brand.name} reads the newer format. Save it as .docx and attach it again.`,
      "office-photo.jpg was not attached: it has 6.0 MB and images go up to 5 MB.",
    ]);
  });

  it("lets common files through and reads an unknown one as text when it is text", async () => {
    expect(await attachmentRefusal(file("spec.pdf", "application/pdf", 10))).toBeNull();
    expect(
      await attachmentRefusal(file("Taskfile", "", new Uint8Array(new TextEncoder().encode("build: make\n")))),
    ).toBeNull();
    expect(await attachmentRefusal(file("model.bin", "", new Uint8Array([0, 1, 2])))).toEqual({
      reason: "unsupported",
    });
  });

  it("explains a file the server refused as too large", () => {
    const big = file("dump.csv", "text/csv", 10);
    expect(uploadFailureText(t, big, new ApiError(413, "too_large"))).toContain("the limit is 30 MB");
    expect(uploadFailureText(t, big, new Error("offline"))).toBe(
      "dump.csv was not attached: the upload failed. Try again.",
    );
  });
});
