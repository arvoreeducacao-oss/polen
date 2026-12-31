import { describe, expect, it } from "vitest";
import { attachmentMediaKind, baseMime } from "./media-preview.ts";

describe("media preview classification", () => {
  it("normalizes mime types with parameters and mixed case", () => {
    expect(baseMime('VIDEO/MP4; codecs="avc1.42E01E"')).toBe("video/mp4");
    expect(baseMime("  Image/PNG  ")).toBe("image/png");
  });

  it("classifies safe inline image types", () => {
    for (const mediaType of ["image/png", "image/jpeg", "image/webp", "image/gif", "image/svg+xml"]) {
      expect(attachmentMediaKind({ mediaType })).toBe("image");
    }
  });

  it("classifies allowlisted inline video types including parameterized codecs", () => {
    for (const mediaType of [
      "video/mp4",
      'video/mp4; codecs="avc1.42E01E"',
      "video/webm",
      "video/quicktime",
      "video/ogg",
    ]) {
      expect(attachmentMediaKind({ mediaType })).toBe("video");
    }
  });

  it("keeps documents, scripts and html as downloadable files", () => {
    for (const mediaType of ["application/pdf", "text/html", "application/javascript", "text/csv"]) {
      expect(attachmentMediaKind({ mediaType })).toBe("file");
    }
  });
});
