import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AllowEverything, AllowEverythingCompany } from "@polen/shared";
import { brand } from "@polen/shared/brand";
import { translate, type Locale, type MessageKey, type Vars } from "@polen/shared/i18n";
import { I18nProvider } from "../../lib/i18n.tsx";
import { AllowEverythingSection, allowEverythingHint, allowEverythingKey } from "./allow-everything.tsx";

const noCompany: AllowEverythingCompany = { readable: true, alwaysAsk: [] };

function render(setting: AllowEverything, locale: Locale = "en", company: AllowEverythingCompany = noCompany): string {
  const client = new QueryClient();
  client.setQueryData(allowEverythingKey, { allowEverything: setting, company });
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <I18nProvider locale={locale}>
        <AllowEverythingSection />
      </I18nProvider>
    </QueryClientProvider>,
  );
}

const t = (locale: Locale) => (key: MessageKey, vars?: Vars) => translate(locale, key, vars);

describe("allow everything in settings", () => {
  it("starts off and says it asks first", () => {
    const html = render({ on: false, changedAt: null });
    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-checked="false"');
    expect(html).toContain(`Off. ${brand.name} asks before it acts.`);
    expect(html).not.toContain('data-el="allow-everything-warning"');
  });

  it("shows since when it is on", () => {
    const html = render({ on: true, changedAt: "2026-12-02T10:00:00.000Z" });
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain(`On since December 2. ${brand.name} acts without asking you first.`);
  });

  it("says when it was turned off, in each language", () => {
    const off = { on: false, changedAt: "2026-11-30T10:00:00.000Z" };
    expect(allowEverythingHint(off, "en", t("en"))).toBe(`Off since November 30. ${brand.name} asks before it acts.`);
    expect(allowEverythingHint(off, "pt-BR", t("pt-BR"))).toBe(
      `Desligado desde 30 de novembro. O ${brand.name} pede antes de agir.`,
    );
  });

  it("says next to the switch that the company rules still win", () => {
    const html = render({ on: false, changedAt: null });
    expect(html).toContain("Your company&#x27;s rules always win");
    expect(html).toContain("linking a new account still needs your sign-in");
    expect(html).not.toContain("Your company always asks before:");
    expect(render({ on: false, changedAt: null }, "pt-BR")).toContain("As regras da sua empresa sempre valem");
  });

  it("lists the company rules that still ask, in each language", () => {
    const company: AllowEverythingCompany = { readable: true, alwaysAsk: ["publishCode", "runCommands"] };
    const html = render({ on: true, changedAt: "2026-12-02T10:00:00.000Z" }, "en", company);
    expect(html).toContain("Your company always asks before:");
    expect(html).toContain("<li>Pushing code or opening a pull request</li>");
    expect(html).toContain("<li>Running any command</li>");
    expect(html).not.toContain("Using a connector tool that changes something");
    const portuguese = render({ on: true, changedAt: null }, "pt-BR", company);
    expect(portuguese).toContain("<li>Rodar qualquer comando</li>");
  });

  it("says it keeps asking while the company rules cannot be read", () => {
    const html = render({ on: true, changedAt: null }, "en", { readable: false, alwaysAsk: [] });
    expect(html).toContain(`${brand.name} cannot read your company&#x27;s rules right now`);
  });
});
