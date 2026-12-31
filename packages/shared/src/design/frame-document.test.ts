import { describe, expect, it } from "vitest";
import { designFrameDocument } from "./frame-document.ts";

const assets = {
  fontCss: "",
  files: new Map([
    ["file_0123456789abcdef", "data:image/png;base64,AAA"],
    ["file_fedcba9876543210", "data:image/png;base64,BBB"],
  ]),
};

describe("design frame document", () => {
  it("gives the frame the new and the old class names so saved CSS keeps matching", () => {
    const { html } = designFrameDocument({ css: ".moss-frame{color:red}" }, { html: "<p>Hi</p>" }, assets);
    expect(html).toContain('class="polen-slide polen-frame moss-slide moss-frame"');
  });

  it("resolves files written with either prefix and reports the missing ones", () => {
    const { html, filesMissing } = designFrameDocument(
      { css: ".a{background:url(moss-file:file_0123456789abcdef)}" },
      {
        html: '<img src="polen-file:file_fedcba9876543210"><img src="polen-file:file_aaaaaaaaaaaaaaaa">',
      },
      assets,
    );
    expect(html).toContain("url(data:image/png;base64,AAA)");
    expect(html).toContain('src="data:image/png;base64,BBB"');
    expect(filesMissing).toEqual(["file_aaaaaaaaaaaaaaaa"]);
  });
});
