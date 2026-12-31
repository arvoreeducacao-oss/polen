import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { withInserted } from "../../components/composer.tsx";
import { I18nProvider } from "../../lib/i18n.tsx";
import { HomeTemplates } from "./templates.tsx";

describe("templates on the home screen", () => {
  it("offers the four ready requests as buttons", () => {
    const html = renderToStaticMarkup(
      <I18nProvider locale="pt-BR">
        <HomeTemplates onPick={() => undefined} />
      </I18nProvider>,
    );
    expect(html.match(/<button/g)).toHaveLength(4);
    expect(html).toContain("E-mails para responder");
    expect(html).toContain("Todo dia útil, às 8h");
  });

  it("swaps one template for another and never erases what the person wrote", () => {
    expect(withInserted("", "B", null)).toBe("B");
    expect(withInserted("A", "B", "A")).toBe("B");
    expect(withInserted("mine ", "B", "A")).toBe("mine\n\nB");
  });
});
