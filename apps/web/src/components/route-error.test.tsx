import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../lib/i18n.tsx";
import { RouteErrorView, homeAfterError } from "./route-error.tsx";
import { brand } from "@polen/shared/brand";

function render(error: unknown, options: { reloading?: boolean; locale?: "en" | "pt-BR" } = {}): string {
  return renderToStaticMarkup(
    <I18nProvider locale={options.locale ?? "pt-BR"}>
      <RouteErrorView error={error} reloading={options.reloading ?? false} onReload={() => undefined} />
    </I18nProvider>,
  );
}

const staleChunk = new TypeError(
  "Failed to fetch dynamically imported module: https://polen.northwind.example/assets/editor-qhXbtTnn.js",
);

describe("the screen a route shows when it fails", () => {
  it("says the app was updated and offers to reload when a chunk of the old build is gone", () => {
    const html = render(staleChunk);
    expect(html).toContain(`O ${brand.name} foi atualizado`);
    expect(html).toContain("Recarregar");
    expect(html).not.toContain("Unexpected Application Error");
    expect(html).toContain("<summary>Detalhes</summary>");
  });

  it("shows that it is opening the new version while the page reloads", () => {
    expect(render(staleChunk, { reloading: true, locale: "en" })).toContain(`Opening the new version of ${brand.name}`);
  });

  it("explains any other failure in plain words, with the technical reason behind Details", () => {
    const html = render(new TypeError("Cannot read properties of undefined (reading 'title')"), { locale: "en" });
    expect(html).toContain("This screen ran into a problem");
    expect(html).toContain("Reload");
    expect(html).toContain('href="/"');
    expect(html).toContain("<summary>Details</summary>");
    expect(html).toContain("Cannot read properties of undefined");
  });

  it("goes back to the company's chats when this computer's settings fail inside the main window", () => {
    expect(homeAfterError({ pathname: "/this-computer/settings", search: "?shell=desktop" })).toBe(
      "/window/open?shell=desktop",
    );
    expect(homeAfterError({ pathname: "/this-computer/settings/browser", search: "" })).toBe("/window/open");
    expect(homeAfterError({ pathname: "/settings/ai", search: "?shell=desktop" })).toBe("/");
  });
});
