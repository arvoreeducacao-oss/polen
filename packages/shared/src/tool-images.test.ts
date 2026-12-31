import { describe, expect, it } from "vitest";
import { maxImageAttachmentBytes } from "./attachments.ts";
import { extraImagesNote, imageTypeOfBytes, toolImage, toolImageNote } from "./tool-images.ts";

const base64Of = (bytes: number[]) => btoa(String.fromCharCode(...bytes));
const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52];
const jpeg = [0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1];
const webp = [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20];

describe("images a tool hands to the model", () => {
  it("names the image by its bytes, not by what the tool claims", () => {
    expect(imageTypeOfBytes(Uint8Array.from(png))).toBe("image/png");
    expect(imageTypeOfBytes(Uint8Array.from(jpeg))).toBe("image/jpeg");
    expect(imageTypeOfBytes(Uint8Array.from(webp))).toBe("image/webp");
    expect(imageTypeOfBytes(new TextEncoder().encode("GIF89a and more"))).toBe("image/gif");
    expect(imageTypeOfBytes(new TextEncoder().encode("<svg xmlns=..."))).toBeNull();
  });

  it("keeps a real image and drops the line breaks some services add", () => {
    const encoded = base64Of(jpeg);
    expect(toolImage(`${encoded.slice(0, 8)}\n${encoded.slice(8)}`)).toEqual({ mime: "image/jpeg", base64: encoded });
  });

  it("refuses what is not an image, broken base64 and anything over the attachment limit", () => {
    expect(toolImage(btoa("plain text that only says it is a picture"))).toBe("not_an_image");
    expect(toolImage("not base64 at all!!")).toBe("not_an_image");
    expect(toolImage("iVBORw0KGgo")).toBe("not_an_image");
    const tooLarge =
      base64Of(png.slice(0, 15)) + "A".repeat(Math.ceil(((maxImageAttachmentBytes + 1) * 4) / 3 / 4) * 4);
    expect(toolImage(tooLarge)).toBe("too_large");
  });

  it("tells the model why an image is missing", () => {
    expect(toolImageNote("too_large")).toBe("[An image over 5 MB, too large for the model to see.]");
    expect(toolImageNote("not_an_image")).toBe("[An image in a format the model cannot see.]");
    expect(extraImagesNote(1)).toBe("[1 more image was left out: a tool result shows up to 5.]");
    expect(extraImagesNote(3)).toBe("[3 more images were left out: a tool result shows up to 5.]");
  });
});
