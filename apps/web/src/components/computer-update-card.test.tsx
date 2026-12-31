import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../lib/i18n.tsx";
import { ComputerUpdateCardView } from "./computer-update-card.tsx";

function render(locale: "en" | "pt-BR", options: { collapsed?: boolean; busy?: boolean } = {}): string {
  return renderToStaticMarkup(
    <I18nProvider locale={locale}>
      <ComputerUpdateCardView
        collapsed={options.collapsed ?? false}
        busy={options.busy ?? false}
        onUpdate={() => undefined}
        onDismiss={() => undefined}
      />
    </I18nProvider>,
  );
}

describe("computer update card", () => {
  it("offers to update a computer that runs an older version and says what that does", () => {
    const html = render("en");
    expect(html).toContain('data-el="computer-update"');
    expect(html).toContain("New version of Pólen");
    expect(html).toContain("stops anything running");
    expect(html).toContain("After 5 minutes with nothing running, Pólen updates by itself.");
    expect(html).toContain("Update now");
    expect(html).not.toContain("disabled");
    expect(html).toContain('aria-label="Not now"');
  });

  it("says it in Portuguese", () => {
    const html = render("pt-BR");
    expect(html).toContain("Versão nova do Pólen");
    expect(html).toContain("Atualizar agora");
    expect(html).not.toMatch(/computador/i);
  });

  it("keeps a button on the collapsed rail and turns it off while the update starts", () => {
    const html = render("en", { collapsed: true, busy: true });
    expect(html).toContain('aria-label="New version of Pólen. Update now"');
    expect(html).toContain("desktop-update-dot");
    expect(html).toContain("disabled");
  });
});
