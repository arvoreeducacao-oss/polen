import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "../../lib/i18n.tsx";
import type { AppHostSupport, InstalledApp } from "@polen/shared";
import { appKeys } from "./api.ts";
import { InstalledAppsList } from "./installed-apps-screen.tsx";

const queue: InstalledApp = {
  id: "app_queue",
  artifactId: "art_queue",
  name: "Support queue",
  icon: { glyph: "list-checks", color: "#2E6B47" },
  version: 4,
  grants: [{ permission: "notifications", version: 4, state: "allowed", decidedAt: "2026-11-29T10:00:00Z" }],
  asks: ["notifications", "global_shortcut"],
  pending: ["global_shortcut"],
  connectors: [
    { connectorId: "helpdesk", tool: "list_tickets" },
    { connectorId: "helpdesk", tool: "assign_ticket" },
  ],
  shortcut: null,
  createdAt: "2026-11-28T10:00:00Z",
  updatedAt: "2026-11-29T10:00:00Z",
};

function render(
  apps: InstalledApp[],
  locale: "en" | "pt-BR" = "en",
  host: AppHostSupport | null = null,
  client = new QueryClient(),
): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <I18nProvider locale={locale}>
          <InstalledAppsList apps={apps} host={host} focus={null} />
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("InstalledAppsList", () => {
  it("shows what each app may do, with the new version's ask waiting for the person", () => {
    const client = new QueryClient();
    client.setQueryData(appKeys.manifest("art_queue"), {
      name: "Support queue",
      asks: queue.asks,
      connectors: [
        {
          connectorId: "helpdesk",
          tool: "list_tickets",
          connectorName: "Helpdesk",
          label: "List tickets",
          access: "read",
        },
        {
          connectorId: "helpdesk",
          tool: "assign_ticket",
          connectorName: "Helpdesk",
          label: "Assign a ticket",
          access: "write",
        },
      ],
    });
    const html = render([queue], "en", null, client);
    expect(html).toContain("Support queue");
    expect(html).toContain("Allowed");
    expect(html).toContain("Waiting for you");
    expect(html).toContain("Asked by version 4");
    expect(html).toContain("Helpdesk · List tickets");
    expect(html).toContain("No asking, it only reads");
    expect(html).toContain("Asks you each time");
    expect(html).toContain('href="/files/art_queue"');
  });

  it("speaks Portuguese", () => {
    const html = render([queue], "pt-BR");
    expect(html).toContain("Esperando você");
    expect(html).toContain("Pedido pela versão 4");
  });

  it("says when this computer cannot show the app in the system bar", () => {
    const html = render([{ ...queue, asks: ["menu_bar"], pending: ["menu_bar"] }], "pt-BR", {
      menuBar: "unavailable",
      globalShortcut: "available",
      alwaysOnTop: "available",
    });
    expect(html).toContain("Este computador não mostra ícone de app na barra do sistema");
    expect(html).toContain("Não neste computador");
    expect(html).not.toContain("Esperando você");
  });

  it("lists the actions the person allowed always, with the connector and action names", () => {
    const client = new QueryClient();
    client.setQueryData(appKeys.rules("app_queue"), [
      {
        connectorId: "con_1",
        connectorName: "Helpdesk",
        tool: "assign_ticket",
        label: "Assign a ticket",
        version: 4,
        decidedAt: "2026-11-29T10:00:00Z",
      },
    ]);
    const html = render([queue], "en", null, client);
    expect(html).toContain("Helpdesk · Assign a ticket");
    expect(html).toContain("Always, in this version");
  });

  it("points to Files when nothing is installed", () => {
    const html = render([]);
    expect(html).toContain("No installed apps yet");
    expect(html).toContain('href="/files"');
  });
});
