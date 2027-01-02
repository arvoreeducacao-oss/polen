import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, useRoutes } from "react-router";
import { describe, expect, it } from "vitest";
import type { MyCompany } from "@polen/shared";
import { I18nProvider } from "../../lib/i18n.tsx";
import { keys } from "../../lib/queries.ts";
import { companyKeys } from "../company/api.ts";
import { personalizeRoutes } from "./routes.tsx";

const admin = {
  company: { name: "Northwind" },
  person: { role: "admin" },
  connections: [],
} as unknown as MyCompany;

function Pages() {
  return useRoutes(personalizeRoutes);
}

function whileTheCodeLoads(path: string): string {
  const client = new QueryClient();
  client.setQueryData(keys.me, { mode: "server" });
  client.setQueryData(companyKeys.me, admin);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <I18nProvider locale="en">
          <Pages />
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("a settings page on the computer while its code loads", () => {
  it.each([
    ["/settings/general", "General"],
    ["/settings/ai", "AI and usage"],
    ["/settings/secrets", "Passwords and keys"],
    ["/settings/memory", "Memory"],
    ["/settings/instructions", "Instructions and style"],
    ["/settings/company/people", "People and groups"],
    ["/settings/company/policies", "Policies"],
  ])("keeps the menu and shows the title and the shape of %s", (path, title) => {
    const html = whileTheCodeLoads(path);
    expect(html).toContain('<nav class="settings-nav"');
    expect(html).toContain(`<h1 class="t settings-title">${title}</h1>`);
    expect(html).toContain("skeleton-row");
    expect(html).toContain("Loading");
  });
});
