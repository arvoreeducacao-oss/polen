import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../lib/i18n.tsx";
import { diagramSecureKeys, diagramSettings } from "./diagram-settings.ts";
import { markdownUrlTransform, outsideImageHost, storedImageSource } from "./markdown-image.ts";
import { Markdown } from "./markdown.tsx";

const fileId = "file_0123456789abcdef";
const pixel = "data:image/png;base64,iVBORw0KGgo=";

function render(text: string): string {
  return renderToStaticMarkup(
    <I18nProvider locale="en">
      <Markdown text={text} />
    </I18nProvider>,
  );
}

describe("images in Markdown", () => {
  it("shows images Pólen stores", () => {
    expect(storedImageSource(`moss-file:${fileId}`)).toBe(`/api/files/${fileId}`);
    expect(storedImageSource(`/api/files/${fileId}`)).toBe(`/api/files/${fileId}`);
    expect(storedImageSource(pixel)).toBe(pixel);

    expect(render(`![Chart](moss-file:${fileId})`)).toContain(`<img src="/api/files/${fileId}" alt="Chart"`);
    expect(render(`![Chart](/api/files/${fileId})`)).toContain(`<img src="/api/files/${fileId}" alt="Chart"`);
    expect(render(`![Chart](${pixel})`)).toContain(`<img src="${pixel}" alt="Chart"`);
  });

  it("refuses every other source", () => {
    for (const url of [
      "https://images.northwind.example/p.png?d=notes",
      "http://images.northwind.example/p.png",
      "//images.northwind.example/p.png",
      "/api/conversations/abc",
      `/api/files/${fileId}/../../settings`,
      `/api/files/${fileId}?x=1`,
      "data:image/svg+xml;base64,PHN2Zz4=",
      "moss-file:file_short",
      "javascript:alert(1)",
    ]) {
      expect(storedImageSource(url)).toBeNull();
      expect(render(`![Chart](${url})`)).not.toContain("<img");
    }
  });

  it("turns an outside image into a link that names its host", () => {
    const html = render("![Sales chart](https://images.northwind.example/p.png?d=notes)");
    expect(html).not.toContain("<img");
    expect(html).toContain('href="https://images.northwind.example/p.png?d=notes"');
    expect(html).toContain("Sales chart, image from images.northwind.example");
    expect(render("![](https://images.northwind.example/p.png)")).toContain("Image from images.northwind.example");
    expect(outsideImageHost("https://images.northwind.example:8443/p.png")).toBe("images.northwind.example:8443");
  });

  it("shows only the text of an image whose source is not a web address", () => {
    const html = render("![Chart](javascript:alert(1))");
    expect(html).not.toContain("<a");
    expect(html).toContain("Chart");
    expect(render("![](javascript:alert(1))")).toContain("Image not shown");
  });

  it("never nests a link inside a link", () => {
    const html = render("[![Logo](https://images.northwind.example/logo.png)](https://northwind.example)");
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(html).toContain("Logo, image from images.northwind.example");
  });

  it("keeps the usual check for links", () => {
    expect(markdownUrlTransform(`moss-file:${fileId}`, "href")).toBe(`moss-file:${fileId}`);
    expect(markdownUrlTransform("moss-file:file_short", "href")).toBe("");
    expect(markdownUrlTransform("javascript:alert(1)", "href")).toBe("");
    expect(markdownUrlTransform("https://northwind.example", "href")).toBe("https://northwind.example");
  });
});

describe("diagram labels", () => {
  it("drop images, links and styles, and a diagram cannot change that", () => {
    const settings = diagramSettings(false);
    expect(settings.securityLevel).toBe("strict");
    expect(settings.dompurifyConfig?.FORBID_TAGS).toEqual(expect.arrayContaining(["img", "image", "a", "style"]));
    expect(settings.dompurifyConfig?.FORBID_ATTR).toEqual(expect.arrayContaining(["style"]));
    expect(diagramSecureKeys).toEqual(
      expect.arrayContaining(["secure", "securityLevel", "dompurifyConfig", "themeCSS", "maxTextSize"]),
    );
  });
});
