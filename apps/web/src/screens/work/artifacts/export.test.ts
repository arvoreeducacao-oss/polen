import { describe, expect, it } from "vitest";
import { exportUrlTransform, markdownDocument } from "./export.ts";

describe("the exported Markdown page", () => {
  it("allows only inlined images", async () => {
    const page = await markdownDocument(
      "Notes",
      "![Chart](https://images.northwind.example/p.png?d=notes)\n\n![Pixel](data:image/png;base64,iVBORw0KGgo=)",
    );
    expect(page).toContain("default-src 'none'; style-src 'unsafe-inline'; img-src data:\">");
    expect(page).not.toContain("images.northwind.example");
    expect(page).toContain('src="data:image/png;base64,iVBORw0KGgo="');
  });

  it("drops every image source that is not a raster data image", () => {
    expect(exportUrlTransform("https://images.northwind.example/p.png", "src")).toBe("");
    expect(exportUrlTransform("https://northwind.example", "href")).toBe("https://northwind.example");
  });
});
