import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Markdown } from "./markdown.tsx";

describe("Markdown math", () => {
  it("renders a block formula inside a list item as a block, not inline", () => {
    const html = renderToStaticMarkup(
      <Markdown text={"1. **Montante:**\n   $$M = C(1+i)^t$$\n   Aqui, M é o montante.\n2. Fim"} />,
    );
    const firstItem = html.slice(html.indexOf("<li>"), html.indexOf("</li>"));

    expect(firstItem).toContain('<pre class="math-source"><code>M = C(1+i)^t</code></pre>');
    expect(firstItem).toMatch(/<\/pre>\s*<p>Aqui, M é o montante\.<\/p>/);
  });
});
